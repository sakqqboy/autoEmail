import { requireOfficeFile } from '../network-monitor/office-target'
import { requireProgramAccess } from '../auth/program-access'
import { dialog, ipcMain, BrowserWindow } from 'electron'
import type {
  Cancellable,
  Employee,
  IpcResult,
  PdfFolderSelection,
  RunProgress,
  RunRowState,
  RunSummary
} from '../../shared/types'
import type {
  DocumentMatchResult,
  DocumentMessageDraft,
  DocumentPreview,
  DocumentRow
} from '../../shared/documents'
import { scanDocumentFolder, UnreadableFolderError } from '../../core/documents/scan'
import { matchDocuments } from '../../core/documents/match'
import { composeDocument } from '../../core/documents/compose'
import { buildDocumentReport } from '../../core/documents/report'
import { TemplateError } from '../../core/template/load'
import { writeReport } from '../report/write'
import { suggestedFileName } from '../../core/report/build'
import { loadTemplate, senderIdentity } from '../email/profiles'
import { buildDocumentMessage, isDocumentRowSendable } from '../email/documents'
import {
  alreadySent,
  isRunning,
  markReportSaved,
  RunError,
  sendOneAgain,
  startRun
} from '../email/runner'
import { getSecret, readSettings, SMTP_PASSWORD_KEY } from '../config/store'
import { toAppError } from './result'
import {
  centralAlreadySent,
  centralMailEnabled,
  centralMailRunning,
  startCentralRun
} from '../email/central-queue'

/**
 * Document Mail Sender's side of the bridge.
 *
 * A near-mirror of `matching.ts`, `run.ts` and `report.ts` put together, and
 * kept in one file because it is one tool. What it does not do is share a
 * channel with the attendance tool: every handler here passes
 * `tool: 'documents'` to the runner, which is what keeps the two records of
 * "who has already been sent" apart. Somebody who has had their attendance
 * report has not had their payslip.
 */

export const CHANNEL_DOC_SELECT_FOLDER = 'documents:select-folder'
export const CHANNEL_DOC_MATCH = 'documents:match'
export const CHANNEL_DOC_PREVIEW = 'documents:preview'
export const CHANNEL_DOC_RUN_START = 'documents:run-start'
export const CHANNEL_DOC_SEND_ONE = 'documents:send-one'
export const CHANNEL_DOC_ALREADY_SENT = 'documents:already-sent'
export const CHANNEL_DOC_SAVE_REPORT = 'documents:save-report'
/** Main → renderer. Shared with the attendance tool; only one run at a time. */
export const CHANNEL_RUN_PROGRESS = 'run:progress'

export function registerDocumentHandlers(): void {
  // --- choosing the folder -------------------------------------------------

  ipcMain.handle(
    CHANNEL_DOC_SELECT_FOLDER,
    async (event): Promise<IpcResult<Cancellable<PdfFolderSelection>>> => {
      try {
        await requireProgramAccess('document-mail-sender', true)
        const window = BrowserWindow.fromWebContents(event.sender)
        const options: Electron.OpenDialogOptions = {
          title: 'Select the folder holding the documents',
          buttonLabel: 'Use this folder',
          properties: ['openDirectory']
        }

        const chosen = window
          ? await dialog.showOpenDialog(window, options)
          : await dialog.showOpenDialog(options)

        const path = chosen.filePaths[0]
        if (chosen.canceled || !path) return { ok: true, value: { canceled: true } }

        await requireOfficeFile(path, 'document-mail-sender')
        const scan = await scanDocumentFolder(path)
        return {
          ok: true,
          value: { canceled: false, path, pdfCount: scan.files.length }
        }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'That folder could not be read.') }
      }
    }
  )

  // --- matching ------------------------------------------------------------

  ipcMain.handle(
    CHANNEL_DOC_MATCH,
    async (
      _event,
      folder: string,
      employees: Employee[]
    ): Promise<IpcResult<DocumentMatchResult>> => {
      try {
        await requireOfficeFile(folder, 'document-mail-sender')
        const scan = await scanDocumentFolder(folder)
        return { ok: true, value: matchDocuments(employees, scan.files) }
      } catch (error) {
        if (error instanceof UnreadableFolderError) {
          return { ok: false, error: { message: error.message, detail: error.detail } }
        }
        return { ok: false, error: toAppError(error, 'The documents could not be matched.') }
      }
    }
  )

  // --- the message ---------------------------------------------------------

  ipcMain.handle(
    CHANNEL_DOC_PREVIEW,
    async (
      _event,
      profileId: string,
      recipientName: string,
      draft: DocumentMessageDraft
    ): Promise<IpcResult<DocumentPreview>> => {
      try {
        const template = await loadTemplate(profileId)
        const from = await senderIdentity(profileId)
        const message = composeDocument(template, recipientName, draft)

        return {
          ok: true,
          value: {
            senderName: from.name,
            senderEmail: from.address,
            signatureName: template.signatureName,
            subject: message.subject,
            greeting: message.greeting,
            html: message.html,
            text: message.text
          }
        }
      } catch (error) {
        if (error instanceof TemplateError) {
          return { ok: false, error: { message: error.message, detail: error.detail } }
        }
        return { ok: false, error: toAppError(error, 'The message could not be built.') }
      }
    }
  )

  // --- the run -------------------------------------------------------------

  ipcMain.handle(
    CHANNEL_DOC_RUN_START,
    async (
      event,
      args: {
        folder: string
        rows: DocumentRow[]
        profileId: string
        draft: DocumentMessageDraft
      }
    ): Promise<IpcResult<RunSummary>> => {
      try {
        await requireProgramAccess('document-mail-sender', true)
        const window = BrowserWindow.fromWebContents(event.sender)

        // Read once for the whole run rather than per message.
        await requireProgramAccess('document-mail-sender', true)
        const template = await loadTemplate(args.profileId)
        const from = await senderIdentity(args.profileId)

        if (await centralMailEnabled()) {
          return {
            ok: true,
            value: await startCentralRun({
              tool: 'documents', rows: args.rows, isSendable: isDocumentRowSendable,
              buildMessage: (row) => buildDocumentMessage(row, args.folder, template, args.draft),
              from, delayMs: (await readSettings()).sendDelayMs,
              onProgress: (progress) => {
                if (window && !window.isDestroyed()) window.webContents.send(CHANNEL_RUN_PROGRESS, progress)
              }
            })
          }
        }

        const credentials = await credentialsOrFail()
        if ('error' in credentials) return credentials

        return {
          ok: true,
          value: await startRun({
            tool: 'documents',
            rows: args.rows,
            isSendable: isDocumentRowSendable,
            buildMessage: (row) =>
              buildDocumentMessage(row, args.folder, template, args.draft),
            from,
            smtp: credentials.smtp,
            password: credentials.password,
            delayMs: credentials.delayMs,
            onProgress: (progress: RunProgress) => {
              if (window && !window.isDestroyed()) {
                window.webContents.send(CHANNEL_RUN_PROGRESS, progress)
              }
            }
          })
        }
      } catch (error) {
        return { ok: false, error: describe(error) }
      }
    }
  )

  ipcMain.handle(
    CHANNEL_DOC_SEND_ONE,
    async (
      _event,
      args: {
        folder: string
        row: DocumentRow
        profileId: string
        draft: DocumentMessageDraft
      }
    ): Promise<IpcResult<{ sent: boolean; message?: string; detail?: string }>> => {
      try {
        await requireProgramAccess('document-mail-sender', true)
        const template = await loadTemplate(args.profileId)
        if (await centralMailEnabled()) {
          const summary = await startCentralRun({
            tool: 'documents', rows: [args.row], isSendable: isDocumentRowSendable,
            buildMessage: (row) => buildDocumentMessage(row, args.folder, template, args.draft),
            from: await senderIdentity(args.profileId), delayMs: 0, allowDuplicate: true, onProgress: () => {}
          })
          const failure = summary.failed[0]
          return { ok: true, value: {
            sent: summary.sent.length === 1,
            ...(failure ? { message: failure.message, detail: failure.detail } : {})
          } }
        }
        const credentials = await credentialsOrFail()
        if ('error' in credentials) return credentials

        const outcome = await sendOneAgain({
          tool: 'documents',
          row: args.row,
          isSendable: isDocumentRowSendable,
          buildMessage: (row) => buildDocumentMessage(row, args.folder, template, args.draft),
          from: await senderIdentity(args.profileId),
          smtp: credentials.smtp,
          password: credentials.password
        })

        return {
          ok: true,
          value: {
            sent: outcome.sent,
            message: outcome.failure?.message,
            detail: outcome.failure?.detail
          }
        }
      } catch (error) {
        return { ok: false, error: describe(error) }
      }
    }
  )

  ipcMain.handle(
    CHANNEL_DOC_ALREADY_SENT,
    (): IpcResult<{ employeeIds: string[]; running: boolean }> => ({
      ok: true,
      value: {
        employeeIds: [...new Set([...alreadySent('documents'), ...centralAlreadySent('documents')])],
        running: isRunning() || centralMailRunning()
      }
    })
  )

  // --- the report ----------------------------------------------------------

  ipcMain.handle(
    CHANNEL_DOC_SAVE_REPORT,
    async (
      event,
      args: {
        match: DocumentMatchResult
        runRows: Record<string, RunRowState>
        summary: RunSummary | null
        /** The subject, which heads the report. */
        subject: string
        senderName: string
        senderEmail: string
      }
    ): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> => {
      try {
        const report = buildDocumentReport(args)
        await requireProgramAccess('document-mail-sender', true)
        const window = BrowserWindow.fromWebContents(event.sender)

        const options: Electron.SaveDialogOptions = {
          title: 'Save the report',
          defaultPath: suggestedFileName(report, 'xlsx'),
          filters: [
            { name: 'Excel workbook', extensions: ['xlsx'] },
            { name: 'CSV file', extensions: ['csv'] }
          ]
        }

        const chosen = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)

        if (chosen.canceled || !chosen.filePath) {
          return { ok: true, value: { canceled: true } }
        }

        await requireOfficeFile(chosen.filePath, 'document-mail-sender')
        await writeReport(chosen.filePath, report)

        // A record now exists outside the application, so closing is safe.
        markReportSaved('documents')

        return { ok: true, value: { canceled: false, path: chosen.filePath } }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The report could not be saved.') }
      }
    }
  )
}

/**
 * Everything needed to open a connection, or a message saying what is missing.
 *
 * The same check the attendance tool makes, for the same reason: an
 * unconfigured mail server should be caught before anybody has been emailed.
 */
async function credentialsOrFail(): Promise<
  | { smtp: Awaited<ReturnType<typeof readSettings>>['smtp']; password: string; delayMs: number }
  | { ok: false; error: { message: string } }
> {
  const settings = await readSettings()

  if (!settings.smtp.host.trim()) {
    return {
      ok: false,
      error: { message: 'The mail server has not been set up yet. Open Settings first.' }
    }
  }

  const password = await getSecret(SMTP_PASSWORD_KEY)
  if (settings.smtp.username && !password) {
    return {
      ok: false,
      error: {
        message: 'No mail-server password is saved on this computer. Open Settings and enter it.'
      }
    }
  }

  return { smtp: settings.smtp, password: password ?? '', delayMs: settings.sendDelayMs }
}

function describe(error: unknown): { message: string; detail?: string } {
  if (error instanceof RunError || error instanceof TemplateError) {
    return { message: error.message, detail: error.detail }
  }
  return toAppError(error, 'The run could not be started.')
}

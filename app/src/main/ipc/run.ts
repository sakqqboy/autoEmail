import { requireProgramAccess } from '../auth/program-access'
import { ipcMain, BrowserWindow } from 'electron'
import type { IpcResult, MatchedRow, RunProgress, RunSummary } from '../../shared/types'
import { getSecret, readSettings, SMTP_PASSWORD_KEY } from '../config/store'
import {
  alreadySent,
  isRunning,
  markReportSaved,
  requestStop,
  RunError,
  sendOneAgain,
  startRun
} from '../email/runner'
import { TemplateError } from '../../core/template/load'
import { loadAttendanceTemplate, senderIdentity } from '../email/profiles'
import { buildAttendanceMessage, isAttendanceRowSendable } from '../email/attendance'
import { toAppError } from './result'
import {
  centralAlreadySent,
  centralMailEnabled,
  centralMailRunning,
  startCentralRun,
  stopCentralMail
} from '../email/central-queue'

export const CHANNEL_RUN_START = 'run:start'
export const CHANNEL_RUN_STOP = 'run:stop'
export const CHANNEL_RUN_SEND_ONE = 'run:send-one'
export const CHANNEL_RUN_ALREADY_SENT = 'run:already-sent'
export const CHANNEL_RUN_REPORT_SAVED = 'run:report-saved'
/** Main → renderer. One message per thing that happens. */
export const CHANNEL_RUN_PROGRESS = 'run:progress'

interface StartArgs {
  folder: string
  rows: MatchedRow[]
  profileId: string
}

export function registerRunHandlers(): void {
  ipcMain.handle(
    CHANNEL_RUN_START,
    async (event, args: StartArgs): Promise<IpcResult<RunSummary>> => {
      try {
        await requireProgramAccess('attendance-mail-sender', true)
        const window = BrowserWindow.fromWebContents(event.sender)

        // Loaded once for the whole run rather than per message: the template
        // is the same for all of them, and a run of seventy should not read
        // and parse the same XML seventy times.
        const attendance = {
          template: await loadAttendanceTemplate(args.profileId),
          from: await senderIdentity(args.profileId)
        }

        if (await centralMailEnabled()) {
          return {
            ok: true,
            value: await startCentralRun({
              tool: 'attendance', rows: args.rows, isSendable: isAttendanceRowSendable,
              buildMessage: (row) => buildAttendanceMessage(row, args.folder, attendance.template),
              from: attendance.from, delayMs: (await readSettings()).sendDelayMs,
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
            tool: 'attendance',
            rows: args.rows,
            isSendable: isAttendanceRowSendable,
            buildMessage: (row) =>
              buildAttendanceMessage(row, args.folder, attendance.template),
            from: attendance.from,
            smtp: credentials.smtp,
            password: credentials.password,
            delayMs: credentials.delayMs,
            onProgress: (progress: RunProgress) => {
              // The window can be gone if the operator closed it mid-run.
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

  ipcMain.handle(CHANNEL_RUN_STOP, (): IpcResult<null> => {
    requestStop()
    void stopCentralMail()
    return { ok: true, value: null }
  })

  ipcMain.handle(
    CHANNEL_RUN_SEND_ONE,
    async (
      _event,
      args: { folder: string; row: MatchedRow; profileId: string }
    ): Promise<IpcResult<{ sent: boolean; message?: string; detail?: string }>> => {
      try {
        await requireProgramAccess('attendance-mail-sender', true)
        const template = await loadAttendanceTemplate(args.profileId)
        if (await centralMailEnabled()) {
          const summary = await startCentralRun({
            tool: 'attendance', rows: [args.row], isSendable: isAttendanceRowSendable,
            buildMessage: (row) => buildAttendanceMessage(row, args.folder, template),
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
          tool: 'attendance',
          row: args.row,
          isSendable: isAttendanceRowSendable,
          buildMessage: (row) => buildAttendanceMessage(row, args.folder, template),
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

  ipcMain.handle(CHANNEL_RUN_REPORT_SAVED, (): IpcResult<null> => {
    markReportSaved('attendance')
    return { ok: true, value: null }
  })

  ipcMain.handle(
    CHANNEL_RUN_ALREADY_SENT,
    (): IpcResult<{ employeeIds: string[]; running: boolean }> => ({
      ok: true,
      value: {
        employeeIds: [...new Set([...alreadySent('attendance'), ...centralAlreadySent('attendance')])],
        running: isRunning() || centralMailRunning()
      }
    })
  )
}

/**
 * Everything needed to open a connection, or a message saying what is missing.
 *
 * Checked before a run rather than on the first message, so an unconfigured
 * mail server is caught before anybody has been emailed.
 */
async function credentialsOrFail(): Promise<
  | { smtp: Awaited<ReturnType<typeof readSettings>>['smtp']; password: string; delayMs: number }
  | { ok: false; error: { message: string } }
> {
  const settings = await readSettings()

  if (!settings.smtp.host) {
    return {
      ok: false,
      error: { message: 'The mail server has not been set up yet. Open Settings first.' }
    }
  }

  const password = (await getSecret(SMTP_PASSWORD_KEY)) ?? ''
  if (settings.smtp.username && !password) {
    return {
      ok: false,
      error: {
        message:
          'The password for the mail server is not stored. Open Settings and enter it first.'
      }
    }
  }

  return { smtp: settings.smtp, password, delayMs: settings.sendDelayMs }
}

function describe(error: unknown): { message: string; detail?: string } {
  if (error instanceof RunError || error instanceof TemplateError) {
    return { message: error.message, detail: error.detail }
  }
  return toAppError(error, 'The sending run could not be started.')
}

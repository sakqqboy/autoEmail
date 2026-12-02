import { requireOfficeFile } from '../network-monitor/office-target'
import { requireProgramAccess } from '../auth/program-access'
import { writeFile } from 'node:fs/promises'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import JSZip from 'jszip'
import type { IpcResult } from '../../shared/types'
import type { SignatureRequest, SignatureShareRequest, SignatureShareResult } from '../../shared/emclient'
import { buildSignatureFile, suggestedFileName } from '../../core/emclient/build'
import { buildImportGuide, buildSignatureShareMessage, signatureArchiveName } from '../../core/emclient/share'
import { describeMailError } from '../../core/email/errors'
import { TemplateError } from '../../core/template/load'
import { toAppError } from './result'
import { requireSignedIn } from '../auth/session'
import { getSecret, readSettings, SMTP_PASSWORD_KEY } from '../config/store'
import { readProfiles, readTemplateFor } from '../../core/template/profiles'
import { templatesDir } from '../paths'
import { RunError, sendStandaloneEmail } from '../email/runner'

export const CHANNEL_PREVIEW_SIGNATURE = 'emclient:preview'
export const CHANNEL_SAVE_SIGNATURE = 'emclient:save'
export const CHANNEL_REVEAL_SIGNATURE = 'emclient:reveal'
export const CHANNEL_SHARE_SIGNATURE = 'emclient:share'

/**
 * Building the eM Client settings file happens here rather than in the
 * renderer, for the same reason every other file in the application does: the
 * renderer has no disk and no Node, and the builder needs `node:crypto` for the
 * version-5 uids. The renderer sends the form and gets back either the text to
 * show or the path it was written to.
 */
export function registerEmClientHandlers(): void {
  const savedPaths = new Set<string>()
  ipcMain.handle(
    CHANNEL_PREVIEW_SIGNATURE,
    async (_event, request: SignatureRequest): Promise<IpcResult<string>> => {
      try {
        await requireProgramAccess('email-signature')
        return { ok: true, value: buildSignatureFile(request) }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The signature could not be built.') }
      }
    }
  )

  ipcMain.handle(
    CHANNEL_SAVE_SIGNATURE,
    async (
      event,
      request: SignatureRequest
    ): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> => {
      try {
        requireSignedIn()
        await requireProgramAccess('email-signature', true)
        // Built before the dialog opens, so a request that cannot be built says
        // so instead of asking where to put a file it will never write.
        const completeRequest = { ...request, output: 'all' as const }
        const xml = buildSignatureFile(completeRequest)
        const window = BrowserWindow.fromWebContents(event.sender)

        const options: Electron.SaveDialogOptions = {
          title: 'Save the eM Client signature file',
          defaultPath: suggestedFileName(completeRequest),
          filters: [{ name: 'eM Client settings', extensions: ['xml'] }]
        }

        const chosen = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)

        if (chosen.canceled || !chosen.filePath) return { ok: true, value: { canceled: true } }

        requireSignedIn()
        await requireProgramAccess('email-signature', true)
        await requireOfficeFile(chosen.filePath)
        await writeFile(chosen.filePath, xml, 'utf8')
        savedPaths.add(chosen.filePath)
        return { ok: true, value: { canceled: false, path: chosen.filePath } }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The signature file could not be saved.') }
      }
    }
  )

  ipcMain.handle(CHANNEL_REVEAL_SIGNATURE, async (_event, path: string): Promise<IpcResult<null>> => {
    try {
      requireSignedIn()
      if (!savedPaths.has(path)) throw new Error('Save a signature file first.')
      await requireOfficeFile(path, 'email-signature')
      shell.showItemInFolder(path)
      return { ok: true, value: null }
    } catch (error) { return { ok: false, error: toAppError(error, 'The saved file could not be shown.') } }
  })

  ipcMain.handle(
    CHANNEL_SHARE_SIGNATURE,
    async (
      _event,
      args: SignatureShareRequest
    ): Promise<IpcResult<SignatureShareResult>> => {
      try {
        requireSignedIn()
        await requireProgramAccess('email-signature', true)
        const request = { ...args.request, output: 'all' as const }
        const xml = buildSignatureFile(request)
        const dir = templatesDir()
        const catalogue = await readProfiles(dir)
        const sender = catalogue.profiles.find((profile) => profile.id === args.senderProfileId)
        const itProfile = catalogue.profiles.find((profile) => profile.id === 'surasak')
        if (!sender || sender.department !== 'it') throw new TemplateError('Choose a valid IT sender.')
        if (!itProfile) throw new TemplateError('The IT sender template could not be found.')

        const settings = await readSettings()
        if (!settings.smtp.host.trim()) {
          return { ok: false, error: { message: 'The mail server has not been set up yet. Open Settings first.' } }
        }
        const password = await getSecret(SMTP_PASSWORD_KEY)
        if (settings.smtp.username && !password) {
          return { ok: false, error: { message: 'No mail-server password is saved on this computer. Open Settings and enter it.' } }
        }

        const xmlFileName = suggestedFileName(request)
        const archiveName = signatureArchiveName(request)
        const zip = new JSZip()
        zip.file(xmlFileName, xml)
        zip.file('README - Import to eM Client.txt', `\uFEFF${buildImportGuide(request, xmlFileName)}`)
        const archive = await zip.generateAsync({
          type: 'nodebuffer',
          compression: 'DEFLATE',
          compressionOptions: { level: 6 }
        })
        const message = buildSignatureShareMessage(await readTemplateFor(dir, itProfile), request)

        requireSignedIn()
        await requireProgramAccess('email-signature', true)
        await sendStandaloneEmail({
          from: { name: sender.displayName, address: sender.email },
          to: request.email.trim(),
          subject: message.subject,
          html: message.html,
          text: message.text,
          attachments: [{ filename: archiveName, content: archive, contentType: 'application/zip' }],
          smtp: settings.smtp,
          password: password ?? ''
        })

        return {
          ok: true,
          value: {
            recipient: request.email.trim(),
            sender: sender.email,
            archiveName,
            sentAt: new Date().toISOString()
          }
        }
      } catch (error) {
        if (error instanceof RunError || error instanceof TemplateError) {
          return { ok: false, error: { message: error.message, detail: error.detail } }
        }
        const failure = describeMailError(error)
        return { ok: false, error: { message: failure.message, detail: failure.detail } }
      }
    }
  )
}

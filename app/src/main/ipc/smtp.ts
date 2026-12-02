import { requireProgramAccess } from '../auth/program-access'
import { ipcMain } from 'electron'
import type { AppSettings, IpcResult, SettingsStatus } from '../../shared/types'
import {
  canStoreSecrets,
  getSecret,
  hasStoredPassword,
  readSettings,
  setSecret,
  SMTP_PASSWORD_KEY,
  writeSettings
} from '../config/store'
import { verifyConnection } from '../email/transport'
import { describeMailError } from '../../core/email/errors'
import { toAppError } from './result'
import { isCentralAssetApiConfigured, requestFromRenderer } from '../api/tcf-asset'
import { readMailSettingsStatus, saveCentralMailSettings } from '../email/settings'

export const CHANNEL_SETTINGS_STATUS = 'smtp:status'
export const CHANNEL_SETTINGS_SAVE = 'smtp:save'
export const CHANNEL_SETTINGS_VERIFY = 'smtp:verify'

export function registerSmtpHandlers(): void {
  ipcMain.handle(CHANNEL_SETTINGS_STATUS, async (): Promise<IpcResult<SettingsStatus>> => {
    try {
      return {
        ok: true,
        value: await readMailSettingsStatus()
      }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'Your settings could not be read.') }
    }
  })

  /**
   * Saves settings, and the password only when one was typed.
   *
   * `password === null` means "leave whatever is stored alone", which is what
   * lets the screen show a filled-in field without ever reading the secret
   * back into the renderer.
   */
  ipcMain.handle(
    CHANNEL_SETTINGS_SAVE,
    async (
      _event,
      patch: Partial<AppSettings>,
      password: string | null
    ): Promise<IpcResult<SettingsStatus>> => {
      try {
        if (isCentralAssetApiConfigured()) {
          const current = await readMailSettingsStatus()
          if (current.canManageMail) {
            await saveCentralMailSettings({ ...current.settings, ...patch }, password)
          } else if (password !== null) {
            throw new Error('Only IT can change the shared mail password.')
          }
          // Only the sender preference belongs to this Windows profile.
          if (patch.senderProfileId !== undefined) await writeSettings({ senderProfileId: patch.senderProfileId })
          return { ok: true, value: await readMailSettingsStatus() }
        }
        await requireProgramAccess('configuration-reminders', true)
        const settings = await writeSettings(patch)
        if (password !== null) {
          await setSecret(SMTP_PASSWORD_KEY, password === '' ? null : password)
        }
        return {
          ok: true,
          value: {
            settings,
            hasPassword: await hasStoredPassword(),
            canStoreSecrets: canStoreSecrets()
          }
        }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'Your settings could not be saved.') }
      }
    }
  )

  /**
   * Opens a connection and signs in, then hangs up. No email is sent and
   * nothing reaches a recipient — this is a reachability check, not a test
   * message.
   */
  ipcMain.handle(
    CHANNEL_SETTINGS_VERIFY,
    async (_event, password: string | null): Promise<IpcResult<{ verifiedAt: string }>> => {
      try {
        if (isCentralAssetApiConfigured()) {
          return { ok: true, value: await requestFromRenderer<{ verifiedAt: string }>({
            method: 'POST', path: '/mail-jobs/settings/verify', body: {}
          }) }
        }
        await requireProgramAccess('configuration-reminders', true)
        const settings = await readSettings()

        if (!settings.smtp.host) {
          return { ok: false, error: { message: 'Enter the mail server address first.' } }
        }

        const secret = password ?? (await getSecret(SMTP_PASSWORD_KEY))
        if (settings.smtp.username && !secret) {
          return {
            ok: false,
            error: { message: 'Enter the password for this account first.' }
          }
        }

        await verifyConnection(settings.smtp, secret ?? '')
        return { ok: true, value: { verifiedAt: new Date().toISOString() } }
      } catch (error) {
        const failure = describeMailError(error)
        return { ok: false, error: { message: failure.message, detail: failure.detail } }
      }
    }
  )
}

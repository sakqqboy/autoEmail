import { ipcMain } from 'electron'
import type { AppSettings, IpcResult } from '../../shared/types'
import { readSettings, writeSettings, canStoreSecrets } from '../config/store'
import { toAppError } from './result'

export const CHANNEL_SETTINGS_READ = 'settings:read'
export const CHANNEL_SETTINGS_WRITE = 'settings:write'
export const CHANNEL_SETTINGS_CAN_STORE_SECRETS = 'settings:can-store-secrets'

export function registerSettingsHandlers(): void {
  ipcMain.handle(CHANNEL_SETTINGS_READ, async (): Promise<IpcResult<AppSettings>> => {
    try {
      return { ok: true, value: await readSettings() }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'Your settings could not be read.') }
    }
  })

  ipcMain.handle(
    CHANNEL_SETTINGS_WRITE,
    async (_event, patch: Partial<AppSettings>): Promise<IpcResult<AppSettings>> => {
      try {
        return { ok: true, value: await writeSettings(patch) }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'Your settings could not be saved.') }
      }
    }
  )

  ipcMain.handle(CHANNEL_SETTINGS_CAN_STORE_SECRETS, (): IpcResult<boolean> => {
    return { ok: true, value: canStoreSecrets() }
  })
}

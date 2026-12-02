import type { AppSettings, SettingsStatus, SmtpSettings } from '../../shared/types'
import { isCentralAssetApiConfigured, requestFromRenderer } from '../api/tcf-asset'
import { canStoreSecrets, hasStoredPassword, readSettings } from '../config/store'

export interface CentralMailSettings {
  enabled: boolean
  smtp: SmtpSettings
  delayMs: number
  hasPassword: boolean
  canManage: boolean
}

export async function readMailSettingsStatus(): Promise<SettingsStatus> {
  const settings = await readSettings()
  if (!isCentralAssetApiConfigured()) {
    return { settings, hasPassword: await hasStoredPassword(), canStoreSecrets: canStoreSecrets(), delivery: 'local' }
  }
  const shared = await requestFromRenderer<CentralMailSettings>({ path: '/mail-jobs/settings' })
  if (!shared.smtp) throw new Error('The central server needs the shared mail settings update. Please contact IT.')
  return {
    settings: { ...settings, smtp: shared.smtp, sendDelayMs: shared.delayMs },
    hasPassword: shared.hasPassword, canStoreSecrets: false,
    delivery: 'central', canManageMail: shared.canManage, mailConfigured: shared.enabled
  }
}

export async function saveCentralMailSettings(settings: AppSettings, password: string | null): Promise<void> {
  await requestFromRenderer({ method: 'PUT', path: '/mail-jobs/settings', body: {
    ...settings.smtp, password, delayMs: settings.sendDelayMs
  } })
}

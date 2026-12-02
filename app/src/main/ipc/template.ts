import { ipcMain } from 'electron'
import type { AttendancePeriod, IpcResult, MessagePreview, SenderProfile } from '../../shared/types'
import { readProfiles } from '../../core/template/profiles'
import { compose } from '../../core/template/compose'
import { TemplateError } from '../../core/template/load'
import { templatesDir } from '../paths'
import { loadAttendanceTemplate } from '../email/profiles'
import { toAppError } from './result'

export const CHANNEL_LIST_PROFILES = 'template:profiles'
export const CHANNEL_PREVIEW_MESSAGE = 'template:preview'

export function registerTemplateHandlers(): void {
  ipcMain.handle(
    CHANNEL_LIST_PROFILES,
    async (): Promise<IpcResult<{ profiles: SenderProfile[]; defaultProfileId: string }>> => {
      try {
        return { ok: true, value: await readProfiles(templatesDir()) }
      } catch (error) {
        return { ok: false, error: describe(error, 'The list of senders could not be read.') }
      }
    }
  )

  ipcMain.handle(
    CHANNEL_PREVIEW_MESSAGE,
    async (
      _event,
      profileId: string,
      period: AttendancePeriod,
      recipientName: string
    ): Promise<IpcResult<MessagePreview>> => {
      try {
        const dir = templatesDir()
        const { profiles, defaultProfileId } = await readProfiles(dir)

        const profile =
          profiles.find((p) => p.id === profileId) ??
          profiles.find((p) => p.id === defaultProfileId)

        if (!profile) {
          return {
            ok: false,
            error: { message: 'That sender could not be found.' }
          }
        }

        const template = await loadAttendanceTemplate(profile.id)
        const message = compose(template, period, recipientName, { logoSrc: '' })

        return {
          ok: true,
          value: {
            profile,
            signatureName: template.signatureName,
            subject: message.subject,
            heading: message.heading,
            greeting: message.greeting,
            html: message.html,
            text: message.text
          }
        }
      } catch (error) {
        return { ok: false, error: describe(error, 'The email could not be prepared.') }
      }
    }
  )
}

function describe(error: unknown, fallback: string) {
  if (error instanceof TemplateError) {
    return { message: error.message, detail: error.detail }
  }
  return toAppError(error, fallback)
}

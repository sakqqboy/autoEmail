import type { SenderProfile } from '../../shared/types'
import { readProfiles, readTemplateFor } from '../../core/template/profiles'
import { TemplateError, type LoadedTemplate } from '../../core/template/load'
import { templatesDir } from '../paths'
import type { SenderIdentity } from './runner'
import { buildDepartmentMailTemplate } from '../../core/emclient/build'
import { findSignatureDepartment, type SignatureDepartmentId } from '../../shared/emclient'

/**
 * Looking up who is sending, and the signature they send with.
 *
 * Both tools ask the same two questions of the same three profiles, so this
 * sits between them and `core/template/profiles.ts` rather than being copied
 * into each. Falling back to the default profile is deliberate: a stale
 * `senderProfileId` in the settings file should not stop a run, and the review
 * screen names whoever it resolved to before anything is sent.
 */

async function profileOrDefault(profileId: string): Promise<SenderProfile> {
  const dir = templatesDir()
  const { profiles, defaultProfileId } = await readProfiles(dir)
  const profile =
    profiles.find((p) => p.id === profileId) ?? profiles.find((p) => p.id === defaultProfileId)

  if (!profile) throw new TemplateError('That sender could not be found.')
  return profile
}

export async function loadTemplate(profileId: string): Promise<LoadedTemplate> {
  return readTemplateFor(templatesDir(), await profileOrDefault(profileId))
}

/**
 * Attendance mail follows the current Email Template & Signature Builder
 * collection. The sender's department selects the house design; their profile
 * supplies the same personal details that appear in the signature builder.
 */
export async function loadAttendanceTemplate(profileId: string): Promise<LoadedTemplate> {
  const profile = await profileOrDefault(profileId)
  const department = profile.department as SignatureDepartmentId | undefined
  if (!department || !findSignatureDepartment(department)) {
    throw new TemplateError(`No department template is configured for ${profile.displayName}.`)
  }
  if (!profile.mobile?.trim()) {
    throw new TemplateError(`No mobile number is configured for ${profile.displayName}'s signature.`)
  }
  try {
    return buildDepartmentMailTemplate({
      style: 'start-emclients-2029',
      department,
      name: profile.displayName,
      jobTitle: profile.jobTitle ?? '',
      email: profile.email,
      mobile: profile.mobile,
      output: 'all'
    })
  } catch (error) {
    throw new TemplateError(
      `The current ${findSignatureDepartment(department)?.name ?? department} email template could not be prepared.`,
      error instanceof Error ? error.message : undefined
    )
  }
}

export async function senderIdentity(profileId: string): Promise<SenderIdentity> {
  const profile = await profileOrDefault(profileId)
  return { name: profile.displayName, address: profile.email }
}

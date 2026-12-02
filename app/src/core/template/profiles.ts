import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseTemplateXml, TemplateError, type LoadedTemplate } from './load'

/**
 * Sender profiles.
 *
 * Two signature files were supplied, one per HR person, differing only in the
 * name and mobile number. Neither carries an email address — the signature
 * shows phone numbers only — so the address each profile sends from lives in
 * `templates/profiles.json` beside them.
 */

export interface SenderProfile {
  id: string
  displayName: string
  displayNameThai: string
  email: string
  department?: string
  jobTitle?: string
  mobile?: string
  /** File name of the signature XML, relative to the templates folder. */
  file: string
}

export interface ProfileCatalogue {
  profiles: SenderProfile[]
  defaultProfileId: string
}

interface RawCatalogue {
  defaultProfileId?: unknown
  profiles?: unknown
}

export async function readProfiles(templatesDir: string): Promise<ProfileCatalogue> {
  const path = join(templatesDir, 'profiles.json')

  let raw: string
  try {
    raw = await readFile(path, 'utf-8')
  } catch (error) {
    throw new TemplateError(
      'The list of senders could not be read. The application may not be installed correctly.',
      `${path}: ${error instanceof Error ? error.message : 'unreadable'}`
    )
  }

  let parsed: RawCatalogue
  try {
    parsed = JSON.parse(raw) as RawCatalogue
  } catch (error) {
    throw new TemplateError(
      'The list of senders is not readable — profiles.json contains a syntax error.',
      error instanceof Error ? error.message : undefined
    )
  }

  const profiles = Array.isArray(parsed.profiles)
    ? parsed.profiles.filter(isProfile).map(toProfile)
    : []

  if (profiles.length === 0) {
    throw new TemplateError('No senders are configured, so no email can be addressed.')
  }

  const requested = typeof parsed.defaultProfileId === 'string' ? parsed.defaultProfileId : ''
  const defaultProfileId = profiles.some((p) => p.id === requested)
    ? requested
    : (profiles[0] as SenderProfile).id

  return { profiles, defaultProfileId }
}

/** Loads the signature that belongs to one profile. */
export async function readTemplateFor(
  templatesDir: string,
  profile: SenderProfile
): Promise<LoadedTemplate> {
  const path = join(templatesDir, profile.file)
  let xml: string
  try {
    xml = await readFile(path, 'utf-8')
  } catch (error) {
    throw new TemplateError(
      `The email template for ${profile.displayName} could not be opened.`,
      `${path}: ${error instanceof Error ? error.message : 'unreadable'}`
    )
  }
  return parseTemplateXml(xml)
}

function isProfile(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v['id'] === 'string' &&
    typeof v['file'] === 'string' &&
    typeof v['email'] === 'string'
  )
}

function toProfile(value: Record<string, unknown>): SenderProfile {
  return {
    id: value['id'] as string,
    file: value['file'] as string,
    email: value['email'] as string,
    department: typeof value['department'] === 'string' ? value['department'] : undefined,
    jobTitle: typeof value['jobTitle'] === 'string' ? value['jobTitle'] : undefined,
    mobile: typeof value['mobile'] === 'string' ? value['mobile'] : undefined,
    displayName:
      typeof value['displayName'] === 'string' ? value['displayName'] : (value['id'] as string),
    displayNameThai:
      typeof value['displayNameThai'] === 'string' ? value['displayNameThai'] : ''
  }
}

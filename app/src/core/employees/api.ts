import { splitName } from './names'

export interface TcgWorkspaceEmployee {
  id?: unknown
  eid?: unknown
  name?: unknown
  nickname?: unknown
  email?: unknown
  phone?: unknown
  status?: unknown
  role?: unknown
  designation?: unknown
  position?: unknown
  department?: unknown
  team_id?: unknown
  teamId?: unknown
  entity_id?: unknown
  entityId?: unknown
  employment_status?: unknown
  employmentStatus?: unknown
  joining_date?: unknown
  joiningDate?: unknown
  resigned_date?: unknown
  resignedDate?: unknown
  updated_at?: unknown
  updatedAt?: unknown
  [key: string]: unknown
}

export interface NormalizedApiEmployee {
  externalId: string
  employeeCode: string | null
  fullName: string
  firstName: string
  lastName: string
  nickname: string | null
  email: string | null
  phone: string | null
  status: string
  employmentStatus: string | null
  joiningDate: string | null
  resignedDate: string | null
  sourceUpdatedAt: string | null
  entityId: string | null
  department: string | null
  teamId: string | null
  position: string | null
  raw: TcgWorkspaceEmployee
}

export class InvalidApiEmployeeError extends Error {}

export function unwrapEmployeeResponse(payload: unknown): TcgWorkspaceEmployee[] {
  if (Array.isArray(payload)) return payload as TcgWorkspaceEmployee[]

  if (isRecord(payload) && Array.isArray(payload.data)) {
    const meta = isRecord(payload.meta) ? payload.meta : null
    const pagination = isRecord(payload.pagination) ? payload.pagination : null
    const total = [meta?.total, pagination?.total, payload.total]
      .find((value) => typeof value === 'number' && Number.isFinite(value))
    if (typeof total === 'number' && total > payload.data.length) {
      throw new Error(
        `The employee API returned ${payload.data.length} of ${total} employees. ` +
        'A partial page cannot replace the company directory.'
      )
    }
    return payload.data as TcgWorkspaceEmployee[]
  }

  throw new Error('The employee API returned an unexpected response format.')
}

export function normalizeApiEmployee(raw: TcgWorkspaceEmployee): NormalizedApiEmployee {
  const externalId = text(raw.id)
  if (!externalId) throw new InvalidApiEmployeeError('Employee record has no source ID.')

  const name = splitName(text(raw.name) ?? '')
  if (!name.fullName) {
    throw new InvalidApiEmployeeError(`Employee ${externalId} has no name.`)
  }

  const status = text(raw.status) ?? 'Unknown'
  // TCG Workspace uses `role` for the corporate level (Senior, Junior, ...).
  // `position` and `designation` can be job descriptions such as Accountant,
  // so they are fallbacks rather than the first choice.
  const rawPosition = text(raw.role) ?? text(raw.position) ?? text(raw.designation)

  return {
    externalId,
    employeeCode: text(raw.eid),
    fullName: name.fullName,
    firstName: name.firstName,
    lastName: name.lastName,
    nickname: text(raw.nickname),
    email: normalizedEmail(raw.email),
    phone: text(raw.phone),
    status,
    employmentStatus: text(raw.employment_status) ?? text(raw.employmentStatus),
    joiningDate: text(raw.joining_date) ?? text(raw.joiningDate),
    resignedDate: text(raw.resigned_date) ?? text(raw.resignedDate),
    sourceUpdatedAt: text(raw.updated_at) ?? text(raw.updatedAt),
    entityId: text(raw.entity_id) ?? text(raw.entityId),
    department: text(raw.department),
    teamId: text(raw.team_id) ?? text(raw.teamId),
    position: rawPosition,
    raw
  }
}

export function normalizedAlias(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('en-US')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0E00-\u0E7F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function text(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const result = String(value).normalize('NFC').trim()
  return result || null
}

function normalizedEmail(value: unknown): string | null {
  const result = text(value)
  return result ? result.toLocaleLowerCase('en-US') : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

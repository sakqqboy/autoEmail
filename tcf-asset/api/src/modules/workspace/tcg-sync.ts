import { z } from 'zod'
import { ApiError } from '../../common/errors.ts'
import type { WorkspaceEmployee, DirectorySnapshot } from './workspace.repository.ts'

// Only retain directory fields. The detailed endpoint also returns private
// account fields that must never be copied into the shared directory. The
// terminal user ID is retained solely to match read-only attendance scans.
const nullable = z.string().nullable().optional()
const employeeSchema = z.object({
  id: z.string().trim().min(1), name: z.string().trim().min(1),
  eid: nullable, nickname: nullable, email: z.string().email().nullable().optional(), phone: nullable,
  status: z.string().trim().min(1), department: nullable, department_id: nullable, role: nullable,
  position: nullable, designation: nullable, entity_id: nullable, entityId: nullable,
  team_id: nullable, teamId: nullable, employment_status: nullable, employmentStatus: nullable,
  deviceUserId: z.union([z.string(), z.number()]).nullable().optional(),
  device_user_id: z.union([z.string(), z.number()]).nullable().optional()
})
export type TcgEmployee = z.infer<typeof employeeSchema>
export interface TcgSyncSource {
  roster: TcgEmployee[]
  details: TcgEmployee[]
  detailsUnavailable: boolean
}
export type TcgSyncReader = (token: string, options?: { deviceUserIds?: string[] }) => Promise<TcgSyncSource>

export function createTcgDetailReader(baseUrl: string, request: typeof fetch = fetch) {
  return async (token: string, externalId: string, parentSignal?: AbortSignal): Promise<TcgEmployee | null> => {
    const response = await request(new URL(`/api/items/employees/${encodeURIComponent(externalId)}`, baseUrl), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: parentSignal ? AbortSignal.any([parentSignal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000), redirect: 'error'
    })
    if (response.status === 401) throw ApiError.unauthorized('Your TCG Workspace sign-in has expired.')
    if (!response.ok) return null
    const parsed = employeeSchema.safeParse(await response.json().catch(() => null))
    return parsed.success && parsed.data.id === externalId ? parsed.data : null
  }
}

export function parseEmployees(payload: unknown): TcgEmployee[] {
  const envelope = payload as { data?: unknown; total?: unknown; meta?: { total?: unknown }; pagination?: { total?: unknown } } | null
  const parsed = z.array(employeeSchema).max(5000).safeParse(Array.isArray(payload) ? payload : envelope?.data)
  if (!parsed.success) throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCG Workspace returned invalid employee data. No directory data was changed.')
  const rows = parsed.data
  const totals = [envelope?.total, envelope?.meta?.total, envelope?.pagination?.total]
  if (totals.some(total => typeof total === 'number' && total > rows.length)) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCG Workspace returned only one page of employees. No directory data was changed.')
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCG Workspace returned duplicate employee IDs. No directory data was changed.')
  }
  return rows
}

export function createTcgSyncReader(baseUrl: string, request: typeof fetch = fetch): TcgSyncReader {
  return async (token, options) => {
    const signal = AbortSignal.timeout(30_000)
    const read = async (path: string, optional: boolean): Promise<TcgEmployee[] | null> => {
      let response: Response
      try {
        response = await request(new URL(path, baseUrl), {
          headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, signal, redirect: 'error'
        })
      } catch {
        if (optional) return null
        throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCG Workspace could not be reached. No directory data was changed.')
      }
      if (response.status === 401) throw ApiError.unauthorized('Your TCG Workspace sign-in has expired. Sign in again.')
      if (!response.ok) {
        if (optional) return null
        throw new ApiError('DIRECTORY_UNAVAILABLE', `TCG Workspace employee directory returned HTTP ${response.status}. No directory data was changed.`)
      }
      return parseEmployees(await response.json().catch(() => null))
    }
    const roster = await read('/api/employees', false)
    if (!roster?.length) throw ApiError.validation('TCG Workspace returned an empty employee directory. No directory data was changed.')
    const details = await read('/api/items/employees', true)
    const detailed = new Map((details ?? []).map(row => [row.id, row]))
    const requested = new Set(options?.deviceUserIds ?? [])
    const preferred = (row: TcgEmployee): boolean => requested.has(row.id) || requested.has(row.eid ?? '') ||
      requested.has(String(row.deviceUserId ?? row.device_user_id ?? '')) || requested.has(row.eid?.match(/\d+$/)?.[0] ?? '')
    // Code resemblance only orders authorized detail reads. The returned device
    // binding must still match exactly before any identity is assigned.
    const missing = roster.filter(row => !detailed.has(row.id)).sort((a, b) => Number(preferred(b)) - Number(preferred(a)))
    const detail = createTcgDetailReader(baseUrl, request)
    // The list endpoint is team scoped. Read by real roster IDs, with bounded
    // concurrency; 403/404 remain denied and never become guessed employees.
    let cursor = 0
    await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
      while (cursor < missing.length && !signal.aborted) {
        const row = missing[cursor++]!
        try { const found = await detail(token, row.id, signal); if (found) detailed.set(found.id, found) }
        catch (error) { if (error instanceof ApiError && error.code === 'UNAUTHORIZED') throw error }
      }
    }))
    return { roster, details: [...detailed.values()], detailsUnavailable: roster.some(row => !detailed.has(row.id)) }
  }
}

const text = (value: string | null | undefined): string | null => value?.trim() || null
const normalized = (value: string | null | undefined): string => (value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')

/** Merge by TCG ID, never by name. Missing fields are not deletion commands. */
export function mergeEmployees(source: TcgSyncSource, existing: WorkspaceEmployee[], catalog: DirectorySnapshot['catalog'], now: string): WorkspaceEmployee[] {
  const known = new Map(existing.map(row => [row.externalId, row]))
  const incoming = new Map(source.details.map(row => [row.id, row]))
  // The company roster is authoritative for its basic fields. Details supply
  // only the additional fields the caller can read (often their own team).
  for (const row of source.roster) incoming.set(row.id, { ...incoming.get(row.id), ...row })
  return [...incoming.values()].map(row => {
    const old = known.get(row.id)
    const field = (value: string | null | undefined, previous: string | null | undefined): string | null =>
      value === undefined ? previous ?? null : text(value)
    const name = row.name.trim().replace(/\s+/g, ' ')
    const [firstName = '', ...rest] = name.split(' ')
    const department = field(row.department, old?.externalDepartment)
    // Upstream role is an entitlement; position is the independently maintained
    // job title. A missing title must never silently become an access role.
    const position = field(row.position, old?.externalPosition)
    const externalRole = field(row.role, old?.externalRole)
    const entity = field(row.entity_id ?? row.entityId, old?.externalEntityId)
    const team = field(row.team_id ?? row.teamId, old?.externalTeamId)
    const structureChanged = !old || department !== old.externalDepartment || entity !== old.externalEntityId || team !== old.externalTeamId
    const positions = catalog.positions.filter(p => normalized(p.name) === normalized(position) || normalized(p.code) === normalized(position))
    const matchedPosition = positions.length === 1 ? positions[0] : undefined
    // Ambiguous department names across companies require HR mapping; do not guess.
    const units = catalog.units.filter(unit => ['DEPARTMENT', 'TEAM'].includes(unit.type) &&
      normalized(unit.name) === normalized(department) && (!entity || unit.legalEntityId === entity))
    const matchedUnit = catalog.units.find(unit => team && unit.id === `team:${team}`) ??
      catalog.units.find(unit => row.department_id && unit.id === `department:${row.department_id}`) ??
      (units.length === 1 ? units[0] : undefined)
    const manual = old?.assignmentSource === 'MANUAL'
    const unitId = manual ? old.organizationUnitId : matchedUnit?.id ?? (!structureChanged ? old?.organizationUnitId ?? null : null)
    const unitType = catalog.units.find(unit => unit.id === unitId)?.type ?? old?.organizationUnitType
    const positionCode = manual ? old.positionCode : matchedPosition?.code ?? (position === old?.externalPosition ? old?.positionCode ?? null : null)
    return {
      id: row.id, externalId: row.id, employeeCode: field(row.eid, old?.employeeCode),
      fullName: name, firstName, lastName: rest.join(' '),
      nickname: field(row.nickname, old?.nickname), email: field(row.email, old?.email),
      phone: field(row.phone, old?.phone),
      deviceUserId: row.deviceUserId !== undefined || row.device_user_id !== undefined
        ? text(String(row.deviceUserId ?? row.device_user_id ?? '')) : old?.deviceUserId ?? null,
      status: row.status, employmentStatus: field(row.employment_status ?? row.employmentStatus, old?.employmentStatus),
      organizationUnitId: unitId,
      organizationUnitName: catalog.units.find(unit => unit.id === unitId)?.name ?? (unitId ? old?.organizationUnitName ?? null : null),
      organizationUnitType: catalog.units.find(unit => unit.id === unitId)?.type ?? null,
      positionCode, positionName: catalog.positions.find(p => p.code === positionCode)?.name ?? null,
      assignmentResolution: manual ? old.assignmentResolution : !unitId ? 'UNRESOLVED' : positionCode ? 'RESOLVED' : 'PARTIAL',
      assignmentSource: manual ? 'MANUAL' : 'API', externalEntityId: entity,
      externalDepartment: department, externalTeamId: team, externalPosition: position, externalRole,
      managerId: old?.managerId ?? null, managerName: old?.managerName ?? null,
      isActive: normalized(row.status) === 'active', lastSyncedAt: now
    }
  })
}

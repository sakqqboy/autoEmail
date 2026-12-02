import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { randomUUID } from 'node:crypto'
import { isAdmin } from '../../auth/guard.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext } from '../../common/context.ts'
import * as repository from './workspace.repository.ts'
import { mergeEmployees, type TcgSyncReader } from './tcg-sync.ts'
import type { Database } from '../../db/pool.ts'

function requireDirectoryManager(context: RequestContext): void {
  if (context.caller.programAccess) return requireProgram(context.caller, 'employee-directory', true)
  if (isAdmin(context.caller) || (context.caller.organizationAccess ? context.caller.organizationAccess.grants.manageDirectory : context.caller.department?.portalDepartment === 'hr')) return
  throw ApiError.forbidden('Only HR or an administrator can change the shared employee directory.')
}

/** IT and HR may refresh upstream data; manual HR assignments keep their own permission. */
function requireDirectorySync(context: RequestContext): void {
  if (context.caller.programAccess) return requireProgram(context.caller, 'employee-directory', true)
  if (isAdmin(context.caller) || (context.caller.organizationAccess ? context.caller.organizationAccess.grants.syncDirectory : ['it', 'hr'].includes(context.caller.department?.portalDepartment ?? ''))) return
  throw ApiError.forbidden('Only IT, HR or an administrator can synchronize the shared employee directory.')
}

export async function syncFromTcg(context: RequestContext, token: string, read: TcgSyncReader): Promise<repository.DirectorySyncResult> {
  requireDirectorySync(context)
  const source = await read(token)
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async client => {
    // Serialize directory imports. Read the current shared data inside the
    // transaction, so no workstation snapshot can overwrite a newer sync.
    await client.query('SELECT pg_advisory_xact_lock(9060020)')
    const reader: Pick<Database, 'query'> = {
      async query(sql, params) { return (await client.query(sql, params)).rows as never }
    }
    const existing = await repository.employees(reader)
    const catalog = await repository.catalog(reader)
    const active = existing.filter(row => row.isActive)
    if (!source.roster.length || (active.length >= 20 && source.roster.length < active.length * 0.75)) {
      throw ApiError.validation(`TCG Workspace returned only ${source.roster.length} roster entries for ${active.length} known active employees. No directory data was changed.`)
    }
    const employees = mergeEmployees(source, existing, catalog, new Date().toISOString())
    const receivedIds = new Set(employees.map(row => row.externalId))
    const result = await repository.writeSnapshot(client, context.caller.user.id, { employees, catalog }, { preserveMissing: true })
    return { ...result, coverage: {
      roster: source.roster.length, detailed: source.details.length,
      retained: existing.filter(row => !receivedIds.has(row.externalId)).length,
      missingActive: active.filter(row => !receivedIds.has(row.externalId)).length,
      departments: new Set(source.roster.map(row => row.department).filter(Boolean)).size,
      positions: new Set(source.roster.map(row => row.position).filter(Boolean)).size,
      detailsUnavailable: source.detailsUnavailable
    } }
  })
}

export function employees(context: RequestContext): Promise<repository.WorkspaceEmployee[]> {
  return repository.employees(context.db)
}

export function catalog(context: RequestContext): ReturnType<typeof repository.catalog> {
  return repository.catalog(context.db)
}

export function summary(context: RequestContext): ReturnType<typeof repository.summary> {
  return repository.summary(context.db)
}

/** Check write permission before the desktop changes its local mirror. */
export async function syncReadiness(context: RequestContext): Promise<{ knownEmployees: number }> {
  requireDirectorySync(context)
  return { knownEmployees: await repository.employeeCount(context.db) }
}

export async function sync(context: RequestContext, snapshot: repository.DirectorySnapshot): Promise<repository.DirectorySyncResult> {
  requireDirectoryManager(context)
  if (!context.caller.programAccess && context.caller.organizationAccess && !isAdmin(context.caller) && !context.caller.organizationAccess.grants.manageStructure) throw ApiError.forbidden('Importing organization snapshots also requires structure management access.')
  if (snapshot.employees.length === 0) {
    throw ApiError.validation('The employee snapshot is empty, so the shared directory was not changed.')
  }
  const known = await repository.employeeCount(context.db)
  if (known >= 20 && snapshot.employees.length < known * 0.75) {
    throw ApiError.validation(
      `The submitted directory has only ${snapshot.employees.length} of ${known} known employees. ` +
      'The shared directory was not changed.'
    )
  }
  return context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    async (client) => {
      const existing = await repository.employees({ async query(sql, params) { return (await client.query(sql, params)).rows as never } })
      // An uploaded desktop directory cannot assert upstream entitlements.
      const employees = snapshot.employees.map(employee => ({ ...employee, externalRole: existing.find(row => row.externalId === employee.externalId)?.externalRole ?? null }))
      return repository.writeSnapshot(client, context.caller.user.id, { ...snapshot, employees })
    }
  )
}

const EMPTY_HOME = { favorites: [], programUsage: {}, drafts: [], tasks: [] }

export async function home(context: RequestContext): Promise<{ data: unknown; rowVersion: number; updatedAt: string | null }> {
  const stored = await repository.homeData(context.db, context.caller.user.id)
  return stored ?? { data: EMPTY_HOME, rowVersion: 0, updatedAt: null }
}

export function saveHome(context: RequestContext, data: unknown): ReturnType<typeof repository.saveHomeData> {
  return context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.saveHomeData(client, context.caller.user.id, data)
  )
}

export async function assign(
  context: RequestContext,
  externalId: string,
  input: { organizationUnitId: string | null; positionId: string | null }
): Promise<void> {
  requireDirectoryManager(context)
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(9060020)')
      if (!(await client.query('SELECT 1 FROM workspace_employee_profiles WHERE external_id=$1', [externalId])).rows.length) throw ApiError.notFound('That employee is not in the directory.')
      if (input.organizationUnitId && !(await client.query('SELECT 1 FROM workspace_organization_units WHERE id=$1 AND is_active', [input.organizationUnitId])).rows.length) throw ApiError.validation('Choose an active organization unit.')
      if (input.positionId && !(await client.query('SELECT 1 FROM workspace_positions WHERE id=$1 AND is_active', [input.positionId])).rows.length) throw ApiError.validation('Choose an active job position.')
      await repository.setAssignment(client, externalId, input.organizationUnitId, input.positionId)
    }
  )
}

export async function manager(context: RequestContext, externalId: string, managerExternalId: string | null): Promise<void> {
  requireDirectoryManager(context)
  if (managerExternalId === externalId) throw ApiError.validation('An employee cannot be their own manager.')
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(9060020)')
      const rows = (await client.query<{ id: string; managerId: string | null }>('SELECT external_id AS id,manager_external_id AS "managerId" FROM workspace_employee_profiles')).rows
      if (!rows.some(row => row.id === externalId) || managerExternalId && !rows.some(row => row.id === managerExternalId)) throw ApiError.notFound('The employee or manager no longer exists.')
      const seen = new Set<string>([externalId])
      let parent = managerExternalId
      while (parent) {
        if (seen.has(parent)) throw ApiError.validation('This reporting line would create a cycle.')
        seen.add(parent)
        parent = rows.find(row => row.id === parent)?.managerId ?? null
      }
      await repository.setManager(client, externalId, managerExternalId)
    }
  )
}

export function crossCompany(context: RequestContext, employeeId?: string): Promise<repository.CrossCompanyRow[]> {
  return repository.crossCompany(context.db, employeeId)
}

export async function addCrossCompany(
  context: RequestContext,
  input: {
    employeeId: string
    targetLegalEntityId: string
    serviceType: string
    allocationPercent: number | null
  }
): Promise<{ id: string }> {
  requireDirectoryManager(context)
  const people = await repository.employees(context.db)
  const employee = people.find((person) => person.externalId === input.employeeId)
  if (!employee) throw ApiError.notFound('That employee is not in the shared directory.')
  const units = (await repository.catalog(context.db)).units
  const current = units.find((unit) => unit.id === employee.organizationUnitId)
  const sourceEntity = current?.legalEntityId
    ? units.find((unit) => unit.id === current.legalEntityId) ?? current
    : current
  if (!sourceEntity) throw ApiError.validation('Assign the employee to a company before adding cross-company work.')
  const target = units.find((unit) => unit.id === input.targetLegalEntityId)
  if (!target) throw ApiError.validation('The target company does not exist in the shared directory.')
  const id = randomUUID()
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.addCrossCompany(client, context.caller.user.id, {
      id,
      employeeId: input.employeeId,
      sourceLegalEntityId: sourceEntity.id,
      sourceLegalEntityName: sourceEntity.name,
      targetLegalEntityId: target.id,
      targetLegalEntityName: target.name,
      serviceType: input.serviceType,
      allocationPercent: input.allocationPercent
    })
  )
  return { id }
}

export async function removeCrossCompany(context: RequestContext, id: string): Promise<void> {
  requireDirectoryManager(context)
  const removed = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.removeCrossCompany(client, id)
  )
  if (!removed) throw ApiError.notFound('That cross-company assignment no longer exists.')
}


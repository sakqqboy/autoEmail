/**
 * People, the roles they hold, and the settings that change how the system
 * behaves.
 *
 * The rules that matter here are about not locking anybody out:
 *
 *  - **The last administrator cannot be removed.** The system would then have
 *    no way to grant the role back; the bootstrap grant only fires for an
 *    employee code named in the server's own configuration.
 *  - **A role is checked against what it is held over.** DEPT_HEAD is for a
 *    department, STOCK_KEEPER for a store, SYS_ADMIN and AUDITOR for
 *    everything. The database says the same in a CHECK constraint; this says
 *    it in a sentence first.
 *  - **A department set by hand survives every directory refresh.** That is
 *    the whole point of `manual_department_id`, and it is the rule TCF
 *    Connect's own employee directory already follows.
 */
import { ApiError } from '../../common/errors.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import { requireAdmin, requireAdminOrAuditor } from '../../auth/guard.ts'
import type { Client } from '../../db/pool.ts'
import { findDepartment, findWarehouse } from '../master/organization.repository.ts'
import * as repository from './people.repository.ts'
import type { UserFilter, UserRow } from './people.repository.ts'

function write<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, work)
}

// ── people ────────────────────────────────────────────────────────────────

export async function listUsers(context: Context, filter: UserFilter): Promise<{ rows: UserRow[]; total: number }> {
  requireAdminOrAuditor(context.caller, 'see everyone in the directory')
  return repository.listUsers(context.db, filter)
}

export async function getUser(context: Context, id: number): Promise<UserRow> {
  // Anybody may read their own record; everyone else's is for the
  // administrator and the auditor.
  if (id !== context.caller.user.id) requireAdminOrAuditor(context.caller, "see somebody else's record")
  const user = await repository.findUser(context.db, id)
  if (!user) throw ApiError.notFound('There is nobody with that id.')
  return user
}

export async function setUserDepartment(context: Context, id: number, departmentId: number | null): Promise<UserRow> {
  requireAdmin(context.caller, "set somebody's department")
  const user = await repository.findUser(context.db, id)
  if (!user) throw ApiError.notFound('There is nobody with that id.')
  if (departmentId !== null && !(await findDepartment(context.db, departmentId))) {
    throw ApiError.validation('There is no department with that id.', [{ field: 'manualDepartmentId', message: 'Choose one that exists.' }])
  }
  await write(context, (client) => repository.setManualDepartment(client, id, departmentId))
  return getUser(context, id)
}

/** The people TCG Workspace lists with a department name nobody has mapped yet. */
export async function unresolvedDepartments(context: Context): Promise<{ name: string | null; people: number }[]> {
  return repository.unresolvedDepartments(context.db)
}

// ── roles ─────────────────────────────────────────────────────────────────

export async function listRoleAssignments(
  context: Context,
  filter: { userId?: number; role?: string; departmentId?: number; warehouseId?: number }
): Promise<unknown[]> {
  const { caller } = context
  const headsOne = filter.departmentId !== undefined && caller.can.headOfDepartmentIds.includes(filter.departmentId)
  if (!caller.can.administer && !caller.can.audit && !headsOne) {
    throw ApiError.forbidden('Only an administrator or an auditor can see who holds which role. A department head can see their own department.')
  }
  return repository.listRoleAssignments(context.db, filter)
}

export async function createRoleAssignment(
  context: Context,
  input: { userId: number; role: 'SYS_ADMIN' | 'DEPT_HEAD' | 'STOCK_KEEPER' | 'AUDITOR'; departmentId?: number; warehouseId?: number }
): Promise<unknown> {
  requireAdmin(context.caller, 'give somebody a role')
  const user = await repository.findUser(context.db, input.userId)
  if (!user) throw ApiError.validation('There is nobody with that id.', [{ field: 'userId', message: 'Choose somebody from the directory.' }])

  if (input.role === 'DEPT_HEAD') {
    if (input.departmentId === undefined || input.warehouseId !== undefined) {
      throw ApiError.validation('A department head holds the role for one department.', [
        { field: 'departmentId', message: 'Name the department, and no store.' }
      ])
    }
    if (!(await findDepartment(context.db, input.departmentId))) {
      throw ApiError.validation('There is no department with that id.', [{ field: 'departmentId', message: 'Choose one that exists.' }])
    }
  } else if (input.role === 'STOCK_KEEPER') {
    if (input.warehouseId === undefined || input.departmentId !== undefined) {
      throw ApiError.validation('A store keeper holds the role for one store.', [
        { field: 'warehouseId', message: 'Name the store, and no department.' }
      ])
    }
    if (!(await findWarehouse(context.db, input.warehouseId))) {
      throw ApiError.validation('There is no store with that id.', [{ field: 'warehouseId', message: 'Choose one that exists.' }])
    }
  } else if (input.departmentId !== undefined || input.warehouseId !== undefined) {
    throw ApiError.validation(`${input.role === 'SYS_ADMIN' ? 'An administrator' : 'An auditor'} holds the role over the whole system.`, [
      { field: 'role', message: 'Send neither a department nor a store.' }
    ])
  }

  const id = await write(context, (client) =>
    repository.insertRoleAssignment(client, { ...input, assignedBy: context.caller.user.id })
  )
  const created = await repository.findRoleAssignment(context.db, id)
  if (!created) throw ApiError.internal('the role just granted could not be read back')
  return created
}

export async function deleteRoleAssignment(context: Context, id: number): Promise<void> {
  requireAdmin(context.caller, 'take a role away')
  const assignment = await repository.roleRow(context.db, id)
  if (!assignment) throw ApiError.notFound('There is no role assignment with that id.')

  if (assignment.role === 'SYS_ADMIN' && (await repository.administratorCount(context.db)) <= 1) {
    throw ApiError.conflict(
      'This is the last administrator. Give somebody else the role first — otherwise nobody could grant it again.'
    )
  }
  await write(context, (client) => repository.deleteRoleAssignment(client, id))
}

// ── settings ──────────────────────────────────────────────────────────────

export interface Settings {
  requisition: { internalRequiresApproval: boolean; requesterDepartmentApproval: boolean }
  count: { defaultMode: 'FREEZE' | 'SNAPSHOT'; blindByDefault: boolean }
  pagination: { defaultPageSize: number; maxPageSize: number }
}

/** The keys in `app_settings`, and where each one sits in the answer. */
const SETTING_KEYS = {
  'requisition.internal_requires_approval': ['requisition', 'internalRequiresApproval'],
  'requisition.requester_department_approval': ['requisition', 'requesterDepartmentApproval'],
  'count.default_mode': ['count', 'defaultMode'],
  'count.blind_by_default': ['count', 'blindByDefault'],
  'pagination.default_page_size': ['pagination', 'defaultPageSize'],
  'pagination.max_page_size': ['pagination', 'maxPageSize']
} as const

export async function getSettings(context: Context): Promise<Settings> {
  const stored = await repository.readSettings(context.db)
  const settings: Settings = {
    requisition: { internalRequiresApproval: true, requesterDepartmentApproval: false },
    count: { defaultMode: 'FREEZE', blindByDefault: true },
    pagination: { defaultPageSize: 20, maxPageSize: 200 }
  }
  for (const [key, path] of Object.entries(SETTING_KEYS)) {
    const value = stored[key]
    if (value === undefined) continue
    const group = settings[path[0] as keyof Settings] as Record<string, unknown>
    group[path[1]] = value
  }
  return settings
}

/** Any subset of the settings: one group, one field of one group, or all of them. */
export type SettingsPatch = {
  [Group in keyof Settings]?: Partial<Settings[Group]>
}

export async function updateSettings(context: Context, patch: SettingsPatch): Promise<Settings> {
  requireAdmin(context.caller, 'change the system settings')
  await write(context, async (client) => {
    for (const [key, path] of Object.entries(SETTING_KEYS)) {
      const group = patch[path[0] as keyof Settings] as Record<string, unknown> | undefined
      if (!group || !(path[1] in group)) continue
      await repository.writeSetting(client, key, group[path[1]])
    }
  })
  return getSettings(context)
}

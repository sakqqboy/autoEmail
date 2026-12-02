/**
 * Role assignments → what the client may offer, and what the server allows.
 *
 * `can` is sent to TCF Connect so it can hide a button nobody may press. It is
 * a courtesy, never a control: every request is checked here again, because a
 * client is a thing the operator's machine runs and this is the only copy we
 * hold. The contract says the same in `Me.can`'s description.
 *
 * STAFF is never stored (migration 001: its scope is IMPLICIT). Everybody with
 * a department is STAFF, which is exactly what "may raise a request" means.
 */
import type { RoleAssignmentRow } from './identity.repository.ts'

export type RoleCode = 'SYS_ADMIN' | 'DEPT_HEAD' | 'STOCK_KEEPER' | 'STAFF' | 'AUDITOR'

export interface Capabilities {
  /** May raise a requisition — true for anyone the directory places in a department. */
  request: boolean
  administer: boolean
  audit: boolean
  /** Departments this person heads, so approvals can be offered for them. */
  headOfDepartmentIds: number[]
  /** Warehouses this person keeps, so issuing and counting can be offered. */
  keeperOfWarehouseIds: number[]
}

export function capabilitiesOf(roles: RoleAssignmentRow[], departmentId: number | null): Capabilities {
  const held = new Set(roles.map((role) => role.role))
  return {
    request: departmentId !== null,
    administer: held.has('SYS_ADMIN'),
    audit: held.has('SYS_ADMIN') || held.has('AUDITOR'),
    headOfDepartmentIds: ids(roles, 'DEPT_HEAD', (role) => role.departmentId),
    keeperOfWarehouseIds: ids(roles, 'STOCK_KEEPER', (role) => role.warehouseId)
  }
}

/**
 * The roles the person holds, including the implicit STAFF. Used by the screens
 * that show "you are signed in as…" and, from Phase 6, by every permission
 * check that asks "does this person hold X anywhere".
 */
export function roleCodesOf(roles: RoleAssignmentRow[], departmentId: number | null): RoleCode[] {
  const held = new Set(roles.map((role) => role.role as RoleCode))
  if (departmentId !== null) held.add('STAFF')
  return [...held].sort()
}

function ids(roles: RoleAssignmentRow[], code: RoleCode, pick: (role: RoleAssignmentRow) => number | null): number[] {
  const found = roles.filter((role) => role.role === code).map(pick).filter((id): id is number => id !== null)
  return [...new Set(found)].sort((a, b) => a - b)
}

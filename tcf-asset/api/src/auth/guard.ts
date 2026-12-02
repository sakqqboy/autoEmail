import { programAllowed, requireProgram } from '../modules/app-control/program-access.ts'
/**
 * "May this person do this?", in one place.
 *
 * The roles are in `permissions.ts`; this is where a route says what it needs
 * and gets a `FORBIDDEN` with a sentence if the caller has not got it. Two
 * rules hold everywhere:
 *
 *  - **Master data is SYS_ADMIN.** Items, units, categories, warehouses,
 *    departments and roles are the shape of the whole system; spec §5.2 keeps
 *    them with the administrator, and the contract says so on every write.
 *  - **Reading the catalogue is everyone.** People cannot ask for what they
 *    cannot see, and hiding the list from them only produces telephone calls.
 *
 * `can` in `/auth/me` mirrors these so the client can hide what it must not
 * offer. It is a courtesy: this file is what actually decides.
 */
import { ApiError } from '../common/errors.ts'
import type { Caller } from './identity.service.ts'
import { mayAnnounce } from './rank.ts'

export function isAdmin(caller: Caller): boolean {
  return caller.roles.some((role) => role.role === 'SYS_ADMIN')
}

export function isAuditor(caller: Caller): boolean {
  return caller.roles.some((role) => role.role === 'AUDITOR')
}

export function headsDepartment(caller: Caller, departmentId: number): boolean {
  return caller.can.headOfDepartmentIds.includes(departmentId)
}

export function keepsWarehouse(caller: Caller, warehouseId: number): boolean {
  return caller.can.keeperOfWarehouseIds.includes(warehouseId)
}

export function requireAdmin(caller: Caller, what: string): void {
  if (!isAdmin(caller)) {
    throw ApiError.forbidden(`Only an administrator can ${what}. Ask one to do it, or to give you the role.`)
  }
}

/** Reading the administration screens: the administrator and the auditor. */
export function requireAdminOrAuditor(caller: Caller, what: string): void {
  if (!isAdmin(caller) && !isAuditor(caller)) {
    throw ApiError.forbidden(`Only an administrator or an auditor can ${what}.`)
  }
}

/**
 * Posting an announcement: Assistant Senior and above, and only from a
 * department the directory actually places them in.
 *
 * This is the one check in the file that reads a *rank* rather than a role —
 * see `rank.ts` for why the two are kept apart. The client hides the compose
 * box from everyone else, and that is a courtesy: this is what decides.
 */
/**
 * Opening a mailbox for a new employee: HR, or an administrator.
 * IT manages provider credentials, while HR operates the mailbox workflow.
 * SYS_ADMIN remains the break-glass path when directory data is wrong.
 */
export function requireProvisioner(caller: Caller, what = 'create mailboxes'): void {
  if (caller.programAccess) return requireProgram(caller, 'new-employee-email')
  if (isAdmin(caller)) return
  if (caller.organizationAccess) {
    if (caller.organizationAccess.grants.provisionMail) return
    throw ApiError.forbidden(`Your access profile does not allow you to ${what}.`)
  }
  if (caller.department?.portalDepartment !== 'hr') {
    throw ApiError.forbidden(`Only HR can ${what}. Open Email for New Employee from the HR department.`)
  }
}

export function isProvisioner(caller: Caller): boolean {
  if (caller.programAccess) return programAllowed(caller, 'new-employee-email')
  return isAdmin(caller) || (caller.organizationAccess ? caller.organizationAccess.grants.provisionMail === true : caller.department?.portalDepartment === 'hr')
}

/**
 * Starting the mailbox workflow: HR, or the break-glass administrator.
 */
export function requireRequester(caller: Caller): void {
  requireProvisioner(caller, 'start the new-employee mailbox workflow')
}

export function requireAnnouncer(caller: Caller): void {
  if (caller.programAccess) return requireProgram(caller, `announcement-${caller.department?.portalDepartment}`, true)
  if (caller.department === null) {
    throw ApiError.forbidden(
      'An announcement is posted by a department, and the directory does not place you in one. Ask IT to check your department in TCG Workspace.'
    )
  }
  if (isAdmin(caller)) return
  if (caller.organizationAccess) {
    if (caller.organizationAccess.grants.postAnnouncements) return
    throw ApiError.forbidden('Your access profile does not allow department announcements.')
  }
  if (!mayAnnounce(caller.user.tcgRole)) {
    throw ApiError.forbidden(
      'Only Assistant Senior and above can post an announcement. Ask someone at that level in your department to post it.'
    )
  }
}

export function isAnnouncer(caller: Caller): boolean {
  try { requireAnnouncer(caller); return true }
  catch { return false }
}

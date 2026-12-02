/**
 * Turns a bearer token into the person the rest of the API works for.
 *
 * The order matters and is the order of ARCHITECTURE.md §5.2:
 *
 *   1. TCG Workspace confirms the token (cached for at most ten minutes)
 *   2. the person is written into `users`, and their department resolved from
 *      the text TCG sends through `department_aliases`
 *   3. a bootstrap employee code is granted SYS_ADMIN, once, on first sign-in
 *   4. their role assignments are read, and `can` computed from them
 *
 * Step 2 also refreshes the rest of the directory, but no more often than the
 * verifier calls TCG — that is why it happens here and not on a timer. It is
 * how the "choose a person" screens get names without TCG giving us a service
 * account of our own.
 *
 * A person TCG confirms but whose row is inactive gets FORBIDDEN, not
 * UNAUTHORIZED: their sign-in is genuine, and telling them to sign in again
 * would send them round a loop that cannot end.
 */
import type { Config } from '../config.ts'
import { ApiError } from '../common/errors.ts'
import type { Logger } from '../common/log.ts'
import type { AuditContext, Database } from '../db/pool.ts'
import type { DepartmentRow, RoleAssignmentRow, UserRow } from './identity.repository.ts'
import {
  findUserByTcgId,
  grantBootstrapAdmin,
  knownDirectoryPopulation,
  loadDepartment,
  loadRoles,
  resolveDepartments,
  syncDirectory,
  touchLastLogin,
  upsertUser
} from './identity.repository.ts'
import { capabilitiesOf, roleCodesOf, type Capabilities, type RoleCode } from './permissions.ts'
import type { TcgDirectory, VerifiedToken } from './tcg-directory.ts'
import { loadOrganizationAccess, type OrganizationAccess } from '../modules/workspace/organization-access.ts'

export interface Caller {
  programAccess?: Record<string, import('../modules/app-control/program-access.ts').AccessLevel>
  user: UserRow
  department: DepartmentRow | null
  roles: RoleAssignmentRow[]
  roleCodes: RoleCode[]
  can: Capabilities
  organizationAccess?: OrganizationAccess
}

export interface DirectoryRefresh {
  received: number
  inserted: number
  updated: number
  deactivated: number
}

export interface IdentityService {
  fromToken(token: string, audit: Omit<AuditContext, 'userId'>): Promise<Caller>
  /**
   * Asks TCG Workspace now rather than waiting for the cache to lapse, and
   * writes what comes back. `POST /directory/refresh` — an administrator who
   * has just mapped a new department name should not have to wait ten minutes
   * to see whom it moved.
   */
  refresh(token: string, audit: Omit<AuditContext, 'userId'>): Promise<DirectoryRefresh>
}

export function createIdentityService(options: {
  db: Database
  directory: TcgDirectory
  config: Pick<Config, 'bootstrapAdminEids'>
  logger: Logger
  readOnly?: boolean
}): IdentityService {
  const { db, directory, config, logger } = options

  return {
    async refresh(token, audit) {
      directory.forget()
      const verified = await directory.verify(token)
      const counts = await db.transaction({ ...audit, userId: null }, async (client) => {
        const known = await knownDirectoryPopulation(client)
        if (directoryLooksIncomplete(verified.directory.length, known)) {
          throw ApiError.validation(
            `TCG Workspace returned only ${verified.directory.length} of ${known} known active employees. ` +
            'The directory was not refreshed.'
          )
        }
        const departmentOf = await resolveDepartments(client, verified.directory.map((person) => person.department ?? ''))
        return syncDirectory(client, verified.directory, departmentOf, false)
      })
      logger.info('directory-refreshed', counts)
      return {
        received: counts.seen,
        inserted: counts.inserted,
        updated: counts.updated,
        deactivated: counts.retired
      }
    },

    async fromToken(token, audit) {
      const verified = await directory.verify(token)
      const user = options.readOnly ? await findUserByTcgId(db, verified.person.tcgUserId) : await record(verified, audit)
      if (!user || (options.readOnly && (!verified.person.isActive || user.employeeCode !== verified.person.employeeCode))) {
        throw ApiError.forbidden('Your Production account must already be active and match the company directory. Ask IT to review it.')
      }

      if (!user.isActive) {
        throw ApiError.forbidden('Your account is not active in TCF Workspace. Ask HR to check it.')
      }

      const roles = await loadRoles(db, user.id)
      const department = user.departmentId === null ? null : (await loadDepartment(db, user.departmentId)) ?? null
      return {
        user,
        department,
        roles,
        roleCodes: roleCodesOf(roles, user.departmentId),
        can: capabilitiesOf(roles, user.departmentId),
        organizationAccess: await loadOrganizationAccess(db, user, department)
      }
    }
  }

  /**
   * One transaction: the caller, the bootstrap grant, and — only when TCG was
   * actually asked — the rest of the directory. A cached verification skips the
   * refresh, so a busy session does not rewrite several hundred rows per call.
   */
  async function record(verified: VerifiedToken, audit: Omit<AuditContext, 'userId'>): Promise<UserRow> {
    // The author is null on purpose: nobody assigned the bootstrap role, and a
    // directory refresh is the system's own work, not a person's.
    return db.transaction({ ...audit, userId: null }, async (client) => {
      const labels = verified.cached
        ? [verified.person.department ?? '']
        : verified.directory.map((person) => person.department ?? '')
      const departmentOf = await resolveDepartments(client, labels)

      if (!verified.cached && verified.directory.length > 0) {
        const known = await knownDirectoryPopulation(client)
        if (directoryLooksIncomplete(verified.directory.length, known)) {
          logger.warn('directory-response-incomplete', { received: verified.directory.length, known })
        } else {
          // The lightweight roster omits inactive employees. Absence alone
          // cannot establish a resignation or remove a previously known user.
          // A conflicting bystander's roster entry must not stop an already
          // verified collector. Roll back the optional roster refresh only;
          // the caller's own identity and permissions still have to succeed.
          await client.query('SAVEPOINT sign_in_directory_refresh')
          try {
            const { seen, retired } = await syncDirectory(client, verified.directory, departmentOf, false)
            logger.debug('directory-synced', { seen, retired })
          } catch (error) {
            const conflict = error as { code?: string; constraint?: string }
            if (conflict.code !== '23505' || conflict.constraint !== 'users_employee_code_key') throw error
            await client.query('ROLLBACK TO SAVEPOINT sign_in_directory_refresh')
            logger.warn('directory-refresh-code-conflict', { received: verified.directory.length })
          }
          await client.query('RELEASE SAVEPOINT sign_in_directory_refresh')
        }
      }

      const user = await upsertUser(
        client,
        verified.person,
        verified.person.department ? departmentOf.get(verified.person.department) ?? null : null
      )
      if (user.employeeCode && config.bootstrapAdminEids.includes(user.employeeCode.toUpperCase())) {
        if (await grantBootstrapAdmin(client, user.id)) {
          logger.warn('bootstrap-admin-granted', { user: user.id, employeeCode: user.employeeCode })
        }
      }
      await touchLastLogin(client, user.id)
      return user
    })
  }
}

function directoryLooksIncomplete(received: number, known: number): boolean {
  return known >= 20 && received < known * 0.75
}

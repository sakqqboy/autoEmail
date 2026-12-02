import type { Database } from '../../db/pool.ts'
import type { UserRow, DepartmentRow } from '../../auth/identity.repository.ts'
import type {
  WorkspaceEmployee,
  WorkspaceUnit
} from './workspace.repository.ts'

export type AttendanceScope =
  | 'SELF'
  | 'REPORTS'
  | 'UNIT'
  | 'SUBTREE'
  | 'TEAM'
  | 'ALL'
export interface OrganizationAccess {
  grants: Record<string, boolean>
  scopes: Array<{ scope: AttendanceScope; lowerRankOnly: boolean }>
  sourceRanks: Record<string, number>
}

/** Bind access to people, source roles, job positions or arbitrary unit subtrees.
 * Position labels and ordering never imply privileges. Rules are database data. */
export async function loadOrganizationAccess(
  db: Database,
  user: UserRow,
  department: DepartmentRow | null
): Promise<OrganizationAccess> {
  const [person, units, bindings, ranks, aliases] = await Promise.all([
    db.one<{
      externalId: string
      unitId: string | null
      positionId: string | null
    }>(
      'SELECT external_id AS "externalId",organization_unit_id AS "unitId",position_id AS "positionId" FROM workspace_employee_profiles WHERE user_id=$1',
      [user.id]
    ),
    db.query<{ id: string; parentId: string | null }>(
      'SELECT id,parent_id AS "parentId" FROM workspace_organization_units WHERE is_active'
    ),
    db.query<{
      targetType: string
      targetId: string
      scope: AttendanceScope
      lowerRankOnly: boolean
      grants: Record<string, boolean>
    }>(
      `SELECT b.target_type AS "targetType",b.target_id AS "targetId",p.attendance_scope AS scope,p.lower_rank_only AS "lowerRankOnly",p.grants FROM workspace_access_bindings b JOIN workspace_access_profiles p ON p.id=b.profile_id WHERE b.is_active AND p.is_active`
    ),
    db.query<{ code: string; rank: number }>(
      'SELECT code,rank_order AS rank FROM workspace_external_roles'
    ),
    db.query<{ alias: string; code: string }>('SELECT alias,code FROM workspace_external_role_aliases')
  ])
  const ancestors = new Set<string>()
  let parent = person?.unitId
  while (parent && !ancestors.has(parent)) {
    ancestors.add(parent)
    parent = units.find((unit) => unit.id === parent)?.parentId
  }
  const applicable = bindings.filter(
    (binding) =>
      binding.targetType === 'EVERYONE' ||
      (binding.targetType === 'FUNCTION' &&
        binding.targetId === department?.portalDepartment) ||
      (binding.targetType === 'EMPLOYEE' &&
        binding.targetId === person?.externalId) ||
      (binding.targetType === 'SOURCE_ROLE' &&
        binding.targetId === (aliases.find(alias => alias.alias === user.tcgRole)?.code ?? user.tcgRole)) ||
      (binding.targetType === 'POSITION' &&
        binding.targetId === person?.positionId) ||
      (binding.targetType === 'UNIT' && binding.targetId === person?.unitId) ||
      (binding.targetType === 'SUBTREE' && ancestors.has(binding.targetId))
  )
  const grants: Record<string, boolean> = {}
  for (const profile of applicable)
    for (const [name, allow] of Object.entries(profile.grants))
      if (allow === true) grants[name] = true
  const sourceRanks = Object.fromEntries(ranks.map(rank => [rank.code, rank.rank]))
  for (const alias of aliases) if (sourceRanks[alias.code] !== undefined) sourceRanks[alias.alias] = sourceRanks[alias.code]!
  return {
    grants,
    scopes: applicable.length
      ? applicable.map((profile) => ({
          scope: profile.scope,
          lowerRankOnly: profile.lowerRankOnly
        }))
      : [{ scope: 'SELF', lowerRankOnly: false }],
    sourceRanks
  }
}

export function organizationAttendanceScope(
  access: OrganizationAccess,
  people: WorkspaceEmployee[],
  own: WorkspaceEmployee | undefined,
  units: WorkspaceUnit[]
): WorkspaceEmployee[] {
  if (access.scopes.some((rule) => rule.scope === 'ALL')) return people
  if (!own) return []
  const descendants = new Set<string>()
  if (own.organizationUnitId) descendants.add(own.organizationUnitId)
  let changed = true
  while (changed) {
    changed = false
    for (const unit of units)
      if (
        unit.parentId &&
        descendants.has(unit.parentId) &&
        !descendants.has(unit.id)
      ) {
        descendants.add(unit.id)
        changed = true
      }
  }
  const reports = new Set<string>([own.externalId])
  changed = true
  while (changed) {
    changed = false
    for (const person of people)
      if (
        person.managerId &&
        reports.has(person.managerId) &&
        !reports.has(person.externalId)
      ) {
        reports.add(person.externalId)
        changed = true
      }
  }
  return people.filter(
    (person) =>
      person.externalId === own.externalId ||
      access.scopes.some((rule) => {
        if (rule.scope === 'REPORTS') return reports.has(person.externalId)
        if (rule.scope === 'UNIT')
          return Boolean(
            own.organizationUnitId &&
              person.organizationUnitId === own.organizationUnitId
          )
        if (rule.scope === 'SUBTREE')
          return Boolean(
            person.organizationUnitId &&
              descendants.has(person.organizationUnitId)
          )
        if (rule.scope !== 'TEAM') return false
        const sameTeam =
          own.organizationUnitId &&
          units.some(
            (unit) =>
              unit.id === own.organizationUnitId &&
              (unit.kind === 'TEAM' || unit.type === 'TEAM')
          )
            ? person.organizationUnitId === own.organizationUnitId
            : Boolean(
                own.externalTeamId &&
                  own.externalEntityId === person.externalEntityId &&
                  own.externalTeamId === person.externalTeamId
              )
        if (!sameTeam) return false
        if (!rule.lowerRankOnly) return true
        const rank = access.sourceRanks[person.externalRole ?? '']
        const ownRank = access.sourceRanks[own.externalRole ?? '']
        return rank !== undefined && ownRank !== undefined && rank < ownRank
      })
  )
}

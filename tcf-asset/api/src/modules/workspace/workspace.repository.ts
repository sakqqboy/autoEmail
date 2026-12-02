import type { Client, Database } from '../../db/pool.ts'
import { readMigrations } from '../../db/migrate.ts'

const DIRECTORY_SCHEMA_VERSION = readMigrations().at(-1)?.version ?? 0

export interface WorkspaceEmployee {
  id: string
  externalId: string
  employeeCode: string | null
  fullName: string
  firstName: string
  lastName: string
  nickname: string | null
  email: string | null
  phone?: string | null
  deviceUserId?: string | null
  status: string
  employmentStatus: string | null
  organizationUnitId: string | null
  organizationUnitName: string | null
  organizationUnitType: string | null
  positionCode: string | null
  positionName: string | null
  assignmentResolution: 'RESOLVED' | 'PARTIAL' | 'UNRESOLVED' | null
  assignmentSource: 'API' | 'MANUAL' | null
  externalEntityId: string | null
  externalDepartment: string | null
  externalTeamId: string | null
  externalPosition: string | null
  externalRole?: string | null
  managerId: string | null
  managerName: string | null
  isActive: boolean
  lastSyncedAt: string
}

export interface WorkspaceUnit {
  id: string
  code: string
  name: string
  type: string
  parentId: string | null
  legalEntityId: string | null
  depth: number
  employeeCount: number
  kind?: 'ROOT' | 'ENTITY' | 'UNIT' | 'TEAM'
}

export interface WorkspacePosition {
  id: string
  code: string
  name: string
  rankOrder: number
  isManagement: boolean
}

export interface DirectorySnapshot {
  employees: WorkspaceEmployee[]
  catalog: { units: WorkspaceUnit[]; positions: WorkspacePosition[] }
}

export interface DirectorySyncResult {
  runId: string
  startedAt: string
  completedAt: string
  received: number
  inserted: number
  updated: number
  unchanged: number
  deactivated: number
  failed: number
  resolvedAssignments: number
  partialAssignments: number
  unresolvedAssignments: number
  coverage?: {
    roster: number; detailed: number; retained: number; missingActive: number
    departments: number; positions: number; detailsUnavailable: boolean
  }
}

const ISO = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`

export async function employeeCount(db: Database): Promise<number> {
  const row = await db.one<{ count: number }>('SELECT count(*)::int AS count FROM workspace_employee_profiles')
  return row?.count ?? 0
}

export async function writeSnapshot(
  client: Client,
  userId: number,
  snapshot: DirectorySnapshot,
  options: { preserveMissing?: boolean; writeCatalog?: boolean } = {}
): Promise<DirectorySyncResult> {
  const startedAt = new Date().toISOString()
  const existing = await client.query<{ externalId: string }>(
    'SELECT external_id AS "externalId" FROM workspace_employee_profiles'
  )
  const before = new Set(existing.rows.map((row) => row.externalId))

  // Parent units must exist before their children because the hierarchy has a
  // real foreign key.  The desktop already supplies depth; sorting here makes
  // the contract explicit and also accepts a caller whose list was shuffled.
  for (const unit of (options.writeCatalog === false ? [] : [...snapshot.catalog.units]).sort((a, b) => a.depth - b.depth)) {
    await client.query(
      `INSERT INTO workspace_organization_units
         (id, code, name, unit_type, parent_id, legal_entity_id, depth, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true, now())
       ON CONFLICT (id) DO UPDATE SET code = excluded.code, name = excluded.name,
         unit_type = excluded.unit_type, parent_id = excluded.parent_id,
         legal_entity_id = excluded.legal_entity_id, depth = excluded.depth,
         is_active = true, updated_at = now() WHERE NOT workspace_organization_units.managed_locally`,
      [unit.id, unit.code, unit.name, unit.type, unit.parentId, unit.legalEntityId, unit.depth]
    )
  }
  if (snapshot.catalog.units.length > 0 && options.writeCatalog !== false) {
    await client.query(
      'UPDATE workspace_organization_units SET is_active = false, updated_at = now() WHERE NOT managed_locally AND NOT (id = ANY ($1::text[]))',
      [snapshot.catalog.units.map((unit) => unit.id)]
    )
  }

  for (const position of options.writeCatalog === false ? [] : snapshot.catalog.positions) {
    await client.query(
      `INSERT INTO workspace_positions (id, code, name, rank_order, is_management, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5, true, now())
       ON CONFLICT (id) DO UPDATE SET code = excluded.code, name = excluded.name,
         rank_order = excluded.rank_order, is_management = excluded.is_management,
         is_active = true, updated_at = now() WHERE NOT workspace_positions.managed_locally`,
      [position.id, position.code, position.name, position.rankOrder, position.isManagement]
    )
  }

  let inserted = 0
  let updated = 0
  for (const employee of snapshot.employees) {
    const user = await client.query<{ id: number; inserted: boolean }>(
      `INSERT INTO users (tcg_user_id, employee_code, display_name, tcg_department, tcg_role, is_active,
                          last_seen_in_directory_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (tcg_user_id) DO UPDATE SET
         employee_code = excluded.employee_code, display_name = excluded.display_name,
         tcg_department = excluded.tcg_department, tcg_role = coalesce(excluded.tcg_role, users.tcg_role),
         is_active = excluded.is_active, last_seen_in_directory_at = now()
       RETURNING id::int AS id, (xmax = 0) AS inserted`,
      [employee.externalId, employee.employeeCode, employee.fullName, employee.externalDepartment,
       employee.externalRole ?? null, employee.isActive]
    )
    const row = user.rows[0]!
    await client.query(
      `INSERT INTO workspace_employee_profiles
         (user_id, external_id, first_name, last_name, nickname, email, status, employment_status,
          organization_unit_id, position_id, assignment_resolution, assignment_source,
          external_entity_id, external_department, external_team_id, external_position,
          manager_external_id, last_synced_at, source_payload, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
               $18::timestamptz, $19::jsonb, now())
       ON CONFLICT (user_id) DO UPDATE SET
         external_id = excluded.external_id, first_name = excluded.first_name,
         last_name = excluded.last_name, nickname = excluded.nickname, email = excluded.email,
         status = excluded.status, employment_status = excluded.employment_status,
         organization_unit_id = CASE
           WHEN workspace_employee_profiles.assignment_source = 'MANUAL'
             THEN workspace_employee_profiles.organization_unit_id
           ELSE excluded.organization_unit_id END,
         position_id = CASE
           WHEN workspace_employee_profiles.assignment_source = 'MANUAL'
             THEN workspace_employee_profiles.position_id
           ELSE excluded.position_id END,
         assignment_resolution = CASE
           WHEN workspace_employee_profiles.assignment_source = 'MANUAL'
             THEN workspace_employee_profiles.assignment_resolution
           ELSE excluded.assignment_resolution END,
         assignment_source = CASE
           WHEN workspace_employee_profiles.assignment_source = 'MANUAL'
             THEN workspace_employee_profiles.assignment_source
           ELSE excluded.assignment_source END,
         external_entity_id = excluded.external_entity_id,
         external_department = excluded.external_department,
         external_team_id = excluded.external_team_id,
         external_position = excluded.external_position,
         manager_external_id = coalesce(workspace_employee_profiles.manager_external_id, excluded.manager_external_id),
         last_synced_at = excluded.last_synced_at, source_payload = excluded.source_payload,
         updated_at = now()`,
      [row.id, employee.externalId, employee.firstName, employee.lastName, employee.nickname,
       employee.email, employee.status, employee.employmentStatus, employee.organizationUnitId,
       snapshot.catalog.positions.find((position) => position.code === employee.positionCode)?.id ?? null,
       employee.assignmentResolution, employee.assignmentSource, employee.externalEntityId,
       employee.externalDepartment, employee.externalTeamId, employee.externalPosition,
       employee.managerId, employee.lastSyncedAt, JSON.stringify(employee)]
    )
    if (before.has(employee.externalId)) updated += 1
    else inserted += 1
  }

  let deactivated = 0
  if (snapshot.employees.length > 0 && !options.preserveMissing) {
    const result = await client.query(
      `UPDATE users SET is_active = false
       WHERE tcg_user_id IN (SELECT external_id FROM workspace_employee_profiles)
         AND NOT (tcg_user_id = ANY ($1::text[])) AND is_active`,
      [snapshot.employees.map((employee) => employee.externalId)]
    )
    deactivated = result.rowCount ?? 0
  }

  const recorded = await client.query<{ id: number; synchronizedAt: string }>(
    `INSERT INTO workspace_directory_syncs
       (requested_by, received, inserted, updated, deactivated, synchronized_at)
     VALUES ($1, $2, $3, $4, $5, clock_timestamp())
     RETURNING id::int AS id, ${ISO('synchronized_at')} AS "synchronizedAt"`,
    [userId, snapshot.employees.length, inserted, updated, deactivated]
  )
  const sync = recorded.rows[0]!
  const resolution = snapshot.employees.reduce(
    (counts, employee) => {
      if (employee.assignmentResolution === 'RESOLVED') counts.resolved += 1
      else if (employee.assignmentResolution === 'PARTIAL') counts.partial += 1
      else counts.unresolved += 1
      return counts
    },
    { resolved: 0, partial: 0, unresolved: 0 }
  )
  return {
    runId: `central-${sync.id}`,
    startedAt,
    completedAt: sync.synchronizedAt,
    received: snapshot.employees.length,
    inserted,
    updated,
    unchanged: 0,
    deactivated,
    failed: 0,
    resolvedAssignments: resolution.resolved,
    partialAssignments: resolution.partial,
    unresolvedAssignments: resolution.unresolved
  }
}

export function employees(db: Pick<Database, 'query'>): Promise<WorkspaceEmployee[]> {
  return db.query<WorkspaceEmployee>(
    `SELECT p.external_id AS id, p.external_id AS "externalId",
            u.employee_code AS "employeeCode", u.display_name AS "fullName",
            p.first_name AS "firstName", p.last_name AS "lastName", p.nickname,
            p.email, p.source_payload->>'phone' AS phone,
            coalesce(p.source_payload->>'deviceUserId', p.source_payload->>'device_user_id') AS "deviceUserId",
            p.status, p.employment_status AS "employmentStatus",
            p.organization_unit_id AS "organizationUnitId", ou.name AS "organizationUnitName",
            ou.unit_type AS "organizationUnitType", pos.code AS "positionCode",
            pos.name AS "positionName", p.assignment_resolution AS "assignmentResolution",
            p.assignment_source AS "assignmentSource", p.external_entity_id AS "externalEntityId",
            p.external_department AS "externalDepartment", p.external_team_id AS "externalTeamId",
            p.external_position AS "externalPosition", u.tcg_role AS "externalRole", manager.external_id AS "managerId",
            manager_user.display_name AS "managerName", u.is_active AS "isActive",
            ${ISO('p.last_synced_at')} AS "lastSyncedAt"
     FROM workspace_employee_profiles p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN workspace_organization_units ou ON ou.id = p.organization_unit_id
     LEFT JOIN workspace_positions pos ON pos.id = p.position_id
     LEFT JOIN workspace_employee_profiles manager ON manager.external_id = p.manager_external_id
     LEFT JOIN users manager_user ON manager_user.id = manager.user_id
     ORDER BY u.is_active DESC, u.display_name`
  )
}

export async function catalog(db: Pick<Database, 'query'>): Promise<{ units: WorkspaceUnit[]; positions: WorkspacePosition[] }> {
  const [units, positions] = await Promise.all([
    db.query<WorkspaceUnit>(
      `SELECT ou.id, ou.code, ou.name, ou.unit_type AS type, ut.kind, ou.parent_id AS "parentId",
              ou.legal_entity_id AS "legalEntityId", ou.depth,
              count(u.id)::int AS "employeeCount"
       FROM workspace_organization_units ou
       JOIN workspace_unit_types ut ON ut.code = ou.unit_type
       LEFT JOIN workspace_employee_profiles p ON p.organization_unit_id = ou.id
       LEFT JOIN users u ON u.id = p.user_id AND u.is_active
       WHERE ou.is_active
       GROUP BY ou.id,ut.kind ORDER BY ou.depth, ou.sort_order, ou.name`
    ),
    db.query<WorkspacePosition>(
      `SELECT id, code, name, rank_order AS "rankOrder", is_management AS "isManagement"
       FROM workspace_positions WHERE is_active ORDER BY rank_order DESC, name`
    )
  ])
  return { units, positions }
}

export async function summary(db: Database): Promise<Record<string, unknown>> {
  const counts = await db.one<{ total: number; active: number; inactive: number; withEmail: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE u.is_active)::int AS active,
            count(*) FILTER (WHERE NOT u.is_active)::int AS inactive,
            count(*) FILTER (WHERE p.email IS NOT NULL)::int AS "withEmail"
     FROM workspace_employee_profiles p JOIN users u ON u.id = p.user_id`
  )
  const assignments = await db.query<{ resolution: string; count: number }>(
    `SELECT coalesce(assignment_resolution, 'UNRESOLVED') AS resolution, count(*)::int AS count
     FROM workspace_employee_profiles GROUP BY coalesce(assignment_resolution, 'UNRESOLVED')`
  )
  const last = await db.one<{
    id: number; received: number; inserted: number; updated: number; deactivated: number; synchronizedAt: string
  }>(
    `SELECT id::int, received, inserted, updated, deactivated,
            ${ISO('synchronized_at')} AS "synchronizedAt"
     FROM workspace_directory_syncs ORDER BY id DESC LIMIT 1`
  )
  const byResolution = { RESOLVED: 0, PARTIAL: 0, UNRESOLVED: 0 }
  for (const row of assignments) byResolution[row.resolution as keyof typeof byResolution] = row.count
  return {
    databasePath: 'TCF Connect central PostgreSQL',
    schemaVersion: DIRECTORY_SCHEMA_VERSION,
    employees: counts ?? { total: 0, active: 0, inactive: 0, withEmail: 0 },
    assignments: byResolution,
    lastSync: last ? {
      runId: `central-${last.id}`,
      startedAt: last.synchronizedAt,
      completedAt: last.synchronizedAt,
      received: last.received,
      inserted: last.inserted,
      updated: last.updated,
      unchanged: 0,
      deactivated: last.deactivated,
      failed: 0,
      resolvedAssignments: byResolution.RESOLVED,
      partialAssignments: byResolution.PARTIAL,
      unresolvedAssignments: byResolution.UNRESOLVED
    } : null
  }
}

export async function homeData(db: Database, userId: number): Promise<{ data: unknown; rowVersion: number; updatedAt: string } | undefined> {
  return db.one(
    `SELECT data, row_version AS "rowVersion", ${ISO('updated_at')} AS "updatedAt"
     FROM workspace_home_data WHERE user_id = $1`,
    [userId]
  )
}

export async function saveHomeData(client: Client, userId: number, data: unknown): Promise<{ data: unknown; rowVersion: number; updatedAt: string }> {
  const { rows } = await client.query<{ data: unknown; rowVersion: number; updatedAt: string }>(
    `INSERT INTO workspace_home_data (user_id, data, updated_by)
     VALUES ($1, $2::jsonb, $1)
     ON CONFLICT (user_id) DO UPDATE SET data = excluded.data,
       row_version = workspace_home_data.row_version + 1, updated_at = now(), updated_by = $1
     RETURNING data, row_version AS "rowVersion", ${ISO('updated_at')} AS "updatedAt"`,
    [userId, JSON.stringify(data)]
  )
  return rows[0]!
}

export async function setAssignment(client: Client, externalId: string, organizationUnitId: string | null, positionId: string | null): Promise<void> {
  await client.query(
    `UPDATE workspace_employee_profiles SET organization_unit_id = $2, position_id = $3,
       assignment_resolution = CASE WHEN $2::text IS NULL THEN 'UNRESOLVED' WHEN $3::text IS NULL THEN 'PARTIAL' ELSE 'RESOLVED' END,
       assignment_source = CASE WHEN $2::text IS NULL AND $3::text IS NULL THEN 'API' ELSE 'MANUAL' END,
       updated_at = now() WHERE external_id = $1`,
    [externalId, organizationUnitId, positionId]
  )
}

export async function setManager(client: Client, externalId: string, managerExternalId: string | null): Promise<void> {
  await client.query(
    'UPDATE workspace_employee_profiles SET manager_external_id = $2, updated_at = now() WHERE external_id = $1',
    [externalId, managerExternalId]
  )
}

export interface CrossCompanyRow {
  id: string
  employeeId: string
  sourceLegalEntityId: string
  sourceLegalEntityName: string
  targetLegalEntityId: string
  targetLegalEntityName: string
  serviceType: string
  allocationPercent: number | null
}

export function crossCompany(db: Database, employeeId?: string): Promise<CrossCompanyRow[]> {
  return db.query<CrossCompanyRow>(
    `SELECT id, employee_external_id AS "employeeId",
            source_legal_entity_id AS "sourceLegalEntityId",
            source_legal_entity_name AS "sourceLegalEntityName",
            target_legal_entity_id AS "targetLegalEntityId",
            target_legal_entity_name AS "targetLegalEntityName",
            service_type AS "serviceType", allocation_percent::float AS "allocationPercent"
     FROM workspace_cross_company_assignments
     WHERE ($1::text IS NULL OR employee_external_id = $1)
     ORDER BY created_at, id`,
    [employeeId ?? null]
  )
}

export async function addCrossCompany(client: Client, userId: number, row: CrossCompanyRow): Promise<void> {
  await client.query(
    `INSERT INTO workspace_cross_company_assignments
       (id, employee_external_id, source_legal_entity_id, source_legal_entity_name,
        target_legal_entity_id, target_legal_entity_name, service_type, allocation_percent, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [row.id, row.employeeId, row.sourceLegalEntityId, row.sourceLegalEntityName,
     row.targetLegalEntityId, row.targetLegalEntityName, row.serviceType, row.allocationPercent, userId]
  )
}

export async function removeCrossCompany(client: Client, id: string): Promise<boolean> {
  const result = await client.query('DELETE FROM workspace_cross_company_assignments WHERE id = $1', [id])
  return (result.rowCount ?? 0) > 0
}


import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  InvalidApiEmployeeError,
  normalizeApiEmployee,
  normalizedAlias,
  type NormalizedApiEmployee,
  type TcgWorkspaceEmployee
} from '../../core/employees/api'
import type {
  AssignmentResolution,
  EmployeeSyncSummary,
  CrossCompanyAssignment,
  CrossCompanyAssignmentRequest,
  ManualAssignmentRequest,
  OrganizationCatalog,
  OrganizationSummary,
  OrganizationUnitType,
  ReportingLineRequest,
  StoredEmployee
} from '../../shared/organization'

const SOURCE_ID = 'source_tcg_workspace'

interface ExistingEmployee {
  id: string
  employee_code: string | null
  full_name: string
  first_name: string
  last_name: string
  nickname: string | null
  email: string | null
  phone: string | null
  status: string
  employment_status: string | null
  joining_date: string | null
  resigned_date: string | null
  source_updated_at: string | null
  source_snapshot_json: string
  is_active: number
}

interface AssignmentTarget {
  organizationUnitId: string
  positionId: string
  resolution: AssignmentResolution
}

interface SyncCounters {
  inserted: number
  updated: number
  unchanged: number
  failed: number
  resolvedAssignments: number
  partialAssignments: number
  unresolvedAssignments: number
}

export function syncEmployeesIntoDatabase(
  database: DatabaseSync,
  rawEmployees: readonly TcgWorkspaceEmployee[],
  now = new Date()
): EmployeeSyncSummary {
  if (rawEmployees.length === 0) {
    throw new Error('The employee API returned no employees; the local directory was not changed.')
  }

  // TCG Workspace can answer 200 with a team-sized list even for a token
  // whose role looks broad enough to read the company directory. A sharply
  // smaller response must not mark everybody outside that team inactive.
  const known = database.prepare('SELECT count(*) AS count FROM employees WHERE source_id = ?')
    .get(SOURCE_ID) as { count: number }
  if (known.count >= 20 && rawEmployees.length < known.count * 0.75) {
    throw new Error(
      `TCG Workspace returned only ${rawEmployees.length} of ${known.count} previously known employees. ` +
      'Synchronization was stopped to protect the directory. Use an account with full company access.'
    )
  }

  const runId = randomUUID()
  const startedAt = now.toISOString()
  database
    .prepare(
      `INSERT INTO employee_sync_runs (id, source_id, status, started_at, received_count)
       VALUES (?, ?, 'RUNNING', ?, ?)`
    )
    .run(runId, SOURCE_ID, startedAt, rawEmployees.length)

  const counters: SyncCounters = {
    inserted: 0,
    updated: 0,
    unchanged: 0,
    failed: 0,
    resolvedAssignments: 0,
    partialAssignments: 0,
    unresolvedAssignments: 0
  }

  database.exec('BEGIN IMMEDIATE')
  try {
    for (const raw of rawEmployees) {
      try {
        const employee = normalizeApiEmployee(raw)
        const existing = findExisting(database, employee.externalId)
        const employeeId = existing?.id ?? randomUUID()
        // Keep only fields this application owns. The source endpoint also
        // returns unrelated personal/account data which the mail tool does not
        // need and therefore must not copy into its local database.
        const sourceSnapshotJson = sourceSnapshot(employee)
        const active = isActiveStatus(employee.status) ? 1 : 0

        if (!existing) counters.inserted += 1
        else if (hasChanged(existing, employee, sourceSnapshotJson, active)) counters.updated += 1
        else counters.unchanged += 1

        upsertEmployee(database, employeeId, employee, sourceSnapshotJson, runId, startedAt, active)
        const assignment = resolveAssignment(database, employee)
        upsertApiAssignment(database, employeeId, employee, assignment, startedAt)

        if (assignment.resolution === 'RESOLVED') counters.resolvedAssignments += 1
        else if (assignment.resolution === 'PARTIAL') counters.partialAssignments += 1
        else counters.unresolvedAssignments += 1
      } catch (error) {
        counters.failed += 1
        const externalId = scalarText(raw.id)
        const employeeCode = scalarText(raw.eid)
        const message =
          error instanceof InvalidApiEmployeeError || error instanceof Error
            ? error.message
            : 'Unknown employee import error.'
        database
          .prepare(
            `INSERT INTO employee_sync_errors
               (sync_run_id, external_id, employee_code, message, source_snapshot_json)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(runId, externalId, employeeCode, message, errorSnapshot(raw))
      }
    }

    // A malformed source row may represent a real employee whose ID could not
    // be read this time. Keep everyone not seen until a clean, complete run.
    const deactivated = counters.failed === 0 ? database
      .prepare(
        `UPDATE employees
         SET is_active = 0, updated_at = ?
         WHERE source_id = ? AND seen_in_sync_run_id <> ? AND is_active = 1`
      )
      .run(startedAt, SOURCE_ID, runId).changes : 0

    const completedAt = new Date().toISOString()
    const status = counters.failed > 0 ? 'PARTIAL' : 'SUCCESS'
    database
      .prepare(
        `UPDATE employee_sync_runs SET
           status = ?, completed_at = ?, inserted_count = ?, updated_count = ?,
           unchanged_count = ?, deactivated_count = ?, failed_count = ?,
           resolved_assignment_count = ?, partial_assignment_count = ?,
           unresolved_assignment_count = ?
         WHERE id = ?`
      )
      .run(
        status,
        completedAt,
        counters.inserted,
        counters.updated,
        counters.unchanged,
        deactivated,
        counters.failed,
        counters.resolvedAssignments,
        counters.partialAssignments,
        counters.unresolvedAssignments,
        runId
      )
    database.exec('COMMIT')

    return {
      runId,
      startedAt,
      completedAt,
      received: rawEmployees.length,
      inserted: counters.inserted,
      updated: counters.updated,
      unchanged: counters.unchanged,
      deactivated: Number(deactivated),
      failed: counters.failed,
      resolvedAssignments: counters.resolvedAssignments,
      partialAssignments: counters.partialAssignments,
      unresolvedAssignments: counters.unresolvedAssignments
    }
  } catch (error) {
    database.exec('ROLLBACK')
    database
      .prepare(
        `UPDATE employee_sync_runs
         SET status = 'FAILED', completed_at = ?, error_message = ?
         WHERE id = ?`
      )
      .run(new Date().toISOString(), error instanceof Error ? error.message : String(error), runId)
    throw error
  }
}

export function listStoredEmployees(database: DatabaseSync): StoredEmployee[] {
  const rows = database
    .prepare(
      `WITH effective_assignment AS (
         SELECT ea.*,
                ROW_NUMBER() OVER (
                  PARTITION BY ea.employee_id
                  ORDER BY CASE ea.assignment_source WHEN 'MANUAL' THEN 0 ELSE 1 END,
                           ea.updated_at DESC
                ) AS assignment_rank
         FROM employee_assignments ea
         WHERE ea.assignment_type = 'PRIMARY' AND ea.is_active = 1
       )
       SELECT e.id, e.external_id, e.employee_code, e.full_name, e.first_name, e.last_name,
              e.nickname, e.email, e.phone, e.status, e.employment_status, e.is_active, e.last_synced_at,
              ou.id AS organization_unit_id, ou.name AS organization_unit_name,
              ou.unit_type AS organization_unit_type, p.code AS position_code,
              p.name AS position_name, ea.resolution_status, ea.assignment_source,
              ea.external_entity_id, ea.external_department, ea.external_team_id,
              ea.external_position, manager.id AS manager_id, manager.full_name AS manager_name
       FROM employees e
       LEFT JOIN effective_assignment ea
         ON ea.employee_id = e.id AND ea.assignment_rank = 1
       LEFT JOIN organization_units ou ON ou.id = ea.organization_unit_id
       LEFT JOIN positions p ON p.id = ea.position_id
       LEFT JOIN reporting_lines rl
         ON rl.employee_id = e.id AND rl.relationship_type = 'DIRECT' AND rl.is_active = 1
       LEFT JOIN employees manager ON manager.id = rl.manager_employee_id
       ORDER BY e.is_active DESC, e.full_name COLLATE NOCASE`
    )
    .all() as Record<string, unknown>[]

  return rows.map((row) => ({
    id: String(row.id),
    externalId: String(row.external_id),
    employeeCode: nullableString(row.employee_code),
    fullName: String(row.full_name),
    firstName: String(row.first_name),
    lastName: String(row.last_name),
    nickname: nullableString(row.nickname),
    email: nullableString(row.email),
    phone: nullableString(row.phone),
    status: String(row.status),
    employmentStatus: nullableString(row.employment_status),
    organizationUnitId: nullableString(row.organization_unit_id),
    organizationUnitName: nullableString(row.organization_unit_name),
    organizationUnitType: nullableString(row.organization_unit_type) as OrganizationUnitType | null,
    positionCode: nullableString(row.position_code),
    positionName: nullableString(row.position_name),
    assignmentResolution: nullableString(row.resolution_status) as AssignmentResolution | null,
    assignmentSource: nullableString(row.assignment_source) as 'API' | 'MANUAL' | null,
    externalEntityId: nullableString(row.external_entity_id),
    externalDepartment: nullableString(row.external_department),
    externalTeamId: nullableString(row.external_team_id),
    externalPosition: nullableString(row.external_position),
    managerId: nullableString(row.manager_id),
    managerName: nullableString(row.manager_name),
    isActive: Number(row.is_active) === 1,
    lastSyncedAt: String(row.last_synced_at)
  }))
}

export function readOrganizationCatalog(database: DatabaseSync): OrganizationCatalog {
  const unitRows = database
    .prepare(
      `WITH RECURSIVE tree(id, code, name, unit_type, parent_id, legal_entity_id, sort_order, depth) AS (
         SELECT id, code, name, unit_type, parent_id, legal_entity_id, sort_order, 0
         FROM organization_units WHERE parent_id IS NULL AND is_active = 1
         UNION ALL
         SELECT child.id, child.code, child.name, child.unit_type, child.parent_id,
                child.legal_entity_id, child.sort_order, tree.depth + 1
         FROM organization_units child JOIN tree ON child.parent_id = tree.id
         WHERE child.is_active = 1
       ), effective_assignment AS (
         SELECT employee_id, organization_unit_id,
                ROW_NUMBER() OVER (
                  PARTITION BY employee_id
                  ORDER BY CASE assignment_source WHEN 'MANUAL' THEN 0 ELSE 1 END,
                           updated_at DESC
                ) AS assignment_rank
         FROM employee_assignments WHERE assignment_type = 'PRIMARY' AND is_active = 1
       )
       SELECT tree.*, COUNT(e.id) AS employee_count
       FROM tree
       LEFT JOIN effective_assignment ea
         ON ea.organization_unit_id = tree.id AND ea.assignment_rank = 1
       LEFT JOIN employees e ON e.id = ea.employee_id AND e.is_active = 1
       GROUP BY tree.id, tree.code, tree.name, tree.unit_type, tree.parent_id,
                tree.legal_entity_id, tree.sort_order, tree.depth
       ORDER BY tree.sort_order, tree.name COLLATE NOCASE`
    )
    .all() as Record<string, unknown>[]
  const positionRows = database
    .prepare('SELECT id, code, name, rank_order, is_management FROM positions WHERE is_active = 1 ORDER BY rank_order DESC')
    .all() as Record<string, unknown>[]

  return {
    units: unitRows.map((row) => ({
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      type: String(row.unit_type) as OrganizationUnitType,
      parentId: nullableString(row.parent_id),
      legalEntityId: nullableString(row.legal_entity_id),
      depth: Number(row.depth),
      employeeCount: Number(row.employee_count)
    })),
    positions: positionRows.map((row) => ({
      id: String(row.id),
      code: String(row.code),
      name: String(row.name),
      rankOrder: Number(row.rank_order),
      isManagement: Number(row.is_management) === 1
    }))
  }
}

export function setManualAssignment(
  database: DatabaseSync,
  request: ManualAssignmentRequest,
  now = new Date()
): void {
  requireEmployee(database, request.employeeId)
  requireRow(database, 'organization_units', request.organizationUnitId, 'Organization unit')
  requireRow(database, 'positions', request.positionId, 'Position')
  const timestamp = now.toISOString()
  database
    .prepare(
      `INSERT INTO employee_assignments (
         id, employee_id, organization_unit_id, position_id, assignment_type,
         assignment_source, resolution_status, is_active, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'PRIMARY', 'MANUAL', 'RESOLVED', 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         organization_unit_id = excluded.organization_unit_id,
         position_id = excluded.position_id,
         resolution_status = 'RESOLVED',
         is_active = 1,
         ended_at = NULL,
         updated_at = excluded.updated_at`
    )
    .run(
      `manual-primary:${request.employeeId}`,
      request.employeeId,
      request.organizationUnitId,
      request.positionId,
      timestamp,
      timestamp
    )
}

export function clearManualAssignment(
  database: DatabaseSync,
  employeeId: string,
  now = new Date()
): void {
  requireEmployee(database, employeeId)
  database
    .prepare(
      `UPDATE employee_assignments
       SET is_active = 0, ended_at = ?, updated_at = ?
       WHERE employee_id = ? AND assignment_source = 'MANUAL'
         AND assignment_type = 'PRIMARY' AND is_active = 1`
    )
    .run(now.toISOString(), now.toISOString(), employeeId)
}

export function setDirectManager(
  database: DatabaseSync,
  request: ReportingLineRequest,
  now = new Date()
): void {
  requireEmployee(database, request.employeeId)
  const timestamp = now.toISOString()
  database.exec('BEGIN IMMEDIATE')
  try {
    database
      .prepare(
        `UPDATE reporting_lines SET is_active = 0, ended_at = ?
         WHERE employee_id = ? AND relationship_type = 'DIRECT' AND is_active = 1`
      )
      .run(timestamp, request.employeeId)
    if (request.managerEmployeeId) {
      if (request.managerEmployeeId === request.employeeId) {
        throw new Error('An employee cannot report to themselves.')
      }
      requireEmployee(database, request.managerEmployeeId)
      database
        .prepare(
          `INSERT INTO reporting_lines
             (id, employee_id, manager_employee_id, relationship_type, source, started_at, is_active)
           VALUES (?, ?, ?, 'DIRECT', 'MANUAL', ?, 1)`
        )
        .run(randomUUID(), request.employeeId, request.managerEmployeeId, timestamp)
    }
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function listCrossCompanyAssignments(
  database: DatabaseSync,
  employeeId?: string
): CrossCompanyAssignment[] {
  const rows = database
    .prepare(
      `SELECT cca.id, cca.employee_id, cca.source_legal_entity_id,
              source.name AS source_name, cca.target_legal_entity_id,
              target.name AS target_name, cca.service_type, cca.allocation_percent
       FROM cross_company_assignments cca
       JOIN legal_entities source ON source.id = cca.source_legal_entity_id
       JOIN legal_entities target ON target.id = cca.target_legal_entity_id
       WHERE cca.is_active = 1 AND (? IS NULL OR cca.employee_id = ?)
       ORDER BY target.name, cca.service_type`
    )
    .all(employeeId ?? null, employeeId ?? null) as Record<string, unknown>[]
  return rows.map((row) => ({
    id: String(row.id),
    employeeId: String(row.employee_id),
    sourceLegalEntityId: String(row.source_legal_entity_id),
    sourceLegalEntityName: String(row.source_name),
    targetLegalEntityId: String(row.target_legal_entity_id),
    targetLegalEntityName: String(row.target_name),
    serviceType: String(row.service_type),
    allocationPercent: row.allocation_percent === null ? null : Number(row.allocation_percent)
  }))
}

export function addCrossCompanyAssignment(
  database: DatabaseSync,
  request: CrossCompanyAssignmentRequest
): string {
  requireEmployee(database, request.employeeId)
  requireRow(database, 'legal_entities', request.targetLegalEntityId, 'Target company')
  const source = database
    .prepare(
      `WITH effective_assignment AS (
         SELECT organization_unit_id FROM employee_assignments
         WHERE employee_id = ? AND assignment_type = 'PRIMARY' AND is_active = 1
         ORDER BY CASE assignment_source WHEN 'MANUAL' THEN 0 ELSE 1 END LIMIT 1
       )
       SELECT ou.legal_entity_id FROM effective_assignment ea
       JOIN organization_units ou ON ou.id = ea.organization_unit_id`
    )
    .get(request.employeeId) as { legal_entity_id: string | null } | undefined
  if (!source?.legal_entity_id) throw new Error('Set the employee’s primary company first.')
  if (source.legal_entity_id === request.targetLegalEntityId) {
    throw new Error('The service company must be different from the employee’s primary company.')
  }
  const serviceType = request.serviceType.trim()
  if (!serviceType) throw new Error('Service type is required.')
  if (
    request.allocationPercent !== null &&
    (request.allocationPercent < 0 || request.allocationPercent > 100)
  ) {
    throw new Error('Allocation must be between 0 and 100 percent.')
  }

  const id = randomUUID()
  database
    .prepare(
      `INSERT INTO cross_company_assignments
         (id, employee_id, source_legal_entity_id, target_legal_entity_id,
          service_type, allocation_percent, started_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      request.employeeId,
      source.legal_entity_id,
      request.targetLegalEntityId,
      serviceType,
      request.allocationPercent,
      new Date().toISOString()
    )
  return id
}

export function removeCrossCompanyAssignment(database: DatabaseSync, id: string): void {
  database
    .prepare('UPDATE cross_company_assignments SET is_active = 0, ended_at = ? WHERE id = ?')
    .run(new Date().toISOString(), id)
}

export function readOrganizationSummary(
  database: DatabaseSync,
  path: string
): OrganizationSummary {
  const employeeCounts = database
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive,
              SUM(CASE WHEN email_normalized IS NOT NULL THEN 1 ELSE 0 END) AS with_email
       FROM employees`
    )
    .get() as Record<string, number | null>
  const assignmentRows = database
    .prepare(
      `SELECT resolution_status, COUNT(*) AS count
       FROM employee_assignments
       WHERE assignment_source = 'API' AND is_active = 1
       GROUP BY resolution_status`
    )
    .all() as { resolution_status: AssignmentResolution; count: number }[]
  const assignments: Record<AssignmentResolution, number> = {
    RESOLVED: 0,
    PARTIAL: 0,
    UNRESOLVED: 0
  }
  for (const row of assignmentRows) assignments[row.resolution_status] = Number(row.count)

  const lastRun = database
    .prepare(
      `SELECT * FROM employee_sync_runs
       WHERE status IN ('SUCCESS', 'PARTIAL')
       ORDER BY started_at DESC LIMIT 1`
    )
    .get() as Record<string, unknown> | undefined

  const schemaRow = database.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as {
    version: number | null
  }

  return {
    databasePath: path,
    schemaVersion: Number(schemaRow.version ?? 0),
    employees: {
      total: Number(employeeCounts.total ?? 0),
      active: Number(employeeCounts.active ?? 0),
      inactive: Number(employeeCounts.inactive ?? 0),
      withEmail: Number(employeeCounts.with_email ?? 0)
    },
    assignments,
    lastSync: lastRun ? syncSummaryFromRow(lastRun) : null
  }
}

function findExisting(database: DatabaseSync, externalId: string): ExistingEmployee | undefined {
  return database
    .prepare(
      `SELECT id, employee_code, full_name, first_name, last_name, nickname, email, phone,
              status, employment_status, joining_date, resigned_date, source_updated_at,
              source_snapshot_json, is_active
       FROM employees WHERE source_id = ? AND external_id = ?`
    )
    .get(SOURCE_ID, externalId) as ExistingEmployee | undefined
}

function upsertEmployee(
  database: DatabaseSync,
  id: string,
  employee: NormalizedApiEmployee,
  sourceSnapshotJson: string,
  runId: string,
  syncedAt: string,
  active: number
): void {
  database
    .prepare(
      `INSERT INTO employees (
         id, source_id, external_id, employee_code, full_name, first_name, last_name,
         nickname, email, email_normalized, phone, status, employment_status,
         joining_date, resigned_date, source_updated_at, last_synced_at,
         seen_in_sync_run_id, is_active, source_snapshot_json, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_id, external_id) DO UPDATE SET
         employee_code = excluded.employee_code,
         full_name = excluded.full_name,
         first_name = excluded.first_name,
         last_name = excluded.last_name,
         nickname = excluded.nickname,
         email = excluded.email,
         email_normalized = excluded.email_normalized,
         phone = excluded.phone,
         status = excluded.status,
         employment_status = excluded.employment_status,
         joining_date = excluded.joining_date,
         resigned_date = excluded.resigned_date,
         source_updated_at = excluded.source_updated_at,
         last_synced_at = excluded.last_synced_at,
         seen_in_sync_run_id = excluded.seen_in_sync_run_id,
         is_active = excluded.is_active,
         source_snapshot_json = excluded.source_snapshot_json,
         updated_at = excluded.updated_at`
    )
    .run(
      id,
      SOURCE_ID,
      employee.externalId,
      employee.employeeCode,
      employee.fullName,
      employee.firstName,
      employee.lastName,
      employee.nickname,
      employee.email,
      employee.email,
      employee.phone,
      employee.status,
      employee.employmentStatus,
      employee.joiningDate,
      employee.resignedDate,
      employee.sourceUpdatedAt,
      syncedAt,
      runId,
      active,
      sourceSnapshotJson,
      syncedAt
    )
}

function resolveAssignment(
  database: DatabaseSync,
  employee: NormalizedApiEmployee
): AssignmentTarget {
  const team = findOrganizationAlias(database, 'team_id', employee.teamId)
  const department = findOrganizationAlias(database, 'department', employee.department)
  const entity = findOrganizationAlias(database, 'entity_id', employee.entityId)
  const organizationUnitId = team ?? department ?? entity ?? 'org_tcf_group'
  const positionId = findPositionAlias(database, employee.position) ?? 'position_staff'
  const hasUnknownDetail = Boolean(employee.teamId && !team) || Boolean(employee.department && !department)
  const positionUnknown = Boolean(employee.position && !findPositionAlias(database, employee.position))

  let resolution: AssignmentResolution
  if (!team && !department && !entity) resolution = 'UNRESOLVED'
  else if (hasUnknownDetail || positionUnknown || (organizationUnitId === 'org_tcf' && !team && !department)) {
    resolution = 'PARTIAL'
  } else resolution = 'RESOLVED'

  return { organizationUnitId, positionId, resolution }
}

function findOrganizationAlias(
  database: DatabaseSync,
  field: 'entity_id' | 'department' | 'team_id',
  value: string | null
): string | null {
  if (!value) return null
  const row = database
    .prepare(
      `SELECT organization_unit_id FROM organization_aliases
       WHERE source_id = ? AND source_field = ? AND alias_normalized = ?
       ORDER BY priority DESC LIMIT 1`
    )
    .get(SOURCE_ID, field, normalizedAlias(value)) as { organization_unit_id: string } | undefined
  return row?.organization_unit_id ?? null
}

function findPositionAlias(database: DatabaseSync, value: string | null): string | null {
  if (!value) return null
  const row = database
    .prepare(
      `SELECT position_id FROM position_aliases
       WHERE source_id = ? AND alias_normalized = ?`
    )
    .get(SOURCE_ID, normalizedAlias(value)) as { position_id: string } | undefined
  return row?.position_id ?? null
}

function upsertApiAssignment(
  database: DatabaseSync,
  employeeId: string,
  employee: NormalizedApiEmployee,
  target: AssignmentTarget,
  syncedAt: string
): void {
  const id = `api-primary:${employeeId}`
  database
    .prepare(
      `INSERT INTO employee_assignments (
         id, employee_id, organization_unit_id, position_id, assignment_type,
         assignment_source, resolution_status, external_entity_id, external_department,
         external_team_id, external_position, started_at, is_active, updated_at
       ) VALUES (?, ?, ?, ?, 'PRIMARY', 'API', ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET
         organization_unit_id = excluded.organization_unit_id,
         position_id = excluded.position_id,
         resolution_status = excluded.resolution_status,
         external_entity_id = excluded.external_entity_id,
         external_department = excluded.external_department,
         external_team_id = excluded.external_team_id,
         external_position = excluded.external_position,
         is_active = 1,
         ended_at = NULL,
         updated_at = excluded.updated_at`
    )
    .run(
      id,
      employeeId,
      target.organizationUnitId,
      target.positionId,
      target.resolution,
      employee.entityId,
      employee.department,
      employee.teamId,
      employee.position,
      employee.joiningDate,
      syncedAt
    )
}

function hasChanged(
  existing: ExistingEmployee,
  employee: NormalizedApiEmployee,
  sourceSnapshotJson: string,
  active: number
): boolean {
  return (
    existing.employee_code !== employee.employeeCode ||
    existing.full_name !== employee.fullName ||
    existing.first_name !== employee.firstName ||
    existing.last_name !== employee.lastName ||
    existing.nickname !== employee.nickname ||
    existing.email !== employee.email ||
    existing.phone !== employee.phone ||
    existing.status !== employee.status ||
    existing.employment_status !== employee.employmentStatus ||
    existing.joining_date !== employee.joiningDate ||
    existing.resigned_date !== employee.resignedDate ||
    existing.source_updated_at !== employee.sourceUpdatedAt ||
    existing.source_snapshot_json !== sourceSnapshotJson ||
    existing.is_active !== active
  )
}

function isActiveStatus(status: string): boolean {
  return !['resigned', 'inactive', 'terminated'].includes(status.trim().toLocaleLowerCase('en-US'))
}

function syncSummaryFromRow(row: Record<string, unknown>): EmployeeSyncSummary {
  return {
    runId: String(row.id),
    startedAt: String(row.started_at),
    completedAt: String(row.completed_at),
    received: Number(row.received_count),
    inserted: Number(row.inserted_count),
    updated: Number(row.updated_count),
    unchanged: Number(row.unchanged_count),
    deactivated: Number(row.deactivated_count),
    failed: Number(row.failed_count),
    resolvedAssignments: Number(row.resolved_assignment_count),
    partialAssignments: Number(row.partial_assignment_count),
    unresolvedAssignments: Number(row.unresolved_assignment_count)
  }
}

function scalarText(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const result = String(value).trim()
  return result || null
}

function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function requireEmployee(database: DatabaseSync, employeeId: string): void {
  requireRow(database, 'employees', employeeId, 'Employee')
}

function requireRow(
  database: DatabaseSync,
  table: 'employees' | 'organization_units' | 'positions' | 'legal_entities',
  id: string,
  label: string
): void {
  const row = database.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id)
  if (!row) throw new Error(`${label} was not found.`)
}

function sourceSnapshot(employee: NormalizedApiEmployee): string {
  return JSON.stringify({
    externalId: employee.externalId,
    employeeCode: employee.employeeCode,
    fullName: employee.fullName,
    nickname: employee.nickname,
    email: employee.email,
    phone: employee.phone,
    status: employee.status,
    employmentStatus: employee.employmentStatus,
    joiningDate: employee.joiningDate,
    resignedDate: employee.resignedDate,
    sourceUpdatedAt: employee.sourceUpdatedAt,
    entityId: employee.entityId,
    department: employee.department,
    teamId: employee.teamId,
    position: employee.position
  })
}

function errorSnapshot(raw: TcgWorkspaceEmployee): string {
  return JSON.stringify({ id: scalarText(raw.id), eid: scalarText(raw.eid), name: scalarText(raw.name) })
}

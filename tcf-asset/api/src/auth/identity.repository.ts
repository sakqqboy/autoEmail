/**
 * Everything the sign-in path reads and writes, as SQL and nothing else.
 *
 * Two rules from DATABASE.md shape it:
 *
 *  - A directory refresh writes `directory_department_id` and never
 *    `manual_department_id`. An administrator who moved somebody into a
 *    department by hand has done work the next sync must not undo — the same
 *    separation TCF Connect keeps between synchronized and HR-managed
 *    assignments.
 *  - Nobody is deleted. A person TCG stops listing is marked inactive, because
 *    their name is on documents that must keep reading correctly forever.
 */
import type { Client, Database } from '../db/pool.ts'
import type { DirectoryPerson } from './tcg-directory.ts'

export interface UserRow {
  id: number
  displayName: string
  employeeCode: string | null
  departmentId: number | null
  /**
   * The level TCG Workspace gives them — "Senior", "Assistant Senior". Not a
   * role in this system: see `rank.ts`, which is the only thing that reads it.
   */
  tcgRole: string | null
  isActive: boolean
}

export interface DepartmentRow {
  id: number
  code: string
  nameEn: string
  nameTh: string | null
  ownsStock: boolean
  portalDepartment: string | null
  isActive: boolean
  aliases: string[]
}

export interface RoleAssignmentRow {
  id: number
  role: string
  departmentId: number | null
  warehouseId: number | null
  assignedAt: string
  department: { id: number; code: string; nameEn: string } | null
  warehouse: { id: number; code: string; name: string; departmentId: number } | null
  assignedBy: { id: number; displayName: string; employeeCode: string | null } | null
}

const USER_COLUMNS = `
  id::int                AS "id",
  display_name           AS "displayName",
  employee_code          AS "employeeCode",
  department_id::int     AS "departmentId",
  tcg_role               AS "tcgRole",
  is_active              AS "isActive"
`

export async function findUserByTcgId(db: Database, tcgUserId: string): Promise<UserRow | undefined> {
  return db.one<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE tcg_user_id = $1`, [tcgUserId])
}

/**
 * Writes the person TCG just confirmed, and returns their row.
 *
 * `ON CONFLICT` rather than a read-then-write: two windows of TCF Connect
 * signing in at the same second would otherwise race for the same insert, and
 * `tcg_user_id` is unique.
 */
export async function upsertUser(client: Client, person: DirectoryPerson, departmentId: number | null): Promise<UserRow> {
  const { rows } = await client.query<UserRow>(
    `INSERT INTO users (tcg_user_id, employee_code, display_name, tcg_department, tcg_role,
                        directory_department_id, is_active, last_seen_in_directory_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (tcg_user_id) DO UPDATE SET
       employee_code             = excluded.employee_code,
       display_name              = excluded.display_name,
       tcg_department            = excluded.tcg_department,
       tcg_role                  = excluded.tcg_role,
       directory_department_id   = excluded.directory_department_id,
       is_active                 = excluded.is_active,
       last_seen_in_directory_at = now()
     RETURNING ${USER_COLUMNS}`,
    [person.tcgUserId, person.employeeCode, person.displayName, person.department, person.role, departmentId, person.isActive]
  )
  return rows[0]!
}

export async function touchLastLogin(client: Client, userId: number): Promise<void> {
  await client.query('UPDATE users SET last_login_at = now() WHERE id = $1', [userId])
}

/** /api/employees lists active employees, so compare against active history only. */
export async function knownDirectoryPopulation(client: Client): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM users WHERE last_seen_in_directory_at IS NOT NULL AND is_active'
  )
  return rows[0]?.count ?? 0
}

/**
 * The department each TCG department name maps to, as `norm_label` matches it.
 * Text nobody has mapped resolves to nothing; a department is never guessed
 * from a job title, which is the rule `signedInProfile.ts` follows in TCF
 * Connect.
 */
export async function resolveDepartments(client: Client, labels: string[]): Promise<Map<string, number>> {
  const wanted = [...new Set(labels.filter((label) => label.trim() !== ''))]
  if (wanted.length === 0) return new Map()
  const { rows } = await client.query<{ alias: string; departmentId: number }>(
    `SELECT a.alias, d.id::int AS "departmentId"
     FROM unnest($1::text[]) AS wanted(label)
     JOIN department_aliases a ON norm_label(a.alias) = norm_label(wanted.label) AND a.source = 'TCG_WORKSPACE'
     JOIN departments d ON d.id = a.department_id`,
    [wanted]
  )
  const byNormalizedLabel = new Map<string, number>()
  for (const row of rows) byNormalizedLabel.set(normalize(row.alias), row.departmentId)
  return new Map(wanted.map((label) => [label, byNormalizedLabel.get(normalize(label))]).filter(
    (pair): pair is [string, number] => pair[1] !== undefined
  ))
}

/** `norm_label` in SQL: casefolded, collapsed whitespace. Kept identical on purpose. */
function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

export async function loadDepartment(db: Database, departmentId: number): Promise<DepartmentRow | undefined> {
  return db.one<DepartmentRow>(
    `SELECT d.id::int AS "id", d.code, d.name_en AS "nameEn", d.name_th AS "nameTh",
            d.owns_stock AS "ownsStock", d.portal_department AS "portalDepartment", d.is_active AS "isActive",
            coalesce(array_agg(a.alias ORDER BY a.alias) FILTER (WHERE a.alias IS NOT NULL), '{}') AS "aliases"
     FROM departments d
     LEFT JOIN department_aliases a ON a.department_id = d.id
     WHERE d.id = $1
     GROUP BY d.id`,
    [departmentId]
  )
}

export async function loadRoles(db: Database, userId: number): Promise<RoleAssignmentRow[]> {
  return db.query<RoleAssignmentRow>(
    `SELECT ra.id::int AS "id", ra.role_code AS "role",
            ra.department_id::int AS "departmentId", ra.warehouse_id::int AS "warehouseId",
            to_char(ra.assigned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "assignedAt",
            CASE WHEN d.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', d.id::int, 'code', d.code, 'nameEn', d.name_en) END AS "department",
            CASE WHEN w.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) END AS "warehouse",
            CASE WHEN b.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', b.id::int, 'displayName', b.display_name, 'employeeCode', b.employee_code) END AS "assignedBy"
     FROM role_assignments ra
     LEFT JOIN departments d ON d.id = ra.department_id
     LEFT JOIN warehouses  w ON w.id = ra.warehouse_id
     LEFT JOIN users       b ON b.id = ra.assigned_by
     WHERE ra.user_id = $1
     ORDER BY ra.role_code, ra.id`,
    [userId]
  )
}

/**
 * The first administrator (openapi `/auth/me`): an employee code listed in
 * `BOOTSTRAP_ADMIN_EIDS` gets SYS_ADMIN the first time they sign in, with
 * `assigned_by` null because nobody was there to assign it. Without this the
 * system has no way in: every screen that grants a role needs SYS_ADMIN.
 *
 * Returns true when it granted one, so the caller can log that it happened.
 */
export async function grantBootstrapAdmin(client: Client, userId: number): Promise<boolean> {
  const { rowCount } = await client.query(
    `INSERT INTO role_assignments (user_id, role_code, assigned_by)
     VALUES ($1, 'SYS_ADMIN', NULL)
     ON CONFLICT ON CONSTRAINT role_assignments_once DO NOTHING`,
    [userId]
  )
  return rowCount === 1
}

/**
 * Brings the whole `users` table in line with one directory answer.
 *
 * Done in one statement per direction so a directory of several hundred people
 * costs two round trips, not several hundred. Anyone TCG no longer lists is
 * marked inactive rather than removed.
 */
export async function syncDirectory(
  client: Client,
  people: DirectoryPerson[],
  departmentOf: Map<string, number>,
  retireMissing = true
): Promise<{ seen: number; inserted: number; updated: number; retired: number }> {
  if (people.length === 0) return { seen: 0, inserted: 0, updated: 0, retired: 0 }
  const rows = dedupe(people).map((person) => ({
    tcg_user_id: person.tcgUserId,
    employee_code: person.employeeCode,
    display_name: person.displayName,
    tcg_department: person.department,
    tcg_role: person.role,
    directory_department_id: person.department ? departmentOf.get(person.department) ?? null : null,
    is_active: person.isActive
  }))

  // `xmax = 0` is true for a row this statement inserted and false for one it
  // updated: the only way PostgreSQL will say which an upsert did.
  const written = await client.query<{ inserted: boolean }>(
    `INSERT INTO users (tcg_user_id, employee_code, display_name, tcg_department, tcg_role,
                        directory_department_id, is_active, last_seen_in_directory_at)
     SELECT d."tcg_user_id", d."employee_code", d."display_name", d."tcg_department", d."tcg_role",
            d."directory_department_id", d."is_active", now()
     FROM jsonb_to_recordset($1::jsonb) AS d(
       "tcg_user_id" text, "employee_code" text, "display_name" text, "tcg_department" text,
       "tcg_role" text, "directory_department_id" bigint, "is_active" boolean)
     ON CONFLICT (tcg_user_id) DO UPDATE SET
       employee_code             = excluded.employee_code,
       display_name              = excluded.display_name,
       tcg_department            = excluded.tcg_department,
       tcg_role                  = excluded.tcg_role,
       directory_department_id   = excluded.directory_department_id,
       is_active                 = excluded.is_active,
       last_seen_in_directory_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [JSON.stringify(rows)]
  )
  const inserted = written.rows.filter((row) => row.inserted).length

  const { rowCount } = retireMissing ? await client.query(
    `UPDATE users SET is_active = false
     WHERE is_active AND NOT (tcg_user_id = ANY ($1::text[]))`,
    [people.map((person) => person.tcgUserId)]
  ) : { rowCount: 0 }
  return { seen: rows.length, inserted, updated: written.rows.length - inserted, retired: rowCount ?? 0 }
}

/**
 * What one `INSERT … ON CONFLICT` can accept: one row per `tcg_user_id`, and
 * one row per employee code.
 *
 * PostgreSQL refuses a statement that would update the same row twice (21000),
 * so a directory that lists somebody under two ids would otherwise fail the
 * whole sign-in. A repeated employee code is the same story through the unique
 * index on `users.employee_code`; the later one keeps its name and loses the
 * code rather than taking the whole refresh down with it.
 */
function dedupe(people: DirectoryPerson[]): DirectoryPerson[] {
  const byId = new Map<string, DirectoryPerson>()
  const codesUsed = new Set<string>()
  for (const person of people) {
    if (byId.has(person.tcgUserId)) continue
    const code = person.employeeCode?.toUpperCase() ?? null
    const taken = code !== null && codesUsed.has(code)
    if (code !== null && !taken) codesUsed.add(code)
    byId.set(person.tcgUserId, taken ? { ...person, employeeCode: null } : person)
  }
  return [...byId.values()]
}

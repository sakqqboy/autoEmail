/**
 * The people TCG Workspace lists, the roles they hold here, and the handful of
 * settings that change how the system behaves.
 *
 * Users are read and adjusted, never created or deleted: they arrive from the
 * directory (deviation S2). The only column an administrator writes is
 * `manual_department_id`, and it is deliberately separate from the one the
 * sync writes — see the comment on the table in migration 001.
 */
import type { Client, Database } from '../../db/pool.ts'
import { likePattern, orderBy } from '../../common/list.ts'

export interface UserRow {
  id: number
  tcgUserId: string
  employeeCode: string | null
  displayName: string
  department: { id: number; code: string; nameEn: string } | null
  departmentSource: 'DIRECTORY' | 'MANUAL' | null
  tcgDepartment: string | null
  isActive: boolean
  lastLoginAt: string | null
  lastSeenInDirectoryAt: string | null
  roles: unknown[]
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

/**
 * One user with their roles gathered in the same query. The role objects are
 * the contract's `RoleAssignment`, built here so `/users`, `/users/{id}` and
 * `/role-assignments` cannot disagree about what one looks like.
 */
const ROLE_JSON = `
  jsonb_build_object(
    'id', ra.id::int,
    'user', jsonb_build_object('id', ru.id::int, 'displayName', ru.display_name, 'employeeCode', ru.employee_code),
    'role', ra.role_code,
    'department', CASE WHEN rd.id IS NULL THEN NULL ELSE
      jsonb_build_object('id', rd.id::int, 'code', rd.code, 'nameEn', rd.name_en) END,
    'warehouse', CASE WHEN rw.id IS NULL THEN NULL ELSE
      jsonb_build_object('id', rw.id::int, 'code', rw.code, 'name', rw.name, 'departmentId', rw.department_id::int) END,
    'assignedBy', CASE WHEN rb.id IS NULL THEN NULL ELSE
      jsonb_build_object('id', rb.id::int, 'displayName', rb.display_name, 'employeeCode', rb.employee_code) END,
    'assignedAt', ${UTC('ra.assigned_at')})
`

const ROLES_OF_USER = `
  coalesce((
    SELECT jsonb_agg(${ROLE_JSON} ORDER BY ra.role_code, ra.id)
    FROM role_assignments ra
    JOIN users ru ON ru.id = ra.user_id
    LEFT JOIN departments rd ON rd.id = ra.department_id
    LEFT JOIN warehouses  rw ON rw.id = ra.warehouse_id
    LEFT JOIN users       rb ON rb.id = ra.assigned_by
    WHERE ra.user_id = u.id), '[]'::jsonb) AS "roles"
`

const USER_SELECT = `
  SELECT u.id::int AS "id", u.tcg_user_id AS "tcgUserId", u.employee_code AS "employeeCode",
         u.display_name AS "displayName", u.tcg_department AS "tcgDepartment", u.is_active AS "isActive",
         ${UTC('u.last_login_at')} AS "lastLoginAt",
         ${UTC('u.last_seen_in_directory_at')} AS "lastSeenInDirectoryAt",
         CASE WHEN d.id IS NULL THEN NULL ELSE
           jsonb_build_object('id', d.id::int, 'code', d.code, 'nameEn', d.name_en) END AS "department",
         CASE WHEN u.department_id IS NULL THEN NULL
              WHEN u.manual_department_id IS NOT NULL THEN 'MANUAL' ELSE 'DIRECTORY' END AS "departmentSource",
         ${ROLES_OF_USER}
  FROM users u
  LEFT JOIN departments d ON d.id = u.department_id
`

export interface UserFilter {
  q?: string
  departmentId?: number
  role?: string
  withoutDepartment?: boolean
  isActive?: boolean
  page: number
  pageSize: number
  sort?: string
}

const USER_SORT = {
  displayName: 'u.display_name',
  employeeCode: 'u.employee_code',
  department: 'd.code'
}

export async function listUsers(db: Database, filter: UserFilter): Promise<{ rows: UserRow[]; total: number }> {
  const where = `
    WHERE ($1::text IS NULL OR u.display_name ILIKE $1 OR u.employee_code ILIKE $1)
      AND ($2::bigint IS NULL OR u.department_id = $2)
      AND ($3::text IS NULL OR EXISTS (
            SELECT 1 FROM role_assignments r WHERE r.user_id = u.id AND r.role_code = $3))
      AND ($4::boolean IS NOT TRUE OR u.department_id IS NULL)
      AND ($5::boolean IS NULL OR u.is_active = $5)
  `
  const params = [
    filter.q ? likePattern(filter.q) : null,
    filter.departmentId ?? null,
    filter.role ?? null,
    filter.withoutDepartment ?? null,
    filter.isActive ?? null
  ]
  const total = await db.one<{ count: string }>(
    `SELECT count(*) FROM users u LEFT JOIN departments d ON d.id = u.department_id ${where}`,
    params
  )
  const rows = await db.query<UserRow>(
    `${USER_SELECT} ${where} ORDER BY ${orderBy(filter.sort, USER_SORT, 'u.display_name')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

export async function findUser(db: Database, id: number): Promise<UserRow | undefined> {
  return (await db.query<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [id]))[0]
}

export async function setManualDepartment(client: Client, id: number, departmentId: number | null): Promise<void> {
  await client.query('UPDATE users SET manual_department_id = $2 WHERE id = $1', [id, departmentId])
}

/** Which TCG department names nobody has mapped, and how many people each one leaves without a department. */
export async function unresolvedDepartments(db: Database): Promise<{ name: string | null; people: number }[]> {
  const rows = await db.query<{ name: string | null; people: string }>(
    `SELECT u.tcg_department AS name, count(*) AS people
     FROM users u
     WHERE u.is_active AND u.department_id IS NULL
     GROUP BY u.tcg_department
     ORDER BY count(*) DESC, u.tcg_department`
  )
  return rows.map((row) => ({ name: row.name, people: Number(row.people) }))
}

// ── roles ─────────────────────────────────────────────────────────────────

const ROLE_SELECT = `
  SELECT ${ROLE_JSON} AS "assignment"
  FROM role_assignments ra
  JOIN users ru ON ru.id = ra.user_id
  LEFT JOIN departments rd ON rd.id = ra.department_id
  LEFT JOIN warehouses  rw ON rw.id = ra.warehouse_id
  LEFT JOIN users       rb ON rb.id = ra.assigned_by
`

export async function listRoleAssignments(
  db: Database,
  filter: { userId?: number; role?: string; departmentId?: number; warehouseId?: number }
): Promise<unknown[]> {
  const rows = await db.query<{ assignment: unknown }>(
    `${ROLE_SELECT}
     WHERE ($1::bigint IS NULL OR ra.user_id = $1)
       AND ($2::text IS NULL OR ra.role_code = $2)
       AND ($3::bigint IS NULL OR ra.department_id = $3)
       AND ($4::bigint IS NULL OR ra.warehouse_id = $4)
     ORDER BY ru.display_name, ra.role_code`,
    [filter.userId ?? null, filter.role ?? null, filter.departmentId ?? null, filter.warehouseId ?? null]
  )
  return rows.map((row) => row.assignment)
}

export async function findRoleAssignment(db: Database, id: number): Promise<unknown | undefined> {
  const rows = await db.query<{ assignment: unknown }>(`${ROLE_SELECT} WHERE ra.id = $1`, [id])
  return rows[0]?.assignment
}

export async function insertRoleAssignment(
  client: Client,
  input: { userId: number; role: string; departmentId?: number | null; warehouseId?: number | null; assignedBy: number }
): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO role_assignments (user_id, role_code, department_id, warehouse_id, assigned_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id::int AS "id"`,
    [input.userId, input.role, input.departmentId ?? null, input.warehouseId ?? null, input.assignedBy]
  )
  return rows[0]!.id
}

export async function deleteRoleAssignment(client: Client, id: number): Promise<number> {
  const { rowCount } = await client.query('DELETE FROM role_assignments WHERE id = $1', [id])
  return rowCount ?? 0
}

export async function roleRow(
  db: Database,
  id: number
): Promise<{ id: number; userId: number; role: string } | undefined> {
  return (
    await db.query<{ id: number; userId: number; role: string }>(
      'SELECT id::int AS "id", user_id::int AS "userId", role_code AS "role" FROM role_assignments WHERE id = $1',
      [id]
    )
  )[0]
}

/** How many people hold SYS_ADMIN. The last one may not be taken away. */
export async function administratorCount(db: Database): Promise<number> {
  const row = await db.one<{ count: string }>(
    `SELECT count(*) FROM role_assignments ra JOIN users u ON u.id = ra.user_id
     WHERE ra.role_code = 'SYS_ADMIN' AND u.is_active`
  )
  return Number(row?.count ?? 0)
}

// ── settings ──────────────────────────────────────────────────────────────

export async function readSettings(db: Database): Promise<Record<string, unknown>> {
  const rows = await db.query<{ key: string; value: unknown }>('SELECT key, value FROM app_settings')
  return Object.fromEntries(rows.map((row) => [row.key, row.value]))
}

export async function writeSetting(client: Client, key: string, value: unknown): Promise<void> {
  await client.query(
    `INSERT INTO app_settings (key, value, updated_by)
     VALUES ($1, $2::jsonb, nullif(current_setting('tcf.user_id', true), '')::bigint)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by`,
    [key, JSON.stringify(value)]
  )
}

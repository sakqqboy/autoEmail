/**
 * Departments, the TCG Workspace names that map to them, warehouses and the
 * places inside them — as SQL.
 *
 * Every row here is shaped into the contract's own object by the query itself
 * (`jsonb_build_object`, `AS "camelCase"`) rather than by a mapper in
 * TypeScript. One place to read, one place to change, and a column renamed in
 * a migration fails loudly here instead of turning into `undefined` on a
 * screen.
 */
import type { Client, Database } from '../../db/pool.ts'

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

export interface WarehouseRow {
  id: number
  code: string
  name: string
  department: { id: number; code: string; nameEn: string }
  isActive: boolean
}

export interface LocationRow {
  id: number
  warehouseId: number
  code: string
  name: string
  sortOrder: number
  isActive: boolean
}

export interface AliasRow {
  id: number
  alias: string
  department: { id: number; code: string; nameEn: string }
}

const DEPARTMENT_SELECT = `
  SELECT d.id::int AS "id", d.code, d.name_en AS "nameEn", d.name_th AS "nameTh",
         d.owns_stock AS "ownsStock", d.portal_department AS "portalDepartment", d.is_active AS "isActive",
         coalesce(array_agg(a.alias ORDER BY a.alias) FILTER (WHERE a.alias IS NOT NULL), '{}') AS "aliases"
  FROM departments d
  LEFT JOIN department_aliases a ON a.department_id = d.id
`

export async function listDepartments(db: Database, filter: { isActive?: boolean }): Promise<DepartmentRow[]> {
  return db.query<DepartmentRow>(
    `${DEPARTMENT_SELECT}
     WHERE ($1::boolean IS NULL OR d.is_active = $1)
     GROUP BY d.id
     ORDER BY d.owns_stock DESC, d.code`,
    [filter.isActive ?? null]
  )
}

export async function findDepartment(db: Database, id: number): Promise<DepartmentRow | undefined> {
  return (await db.query<DepartmentRow>(`${DEPARTMENT_SELECT} WHERE d.id = $1 GROUP BY d.id`, [id]))[0]
}

export async function insertDepartment(
  client: Client,
  input: { code: string; nameEn: string; nameTh?: string | null; ownsStock: boolean; portalDepartment?: string | null }
): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO departments (code, name_en, name_th, owns_stock, portal_department)
     VALUES ($1, $2, $3, $4, $5) RETURNING id::int AS "id"`,
    [input.code, input.nameEn, input.nameTh ?? null, input.ownsStock, input.portalDepartment ?? null]
  )
  return rows[0]!.id
}

export async function updateDepartmentRow(
  client: Client,
  id: number,
  patch: { nameEn?: string; nameTh?: string | null; ownsStock?: boolean; isActive?: boolean }
): Promise<void> {
  // coalesce($n, column): a field the caller did not send keeps its value, and
  // a field sent as null still clears name_th because it has its own flag.
  await client.query(
    `UPDATE departments SET
       name_en    = coalesce($2, name_en),
       name_th    = CASE WHEN $3 THEN $4 ELSE name_th END,
       owns_stock = coalesce($5, owns_stock),
       is_active  = coalesce($6, is_active)
     WHERE id = $1`,
    [id, patch.nameEn ?? null, 'nameTh' in patch, patch.nameTh ?? null, patch.ownsStock ?? null, patch.isActive ?? null]
  )
}

/**
 * Only for the message. The foreign key on `warehouses (department_id,
 * owner_owns_stock)` is what actually stops a department that keeps a store
 * from saying it no longer does; this turns that into a sentence first.
 */
export async function departmentHasWarehouse(db: Database, id: number): Promise<boolean> {
  return (await db.query('SELECT 1 FROM warehouses WHERE department_id = $1 LIMIT 1', [id])).length > 0
}

// ── aliases ───────────────────────────────────────────────────────────────

const ALIAS_SELECT = `
  SELECT a.id::int AS "id", a.alias,
         jsonb_build_object('id', d.id::int, 'code', d.code, 'nameEn', d.name_en) AS "department"
  FROM department_aliases a JOIN departments d ON d.id = a.department_id
`

export async function listAliases(db: Database): Promise<AliasRow[]> {
  return db.query<AliasRow>(`${ALIAS_SELECT} ORDER BY d.code, a.alias`)
}

export async function insertAlias(client: Client, alias: string, departmentId: number): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    'INSERT INTO department_aliases (alias, department_id) VALUES ($1, $2) RETURNING id::int AS "id"',
    [alias, departmentId]
  )
  return rows[0]!.id
}

export async function findAlias(db: Database, id: number): Promise<AliasRow | undefined> {
  return (await db.query<AliasRow>(`${ALIAS_SELECT} WHERE a.id = $1`, [id]))[0]
}

export async function deleteAliasRow(client: Client, id: number): Promise<number> {
  const { rowCount } = await client.query('DELETE FROM department_aliases WHERE id = $1', [id])
  return rowCount ?? 0
}

// ── warehouses ────────────────────────────────────────────────────────────

const WAREHOUSE_SELECT = `
  SELECT w.id::int AS "id", w.code, w.name, w.is_active AS "isActive",
         jsonb_build_object('id', d.id::int, 'code', d.code, 'nameEn', d.name_en) AS "department"
  FROM warehouses w JOIN departments d ON d.id = w.department_id
`

export async function listWarehouses(
  db: Database,
  filter: { departmentId?: number; isActive?: boolean }
): Promise<WarehouseRow[]> {
  return db.query<WarehouseRow>(
    `${WAREHOUSE_SELECT}
     WHERE ($1::bigint IS NULL OR w.department_id = $1)
       AND ($2::boolean IS NULL OR w.is_active = $2)
     ORDER BY w.code`,
    [filter.departmentId ?? null, filter.isActive ?? null]
  )
}

export async function findWarehouse(db: Database, id: number): Promise<WarehouseRow | undefined> {
  return (await db.query<WarehouseRow>(`${WAREHOUSE_SELECT} WHERE w.id = $1`, [id]))[0]
}

export async function insertWarehouse(
  client: Client,
  input: { code: string; name: string; departmentId: number }
): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    'INSERT INTO warehouses (code, name, department_id) VALUES ($1, $2, $3) RETURNING id::int AS "id"',
    [input.code, input.name, input.departmentId]
  )
  return rows[0]!.id
}

export async function updateWarehouseRow(
  client: Client,
  id: number,
  patch: { name?: string; isActive?: boolean }
): Promise<void> {
  await client.query(
    `UPDATE warehouses SET name = coalesce($2, name), is_active = coalesce($3, is_active) WHERE id = $1`,
    [id, patch.name ?? null, patch.isActive ?? null]
  )
}

// ── locations ─────────────────────────────────────────────────────────────

const LOCATION_SELECT = `
  SELECT id::int AS "id", warehouse_id::int AS "warehouseId", code, name,
         sort_order AS "sortOrder", is_active AS "isActive"
  FROM locations
`

export async function listLocations(
  db: Database,
  warehouseId: number,
  filter: { isActive?: boolean }
): Promise<LocationRow[]> {
  return db.query<LocationRow>(
    `${LOCATION_SELECT}
     WHERE warehouse_id = $1 AND ($2::boolean IS NULL OR is_active = $2)
     ORDER BY sort_order, code`,
    [warehouseId, filter.isActive ?? null]
  )
}

export async function findLocation(db: Database, id: number): Promise<LocationRow | undefined> {
  return (await db.query<LocationRow>(`${LOCATION_SELECT} WHERE id = $1`, [id]))[0]
}

export async function insertLocation(
  client: Client,
  warehouseId: number,
  input: { code: string; name: string; sortOrder: number }
): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    'INSERT INTO locations (warehouse_id, code, name, sort_order) VALUES ($1, $2, $3, $4) RETURNING id::int AS "id"',
    [warehouseId, input.code, input.name, input.sortOrder]
  )
  return rows[0]!.id
}

export async function updateLocationRow(
  client: Client,
  id: number,
  patch: { name?: string; sortOrder?: number; isActive?: boolean }
): Promise<void> {
  await client.query(
    `UPDATE locations SET
       name       = coalesce($2, name),
       sort_order = coalesce($3, sort_order),
       is_active  = coalesce($4, is_active)
     WHERE id = $1`,
    [id, patch.name ?? null, patch.sortOrder ?? null, patch.isActive ?? null]
  )
}

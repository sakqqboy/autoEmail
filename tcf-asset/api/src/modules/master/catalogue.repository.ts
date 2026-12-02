/**
 * Categories, units, items, the units each item is counted in, its barcodes,
 * and what each store wants to keep of it.
 *
 * The item query is the one to read first. An item is not one row: it is a row
 * plus its units plus its barcodes, and optionally the balance in one store.
 * They are gathered in the query with `jsonb_agg` rather than in three round
 * trips per item, because the catalogue screen lists twenty at a time and
 * three hundred queries to draw one page is how a screen becomes slow enough
 * for people to stop using it.
 */
import type { Client, Database } from '../../db/pool.ts'
import { likePattern, orderBy } from '../../common/list.ts'

export interface CategoryRow {
  id: number
  code: string
  name: string
  parentId: number | null
  isActive: boolean
}

export interface UnitRow {
  id: number
  code: string
  name: string
  isActive: boolean
}

export interface ItemRow {
  id: number
  code: string
  nameEn: string | null
  nameTh: string | null
  category: CategoryRow
  baseUnit: { id: number; code: string; name: string }
  itemType: 'CONSUMABLE' | 'ASSET'
  isShareable: boolean
  spec: string | null
  remark: string | null
  isActive: boolean
  units: { unit: { id: number; code: string; name: string }; factorToBase: number }[]
  barcodes: { barcode: string; unitId: number }[]
  stock?: { warehouseId: number; onHand: number; reorderPoint: number; belowReorderPoint: boolean }
  createdAt: string
  updatedAt: string
}

export interface WarehouseSettingRow {
  itemId: number
  warehouse: { id: number; code: string; name: string; departmentId: number }
  reorderPoint: number
  maxQty: number | null
  defaultLocation: { id: number; code: string; name: string } | null
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

// ── categories ────────────────────────────────────────────────────────────

const CATEGORY_SELECT = `
  SELECT id::int AS "id", code, name, parent_id::int AS "parentId", is_active AS "isActive"
  FROM item_categories
`

export async function listCategories(db: Database, filter: { isActive?: boolean }): Promise<CategoryRow[]> {
  return db.query<CategoryRow>(
    `${CATEGORY_SELECT} WHERE ($1::boolean IS NULL OR is_active = $1) ORDER BY code`,
    [filter.isActive ?? null]
  )
}

export async function findCategory(db: Database, id: number): Promise<CategoryRow | undefined> {
  return (await db.query<CategoryRow>(`${CATEGORY_SELECT} WHERE id = $1`, [id]))[0]
}

export async function insertCategory(
  client: Client,
  input: { code: string; name: string; parentId?: number | null }
): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    'INSERT INTO item_categories (code, name, parent_id) VALUES ($1, $2, $3) RETURNING id::int AS "id"',
    [input.code, input.name, input.parentId ?? null]
  )
  return rows[0]!.id
}

export async function updateCategoryRow(
  client: Client,
  id: number,
  patch: { name?: string; parentId?: number | null; isActive?: boolean }
): Promise<void> {
  await client.query(
    `UPDATE item_categories SET
       name      = coalesce($2, name),
       parent_id = CASE WHEN $3 THEN $4 ELSE parent_id END,
       is_active = coalesce($5, is_active)
     WHERE id = $1`,
    [id, patch.name ?? null, 'parentId' in patch, patch.parentId ?? null, patch.isActive ?? null]
  )
}

export async function deleteCategoryRow(client: Client, id: number): Promise<void> {
  await client.query('DELETE FROM item_categories WHERE id = $1', [id])
}

export async function categoryIsUsed(db: Database, id: number): Promise<{ items: number; children: number }> {
  const row = await db.one<{ items: string; children: string }>(
    `SELECT (SELECT count(*) FROM items WHERE category_id = $1) AS items,
            (SELECT count(*) FROM item_categories WHERE parent_id = $1) AS children`,
    [id]
  )
  return { items: Number(row?.items ?? 0), children: Number(row?.children ?? 0) }
}

// ── units ─────────────────────────────────────────────────────────────────

const UNIT_SELECT = 'SELECT id::int AS "id", code, name, is_active AS "isActive" FROM units'

export async function listUnits(db: Database, filter: { isActive?: boolean }): Promise<UnitRow[]> {
  return db.query<UnitRow>(`${UNIT_SELECT} WHERE ($1::boolean IS NULL OR is_active = $1) ORDER BY code`, [
    filter.isActive ?? null
  ])
}

export async function findUnit(db: Database, id: number): Promise<UnitRow | undefined> {
  return (await db.query<UnitRow>(`${UNIT_SELECT} WHERE id = $1`, [id]))[0]
}

export async function insertUnit(client: Client, input: { code: string; name: string }): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    'INSERT INTO units (code, name) VALUES ($1, $2) RETURNING id::int AS "id"',
    [input.code, input.name]
  )
  return rows[0]!.id
}

export async function updateUnitRow(
  client: Client,
  id: number,
  patch: { name?: string; isActive?: boolean }
): Promise<void> {
  await client.query('UPDATE units SET name = coalesce($2, name), is_active = coalesce($3, is_active) WHERE id = $1', [
    id,
    patch.name ?? null,
    patch.isActive ?? null
  ])
}

export async function deleteUnitRow(client: Client, id: number): Promise<void> {
  await client.query('DELETE FROM units WHERE id = $1', [id])
}

export async function unitIsUsed(db: Database, id: number): Promise<number> {
  const row = await db.one<{ count: string }>('SELECT count(*) FROM item_units WHERE unit_id = $1', [id])
  return Number(row?.count ?? 0)
}

// ── items ─────────────────────────────────────────────────────────────────

const ITEM_SELECT = `
  SELECT i.id::int AS "id", i.code, i.name_en AS "nameEn", i.name_th AS "nameTh",
         i.item_type AS "itemType", i.is_shareable AS "isShareable", i.spec, i.remark, i.is_active AS "isActive",
         ${UTC('i.created_at')} AS "createdAt", ${UTC('i.updated_at')} AS "updatedAt",
         jsonb_build_object('id', c.id::int, 'code', c.code, 'name', c.name,
                            'parentId', c.parent_id::int, 'isActive', c.is_active) AS "category",
         jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name) AS "baseUnit",
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'unit', jsonb_build_object('id', u.id::int, 'code', u.code, 'name', u.name),
                    'factorToBase', iu.factor_to_base::float8)
                  ORDER BY iu.factor_to_base)
           FROM item_units iu JOIN units u ON u.id = iu.unit_id
           WHERE iu.item_id = i.id), '[]'::jsonb) AS "units",
         coalesce((
           SELECT jsonb_agg(jsonb_build_object('barcode', b.barcode, 'unitId', b.unit_id::int) ORDER BY b.barcode)
           FROM item_barcodes b WHERE b.item_id = i.id), '[]'::jsonb) AS "barcodes",
         CASE WHEN $1::bigint IS NULL THEN NULL ELSE jsonb_build_object(
           'warehouseId', $1::int,
           'onHand', coalesce((SELECT sum(sb.qty) FROM stock_balances sb
                               WHERE sb.item_id = i.id AND sb.warehouse_id = $1), 0)::float8,
           'reorderPoint', coalesce(iws.reorder_point, 0)::float8,
           'belowReorderPoint', coalesce((SELECT sum(sb.qty) FROM stock_balances sb
                               WHERE sb.item_id = i.id AND sb.warehouse_id = $1), 0) <= coalesce(iws.reorder_point, 0)
         ) END AS "stock"
  FROM items i
  JOIN item_categories c ON c.id = i.category_id
  JOIN units bu ON bu.id = i.base_unit_id
  LEFT JOIN item_warehouse_settings iws ON iws.item_id = i.id AND iws.warehouse_id = $1::bigint
`

export interface ItemFilter {
  q?: string
  categoryId?: number
  warehouseId?: number
  shareableOnly?: boolean
  itemType?: 'CONSUMABLE' | 'ASSET'
  isActive?: boolean
  page: number
  pageSize: number
  sort?: string
}

const ITEM_SORT = {
  code: 'i.code',
  nameEn: 'i.name_en',
  nameTh: 'i.name_th',
  category: 'c.code',
  updatedAt: 'i.updated_at'
}

export async function listItems(db: Database, filter: ItemFilter): Promise<{ rows: ItemRow[]; total: number }> {
  const where = `
    -- $1 is the warehouse the SELECT reads balances for. It is named here too,
    -- so the count below — which shares this text — can be given the same
    -- parameters and still knows the type of every one of them.
    WHERE ($1::bigint IS NULL OR true)
      AND ($2::text IS NULL OR i.code ILIKE $2 OR i.name_en ILIKE $2 OR i.name_th ILIKE $2)
      AND ($3::bigint IS NULL OR i.category_id = $3)
      AND ($4::boolean IS NOT TRUE OR i.is_shareable)
      AND ($5::text IS NULL OR i.item_type = $5)
      AND ($6::boolean IS NULL OR i.is_active = $6)
  `
  const params = [
    filter.warehouseId ?? null,
    filter.q ? likePattern(filter.q) : null,
    filter.categoryId ?? null,
    filter.shareableOnly ?? null,
    filter.itemType ?? null,
    filter.isActive ?? null
  ]
  const total = await db.one<{ count: string }>(
    `SELECT count(*) FROM items i JOIN item_categories c ON c.id = i.category_id ${where}`,
    params
  )
  const rows = await db.query<ItemRow>(
    `${ITEM_SELECT} ${where} ORDER BY ${orderBy(filter.sort, ITEM_SORT, 'i.code')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

export async function findItem(db: Database, id: number, warehouseId?: number): Promise<ItemRow | undefined> {
  return (await db.query<ItemRow>(`${ITEM_SELECT} WHERE i.id = $2`, [warehouseId ?? null, id]))[0]
}

export interface ItemInsert {
  code: string
  nameEn?: string | null
  nameTh?: string | null
  categoryId: number
  baseUnitId: number
  itemType: 'CONSUMABLE' | 'ASSET'
  isShareable: boolean
  spec?: string | null
  remark?: string | null
}

export async function insertItem(client: Client, input: ItemInsert): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO items (code, name_en, name_th, category_id, base_unit_id, item_type, is_shareable, spec, remark)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id::int AS "id"`,
    [
      input.code,
      input.nameEn ?? null,
      input.nameTh ?? null,
      input.categoryId,
      input.baseUnitId,
      input.itemType,
      input.isShareable,
      input.spec ?? null,
      input.remark ?? null
    ]
  )
  return rows[0]!.id
}

export async function updateItemRow(
  client: Client,
  id: number,
  patch: {
    nameEn?: string | null
    nameTh?: string | null
    categoryId?: number
    baseUnitId?: number
    itemType?: 'CONSUMABLE' | 'ASSET'
    isShareable?: boolean
    spec?: string | null
    remark?: string | null
    isActive?: boolean
  }
): Promise<void> {
  await client.query(
    `UPDATE items SET
       name_en      = CASE WHEN $2  THEN $3  ELSE name_en END,
       name_th      = CASE WHEN $4  THEN $5  ELSE name_th END,
       category_id  = coalesce($6, category_id),
       base_unit_id = coalesce($7, base_unit_id),
       item_type    = coalesce($8, item_type),
       is_shareable = coalesce($9, is_shareable),
       spec         = CASE WHEN $10 THEN $11 ELSE spec END,
       remark       = CASE WHEN $12 THEN $13 ELSE remark END,
       is_active    = coalesce($14, is_active)
     WHERE id = $1`,
    [
      id,
      'nameEn' in patch, patch.nameEn ?? null,
      'nameTh' in patch, patch.nameTh ?? null,
      patch.categoryId ?? null,
      patch.baseUnitId ?? null,
      patch.itemType ?? null,
      patch.isShareable ?? null,
      'spec' in patch, patch.spec ?? null,
      'remark' in patch, patch.remark ?? null,
      patch.isActive ?? null
    ]
  )
}

/** The item's units, replaced wholesale. The base unit is written first, at factor 1. */
export async function replaceUnits(
  client: Client,
  itemId: number,
  baseUnitId: number,
  units: { unitId: number; factorToBase: number }[]
): Promise<void> {
  const wanted = [{ unitId: baseUnitId, factorToBase: 1 }, ...units.filter((unit) => unit.unitId !== baseUnitId)]
  await client.query('DELETE FROM item_units WHERE item_id = $1 AND NOT (unit_id = ANY ($2::bigint[]))', [
    itemId,
    wanted.map((unit) => unit.unitId)
  ])
  for (const unit of wanted) {
    await client.query(
      `INSERT INTO item_units (item_id, unit_id, factor_to_base) VALUES ($1, $2, $3)
       ON CONFLICT (item_id, unit_id) DO UPDATE SET factor_to_base = excluded.factor_to_base`,
      [itemId, unit.unitId, unit.factorToBase]
    )
  }
}

export async function insertBarcode(client: Client, itemId: number, barcode: string, unitId: number): Promise<void> {
  await client.query('INSERT INTO item_barcodes (barcode, item_id, unit_id) VALUES ($1, $2, $3)', [
    barcode,
    itemId,
    unitId
  ])
}

export async function deleteBarcode(client: Client, itemId: number, barcode: string): Promise<number> {
  const { rowCount } = await client.query('DELETE FROM item_barcodes WHERE item_id = $1 AND barcode = $2', [
    itemId,
    barcode
  ])
  return rowCount ?? 0
}

export async function findItemIdByBarcode(
  db: Database,
  barcode: string
): Promise<{ itemId: number; unitId: number } | undefined> {
  return (
    await db.query<{ itemId: number; unitId: number }>(
      'SELECT item_id::int AS "itemId", unit_id::int AS "unitId" FROM item_barcodes WHERE barcode = $1',
      [barcode]
    )
  )[0]
}

// ── what a store keeps of an item ─────────────────────────────────────────

const SETTING_SELECT = `
  SELECT s.item_id::int AS "itemId", s.reorder_point::float8 AS "reorderPoint", s.max_qty::float8 AS "maxQty",
         jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) AS "warehouse",
         CASE WHEN l.id IS NULL THEN NULL ELSE
           jsonb_build_object('id', l.id::int, 'code', l.code, 'name', l.name) END AS "defaultLocation"
  FROM item_warehouse_settings s
  JOIN warehouses w ON w.id = s.warehouse_id
  LEFT JOIN locations l ON l.id = s.default_location_id
`

export async function listWarehouseSettings(db: Database, itemId: number): Promise<WarehouseSettingRow[]> {
  return db.query<WarehouseSettingRow>(`${SETTING_SELECT} WHERE s.item_id = $1 ORDER BY w.code`, [itemId])
}

export async function findWarehouseSetting(
  db: Database,
  itemId: number,
  warehouseId: number
): Promise<WarehouseSettingRow | undefined> {
  return (await db.query<WarehouseSettingRow>(`${SETTING_SELECT} WHERE s.item_id = $1 AND s.warehouse_id = $2`, [
    itemId,
    warehouseId
  ]))[0]
}

export async function upsertWarehouseSetting(
  client: Client,
  itemId: number,
  warehouseId: number,
  input: { reorderPoint: number; maxQty?: number | null; defaultLocationId?: number | null }
): Promise<void> {
  await client.query(
    `INSERT INTO item_warehouse_settings (item_id, warehouse_id, reorder_point, max_qty, default_location_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (item_id, warehouse_id) DO UPDATE SET
       reorder_point       = excluded.reorder_point,
       max_qty             = excluded.max_qty,
       default_location_id = excluded.default_location_id`,
    [itemId, warehouseId, input.reorderPoint, input.maxQty ?? null, input.defaultLocationId ?? null]
  )
}

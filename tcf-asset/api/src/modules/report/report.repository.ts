import type { Database } from '../../db/pool.ts'

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`
const ITEM = (alias = 'i'): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'code', ${alias}.code, 'nameEn', ${alias}.name_en,
    'nameTh', ${alias}.name_th, 'itemType', ${alias}.item_type,
    'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name))`
const WAREHOUSE = (alias = 'w'): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'code', ${alias}.code, 'name', ${alias}.name,
    'departmentId', ${alias}.department_id::int)`
const DEPARTMENT = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'code', ${alias}.code, 'nameEn', ${alias}.name_en)`
const USER = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'displayName', ${alias}.display_name, 'employeeCode', ${alias}.employee_code)`

export interface DateRange { from?: string; to?: string }

export async function stockCard(db: Database, itemId: number, warehouseId: number, range: DateRange): Promise<Record<string, unknown> | undefined> {
  const header = await db.one<Record<string, unknown>>(
    `SELECT ${ITEM()} AS item, ${WAREHOUSE()} AS warehouse
     FROM items i JOIN units bu ON bu.id = i.base_unit_id
     JOIN warehouses w ON w.id = $2 WHERE i.id = $1`,
    [itemId, warehouseId]
  )
  if (!header) return undefined
  const totals = await db.one<{ opening: number; closing: number }>(
    `SELECT coalesce(sum(qty_change) FILTER (WHERE $3::date IS NULL OR posting_date < $3), 0)::float8 AS opening,
            coalesce(sum(qty_change) FILTER (WHERE $4::date IS NULL OR posting_date <= $4), 0)::float8 AS closing
     FROM stock_ledger WHERE item_id = $1 AND warehouse_id = $2`,
    [itemId, warehouseId, range.from ?? null, range.to ?? null]
  )
  const entries = await movement(db, { warehouseId, itemId, ...range })
  return {
    ...header,
    from: range.from ?? null,
    to: range.to ?? null,
    openingBalance: totals?.opening ?? 0,
    closingBalance: totals?.closing ?? 0,
    entries
  }
}

export interface MovementFilter extends DateRange {
  warehouseId: number
  itemId?: number
  docType?: string
}

export async function movement(db: Database, filter: MovementFilter): Promise<Record<string, unknown>[]> {
  return db.query(
    `SELECT e.id::int AS "id", ${UTC('e.entry_at')} AS "entryAt", e.posting_date::text AS "postingDate",
            ${ITEM()} AS item, ${WAREHOUSE()} AS warehouse,
            jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name) AS location,
            e.qty_change::float8 AS "qtyChange", e.balance_after::float8 AS "balanceAfter",
            e.movement_type AS "movementType",
            jsonb_build_object('id', d.id::int, 'docNo', d.doc_no, 'docType', d.doc_type) AS document,
            CASE WHEN cd.id IS NULL THEN NULL ELSE ${DEPARTMENT('cd')} END AS "counterpartyDepartment",
            ${USER('cu')} AS "createdBy", e.reversal_of_id::int AS "reversalOfId"
     FROM stock_ledger e
     JOIN stock_documents d ON d.id = e.document_id
     JOIN items i ON i.id = e.item_id JOIN units bu ON bu.id = i.base_unit_id
     JOIN warehouses w ON w.id = e.warehouse_id JOIN locations lo ON lo.id = e.location_id
     JOIN users cu ON cu.id = e.created_by LEFT JOIN departments cd ON cd.id = e.counterparty_department_id
     WHERE e.warehouse_id = $1
       AND ($2::bigint IS NULL OR e.item_id = $2)
       AND ($3::text IS NULL OR d.doc_type = $3)
       AND ($4::date IS NULL OR e.posting_date >= $4)
       AND ($5::date IS NULL OR e.posting_date <= $5)
     ORDER BY e.posting_date, e.entry_at, e.id`,
    [filter.warehouseId, filter.itemId ?? null, filter.docType ?? null, filter.from ?? null, filter.to ?? null]
  )
}

export async function balance(db: Database, warehouseId: number, asOf: string): Promise<Record<string, unknown>[]> {
  return db.query(
    `SELECT ${ITEM()} AS item,
            jsonb_build_object('id', c.id::int, 'code', c.code, 'name', c.name,
              'parentId', c.parent_id::int, 'isActive', c.is_active) AS category,
            ${WAREHOUSE()} AS warehouse,
            jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name) AS location,
            sum(e.qty_change)::float8 AS qty, iws.reorder_point::float8 AS "reorderPoint",
            (sum(e.qty_change) <= coalesce(iws.reorder_point, 0)) AS "belowReorderPoint"
     FROM stock_ledger e
     JOIN items i ON i.id = e.item_id JOIN units bu ON bu.id = i.base_unit_id
     JOIN item_categories c ON c.id = i.category_id
     JOIN warehouses w ON w.id = e.warehouse_id JOIN locations lo ON lo.id = e.location_id
     LEFT JOIN item_warehouse_settings iws ON iws.item_id = i.id AND iws.warehouse_id = e.warehouse_id
     WHERE e.warehouse_id = $1 AND e.posting_date <= $2
     GROUP BY i.id, bu.id, c.id, w.id, lo.id, iws.reorder_point
     HAVING sum(e.qty_change) <> 0
     ORDER BY i.code, lo.sort_order, lo.code`,
    [warehouseId, asOf]
  )
}

export async function lowStock(db: Database, warehouseIds: number[] | null): Promise<Record<string, unknown>[]> {
  return db.query(
    `SELECT ${ITEM()} AS item,
            jsonb_build_object('id', c.id::int, 'code', c.code, 'name', c.name,
              'parentId', c.parent_id::int, 'isActive', c.is_active) AS category,
            ${WAREHOUSE()} AS warehouse, NULL::jsonb AS location,
            coalesce(sum(b.qty), 0)::float8 AS qty, s.reorder_point::float8 AS "reorderPoint", true AS "belowReorderPoint"
     FROM item_warehouse_settings s
     JOIN items i ON i.id = s.item_id JOIN units bu ON bu.id = i.base_unit_id
     JOIN item_categories c ON c.id = i.category_id JOIN warehouses w ON w.id = s.warehouse_id
     LEFT JOIN stock_balances b ON b.item_id = s.item_id AND b.warehouse_id = s.warehouse_id
     WHERE s.reorder_point > 0 AND ($1::bigint[] IS NULL OR s.warehouse_id = ANY ($1))
     GROUP BY i.id, bu.id, c.id, w.id, s.reorder_point
     HAVING coalesce(sum(b.qty), 0) <= s.reorder_point
     ORDER BY coalesce(sum(b.qty), 0) / nullif(s.reorder_point, 0), i.code`,
    [warehouseIds]
  )
}

export async function countAccuracy(db: Database, warehouseIds: number[] | null, year?: number): Promise<Record<string, unknown>[]> {
  return db.query(
    `SELECT jsonb_build_object('id', s.id::int, 'docNo', s.doc_no, 'docType', 'COUNT') AS session,
            ${WAREHOUSE()} AS warehouse, concat(s.period_year, '-', lpad(s.period_month::text, 2, '0')) AS period,
            s.lines_total AS "linesTotal", s.lines_matched AS "linesMatched", s.accuracy_rate::float8 AS "accuracyRate",
            ${UTC('s.closed_at')} AS "closedAt"
     FROM count_sessions s JOIN warehouses w ON w.id = s.warehouse_id
     WHERE s.status = 'CLOSED' AND ($1::bigint[] IS NULL OR s.warehouse_id = ANY ($1))
       AND ($2::int IS NULL OR s.period_year = $2)
     ORDER BY s.period_year DESC, s.period_month DESC, w.code`,
    [warehouseIds, year ?? null]
  )
}

export async function crossDepartment(db: Database, departmentIds: number[] | null, range: DateRange & { departmentId?: number }): Promise<Record<string, unknown>[]> {
  return db.query(
    `SELECT jsonb_build_object('id', r.id::int, 'docNo', r.doc_no, 'docType', 'REQUISITION') AS requisition,
            r.status, ${DEPARTMENT('rd')} AS "requesterDepartment", ${DEPARTMENT('od')} AS "ownerDepartment",
            ${ITEM()} AS item, jsonb_build_object('id', u.id::int, 'code', u.code, 'name', u.name) AS unit,
            l.qty_requested::float8 AS "qtyRequested", l.qty_approved::float8 AS "qtyApproved",
            l.qty_issued::float8 AS "qtyIssued",
            CASE WHEN au.id IS NULL THEN NULL ELSE ${USER('au')} END AS "approvedBy",
            ${UTC('a.acted_at')} AS "approvedAt"
     FROM requisitions r JOIN requisition_lines l ON l.requisition_id = r.id
     JOIN departments rd ON rd.id = r.requester_department_id
     JOIN warehouses w ON w.id = r.source_warehouse_id JOIN departments od ON od.id = w.department_id
     JOIN items i ON i.id = l.item_id JOIN units bu ON bu.id = i.base_unit_id JOIN units u ON u.id = l.unit_id
     LEFT JOIN requisition_approvals a ON a.requisition_id = r.id AND a.step = 'OWNER_DEPARTMENT' AND a.action = 'APPROVE'
     LEFT JOIN users au ON au.id = a.approver_id
     WHERE r.is_cross_department
       AND ($1::bigint[] IS NULL OR r.requester_department_id = ANY ($1) OR w.department_id = ANY ($1))
       AND ($2::bigint IS NULL OR r.requester_department_id = $2 OR w.department_id = $2)
       AND ($3::date IS NULL OR r.created_at::date >= $3) AND ($4::date IS NULL OR r.created_at::date <= $4)
     ORDER BY r.created_at DESC, r.id DESC, l.line_no`,
    [departmentIds, range.departmentId ?? null, range.from ?? null, range.to ?? null]
  )
}

/**
 * Stock documents, their lines, the ledger and what it leaves behind.
 *
 * The important thing to know before reading any of it: **the database moves
 * the stock, not this file.** Inserting a row into `stock_ledger` is the only
 * way a balance changes (migration 006). That trigger derives what it can from
 * the document, refuses what the rules refuse — a negative balance, a frozen
 * store, a closed month, a line posted twice — and writes `balance_after` and
 * `stock_balances` in the same statement.
 *
 * So the queries here are deliberately dumb. They insert a document, they
 * insert lines, they insert ledger rows, and they read things back. Every
 * refusal in the system belongs either to `stock.service.ts`, which turns it
 * into a sentence first, or to the database, which has the final word.
 */
import type { Client, Database } from '../../db/pool.ts'
import { likePattern, orderBy } from '../../common/list.ts'

export type DocType = 'RECEIVE' | 'ISSUE' | 'TRANSFER' | 'RETURN' | 'ADJUST' | 'SCRAP'
export type DocStatus = 'DRAFT' | 'WAITING_APPROVAL' | 'APPROVED' | 'IN_TRANSIT' | 'POSTED' | 'CANCELLED'
export type MovementType =
  | 'RECEIPT'
  | 'ISSUE'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'RETURN'
  | 'ADJUST_IN'
  | 'ADJUST_OUT'
  | 'SCRAP'

export interface DocumentRow {
  id: number
  docNo: string
  docType: DocType
  status: DocStatus
  warehouse: { id: number; code: string; name: string; departmentId: number }
  toWarehouse: { id: number; code: string; name: string; departmentId: number } | null
  postingDate: string | null
  reasonCode: string | null
  lineCount: number
  createdBy: { id: number; displayName: string; employeeCode: string | null }
  createdAt: string
  postedAt: string | null
  rowVersion: number
}

export interface LineRow {
  id: number
  lineNo: number
  itemId: number
  itemType: 'CONSUMABLE' | 'ASSET'
  unitId: number
  qty: number
  factorToBase: number
  qtyBase: number
  locationId: number
  toLocationId: number | null
  adjustSign: number | null
  refLineId: number | null
  assetUnitIds: number[]
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

const WAREHOUSE_JSON = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'code', ${alias}.code, 'name', ${alias}.name, 'departmentId', ${alias}.department_id::int)`

const USER_JSON = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'displayName', ${alias}.display_name, 'employeeCode', ${alias}.employee_code)`

const DOCUMENT_SELECT = `
  SELECT d.id::int AS "id", d.doc_no AS "docNo", d.doc_type AS "docType", d.status,
         d.posting_date::text AS "postingDate", d.reason_code AS "reasonCode", d.row_version AS "rowVersion",
         ${UTC('d.created_at')} AS "createdAt", ${UTC('d.posted_at')} AS "postedAt",
         (SELECT count(*)::int FROM stock_document_lines l WHERE l.document_id = d.id) AS "lineCount",
         ${WAREHOUSE_JSON('w')} AS "warehouse",
         CASE WHEN tw.id IS NULL THEN NULL ELSE ${WAREHOUSE_JSON('tw')} END AS "toWarehouse",
         ${USER_JSON('cu')} AS "createdBy"
  FROM stock_documents d
  JOIN warehouses w ON w.id = d.warehouse_id
  LEFT JOIN warehouses tw ON tw.id = d.to_warehouse_id
  JOIN users cu ON cu.id = d.created_by
`

export interface DocumentFilter {
  type?: DocType
  status?: DocStatus
  warehouseId?: number
  incoming?: boolean
  from?: string
  to?: string
  page: number
  pageSize: number
  sort?: string
}

const DOCUMENT_SORT = { createdAt: 'd.created_at', postedAt: 'd.posted_at', docNo: 'd.doc_no' }

export async function listDocuments(
  db: Database,
  filter: DocumentFilter,
  visibleWarehouseIds: number[] | null
): Promise<{ rows: DocumentRow[]; total: number }> {
  const where = `
    WHERE ($1::text IS NULL OR d.doc_type = $1)
      AND ($2::text IS NULL OR d.status = $2)
      AND ($3::bigint IS NULL
           OR ($4::boolean IS TRUE AND d.to_warehouse_id = $3)
           OR ($4::boolean IS NOT TRUE AND d.warehouse_id = $3))
      AND ($5::date IS NULL OR coalesce(d.posting_date, d.created_at::date) >= $5)
      AND ($6::date IS NULL OR coalesce(d.posting_date, d.created_at::date) <= $6)
      AND ($7::bigint[] IS NULL
           OR d.warehouse_id = ANY ($7) OR d.to_warehouse_id = ANY ($7))
  `
  const params = [
    filter.type ?? null,
    filter.status ?? null,
    filter.warehouseId ?? null,
    filter.incoming ?? null,
    filter.from ?? null,
    filter.to ?? null,
    visibleWarehouseIds
  ]
  const total = await db.one<{ count: string }>(`SELECT count(*) FROM stock_documents d ${where}`, params)
  const rows = await db.query<DocumentRow>(
    `${DOCUMENT_SELECT} ${where} ORDER BY ${orderBy(filter.sort, DOCUMENT_SORT, 'd.created_at DESC')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

/** The whole document as the contract shapes it, lines and pieces included. */
export async function findDocument(db: Database, id: number): Promise<Record<string, unknown> | undefined> {
  return db.one(
    `SELECT d.id::int AS "id", d.doc_no AS "docNo", d.doc_type AS "docType", d.status,
            d.posting_date::text AS "postingDate", d.reason_code AS "reasonCode", d.remark,
            d.row_version AS "rowVersion", d.cancel_reason AS "cancelReason",
            ${UTC('d.created_at')} AS "createdAt", ${UTC('d.posted_at')} AS "postedAt",
            ${UTC('d.submitted_at')} AS "submittedAt", ${UTC('d.approved_at')} AS "approvedAt",
            ${UTC('d.received_at')} AS "receivedAt", ${UTC('d.cancelled_at')} AS "cancelledAt",
            (SELECT count(*)::int FROM stock_document_lines l WHERE l.document_id = d.id) AS "lineCount",
            ${WAREHOUSE_JSON('w')} AS "warehouse",
            CASE WHEN tw.id IS NULL THEN NULL ELSE ${WAREHOUSE_JSON('tw')} END AS "toWarehouse",
            ${USER_JSON('cu')} AS "createdBy",
            CASE WHEN au.id IS NULL THEN NULL ELSE ${USER_JSON('au')} END AS "approvedBy",
            CASE WHEN pu.id IS NULL THEN NULL ELSE ${USER_JSON('pu')} END AS "postedBy",
            CASE WHEN ru.id IS NULL THEN NULL ELSE ${USER_JSON('ru')} END AS "receivedBy",
            CASE WHEN xu.id IS NULL THEN NULL ELSE ${USER_JSON('xu')} END AS "cancelledBy",
            CASE WHEN rd.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', rd.id::int, 'docNo', rd.doc_no, 'docType', rd.doc_type) END AS "refDocument",
            CASE WHEN ro.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', ro.id::int, 'docNo', ro.doc_no, 'docType', ro.doc_type) END AS "reversalOf",
            CASE WHEN rb.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', rb.id::int, 'docNo', rb.doc_no, 'docType', rb.doc_type) END AS "reversedBy",
            CASE WHEN cd.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', cd.id::int, 'code', cd.code, 'nameEn', cd.name_en) END AS "counterpartyDepartment",
            CASE WHEN rq.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', rq.id::int, 'docNo', rq.doc_no) END AS "requisition",
            NULL::jsonb AS "countSession",
            coalesce((
              SELECT jsonb_agg(line ORDER BY (line ->> 'lineNo')::int) FROM (
                SELECT jsonb_build_object(
                  'id', l.id::int, 'lineNo', l.line_no,
                  'item', jsonb_build_object('id', i.id::int, 'code', i.code, 'nameEn', i.name_en, 'nameTh', i.name_th,
                            'itemType', i.item_type,
                            'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name)),
                  'unit', jsonb_build_object('id', u.id::int, 'code', u.code, 'name', u.name),
                  'qty', l.qty::float8, 'factorToBase', l.factor_to_base::float8, 'qtyBase', l.qty_base::float8,
                  'location', jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name),
                  'toLocation', CASE WHEN tl.id IS NULL THEN NULL ELSE
                    jsonb_build_object('id', tl.id::int, 'code', tl.code, 'name', tl.name) END,
                  'adjustSign', l.adjust_sign, 'unitCost', l.unit_cost::float8,
                  'refLineId', l.ref_line_id::int, 'requisitionLineId', l.requisition_line_id::int, 'remark', l.remark,
                  'assetUnits', coalesce((
                    SELECT jsonb_agg(jsonb_build_object('id', a.id::int, 'assetTag', a.asset_tag,
                                                        'serialNo', a.serial_no, 'status', a.status) ORDER BY a.asset_tag)
                    FROM stock_document_line_serials s JOIN asset_units a ON a.id = s.asset_unit_id
                    WHERE s.line_id = l.id), '[]'::jsonb)
                ) AS line
                FROM stock_document_lines l
                JOIN items i ON i.id = l.item_id
                JOIN units bu ON bu.id = i.base_unit_id
                JOIN units u ON u.id = l.unit_id
                JOIN locations lo ON lo.id = l.location_id
                LEFT JOIN locations tl ON tl.id = l.to_location_id
                WHERE l.document_id = d.id
              ) lines), '[]'::jsonb) AS "lines"
     FROM stock_documents d
     JOIN warehouses w ON w.id = d.warehouse_id
     LEFT JOIN warehouses tw ON tw.id = d.to_warehouse_id
     JOIN users cu ON cu.id = d.created_by
     LEFT JOIN users au ON au.id = d.approved_by
     LEFT JOIN users pu ON pu.id = d.posted_by
     LEFT JOIN users ru ON ru.id = d.received_by
     LEFT JOIN users xu ON xu.id = d.cancelled_by
     LEFT JOIN stock_documents rd ON rd.id = d.ref_document_id
     LEFT JOIN stock_documents ro ON ro.id = d.reversal_of_id
     LEFT JOIN stock_documents rb ON rb.reversal_of_id = d.id
     LEFT JOIN departments cd ON cd.id = d.counterparty_department_id
     LEFT JOIN requisitions rq ON rq.id = d.requisition_id
     WHERE d.id = $1`,
    [id]
  )
}

/** The working copy a rule needs: status, type, warehouses, author, version. */
export interface DocumentFacts {
  id: number
  docNo: string
  docType: DocType
  status: DocStatus
  warehouseId: number
  toWarehouseId: number | null
  departmentId: number
  toDepartmentId: number | null
  createdBy: number
  approvedBy: number | null
  refDocumentId: number | null
  reversalOfId: number | null
  reversedById: number | null
  postingDate: string | null
  rowVersion: number
}

export async function documentFacts(db: Database, id: number): Promise<DocumentFacts | undefined> {
  return db.one<DocumentFacts>(
    `SELECT d.id::int AS "id", d.doc_no AS "docNo", d.doc_type AS "docType", d.status,
            d.warehouse_id::int AS "warehouseId", d.to_warehouse_id::int AS "toWarehouseId",
            w.department_id::int AS "departmentId", tw.department_id::int AS "toDepartmentId",
            d.created_by::int AS "createdBy", d.approved_by::int AS "approvedBy",
            d.ref_document_id::int AS "refDocumentId", d.reversal_of_id::int AS "reversalOfId",
            (SELECT r.id::int FROM stock_documents r WHERE r.reversal_of_id = d.id) AS "reversedById",
            d.posting_date::text AS "postingDate", d.row_version AS "rowVersion"
     FROM stock_documents d
     JOIN warehouses w ON w.id = d.warehouse_id
     LEFT JOIN warehouses tw ON tw.id = d.to_warehouse_id
     WHERE d.id = $1`,
    [id]
  )
}

export async function documentLines(db: Database | Client, documentId: number): Promise<LineRow[]> {
  const sql = `
    SELECT l.id::int AS "id", l.line_no AS "lineNo", l.item_id::int AS "itemId", i.item_type AS "itemType",
           l.unit_id::int AS "unitId", l.qty::float8 AS "qty", l.factor_to_base::float8 AS "factorToBase",
           l.qty_base::float8 AS "qtyBase", l.location_id::int AS "locationId", l.to_location_id::int AS "toLocationId",
           l.adjust_sign AS "adjustSign", l.ref_line_id::int AS "refLineId",
           coalesce((SELECT array_agg(s.asset_unit_id::int ORDER BY s.asset_unit_id)
                     FROM stock_document_line_serials s WHERE s.line_id = l.id), '{}') AS "assetUnitIds"
    FROM stock_document_lines l JOIN items i ON i.id = l.item_id
    WHERE l.document_id = $1
    ORDER BY l.line_no`
  if ('transaction' in db) return db.query<LineRow>(sql, [documentId])
  return (await db.query<LineRow>(sql, [documentId])).rows
}

// ── writing ───────────────────────────────────────────────────────────────

export interface DocumentInsert {
  docType: DocType
  warehouseId: number
  toWarehouseId?: number | null
  refDocumentId?: number | null
  reversalOfId?: number | null
  counterpartyDepartmentId?: number | null
  /** ISSUE only: the requisition this hands over against. */
  requisitionId?: number | null
  /** ADJUST only: the approved count whose difference this posts. */
  countSessionId?: number | null
  reasonCode?: string | null
  remark?: string | null
  createdBy: number
}

export async function insertDocument(client: Client, input: DocumentInsert): Promise<{ id: number; docNo: string }> {
  const { rows } = await client.query<{ id: number; docNo: string }>(
    `INSERT INTO stock_documents
       (doc_no, doc_type, warehouse_id, to_warehouse_id, ref_document_id, reversal_of_id,
        counterparty_department_id, requisition_id, count_session_id, reason_code, remark, created_by)
     VALUES ('pending', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id::int AS "id", doc_no AS "docNo"`,
    [
      input.docType,
      input.warehouseId,
      input.toWarehouseId ?? null,
      input.refDocumentId ?? null,
      input.reversalOfId ?? null,
      input.counterpartyDepartmentId ?? null,
      input.requisitionId ?? null,
      input.countSessionId ?? null,
      input.reasonCode ?? null,
      input.remark ?? null,
      input.createdBy
    ]
  )
  return rows[0]!
}

export interface LineInsert {
  itemId: number
  unitId: number
  qty: number
  factorToBase: number
  locationId: number
  adjustSign?: number | null
  unitCost?: number | null
  refLineId?: number | null
  /** ISSUE against a requisition: the line it fills, in the same unit. */
  requisitionLineId?: number | null
  remark?: string | null
  assetUnitIds?: number[]
}

/** Replaces every line of a draft, numbering them from one. */
export async function replaceLines(
  client: Client,
  document: { id: number; docType: DocType; warehouseId: number; toWarehouseId: number | null },
  lines: LineInsert[]
): Promise<number[]> {
  await client.query('DELETE FROM stock_document_lines WHERE document_id = $1', [document.id])
  const ids: number[] = []
  for (const [index, line] of lines.entries()) {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO stock_document_lines
         (document_id, doc_type, warehouse_id, to_warehouse_id, line_no, item_id, unit_id, qty, factor_to_base,
          qty_base, location_id, adjust_sign, unit_cost, ref_line_id, remark, requisition_line_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, round($8::numeric * $9::numeric, 3), $10, $11, $12, $13, $14, $15)
       RETURNING id::int AS "id"`,
      [
        document.id,
        document.docType,
        document.warehouseId,
        document.toWarehouseId,
        index + 1,
        line.itemId,
        line.unitId,
        line.qty,
        line.factorToBase,
        line.locationId,
        line.adjustSign ?? null,
        line.unitCost ?? null,
        line.refLineId ?? null,
        line.remark ?? null,
        line.requisitionLineId ?? null
      ]
    )
    const lineId = rows[0]!.id
    for (const assetUnitId of line.assetUnitIds ?? []) {
      await client.query('INSERT INTO stock_document_line_serials (line_id, asset_unit_id) VALUES ($1, $2)', [
        lineId,
        assetUnitId
      ])
    }
    ids.push(lineId)
  }
  return ids
}

export async function attachAssetUnits(client: Client, lineId: number, assetUnitIds: number[]): Promise<void> {
  for (const assetUnitId of assetUnitIds) {
    await client.query('INSERT INTO stock_document_line_serials (line_id, asset_unit_id) VALUES ($1, $2)', [
      lineId,
      assetUnitId
    ])
  }
}

/**
 * Every state change goes through here, and every one of them names the
 * version it read: `row_version` is bumped by a trigger on each update, so a
 * second caller working from a stale copy changes nothing and is told so.
 */
export async function updateDocument(
  client: Client,
  id: number,
  rowVersion: number,
  set: string,
  params: unknown[]
): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE stock_documents SET ${set} WHERE id = $1 AND row_version = $2`,
    [id, rowVersion, ...params]
  )
  return rowCount === 1
}

export interface LedgerInsert {
  postingDate: string | null
  itemId: number
  warehouseId: number
  locationId: number
  qtyChange: number
  movementType: MovementType
  documentId: number
  documentLineId: number
  counterpartyDepartmentId: number | null
  unitCost: number | null
  createdBy: number
  reversalOfId?: number | null
}

/**
 * The one statement that moves stock. Everything it does not carry — the
 * balance after, the balance row itself, whether this was allowed at all — the
 * trigger in migration 006 decides.
 */
export async function insertLedger(client: Client, entry: LedgerInsert): Promise<void> {
  await client.query(
    `INSERT INTO stock_ledger
       (posting_date, item_id, warehouse_id, location_id, qty_change, balance_after, movement_type,
        document_id, document_line_id, counterparty_department_id, unit_cost, created_by, reversal_of_id)
     VALUES (coalesce($1::date, bangkok_today()), $2, $3, $4, $5, 0, $6, $7, $8, $9, $10, $11, $12)`,
    [
      entry.postingDate,
      entry.itemId,
      entry.warehouseId,
      entry.locationId,
      entry.qtyChange,
      entry.movementType,
      entry.documentId,
      entry.documentLineId,
      entry.counterpartyDepartmentId,
      entry.unitCost,
      entry.createdBy,
      entry.reversalOfId ?? null
    ]
  )
}

/** The ledger rows of the document being reversed, to point each mirror at one. */
export async function ledgerOfDocument(
  db: Database | Client,
  documentId: number
): Promise<{ id: number; lineNo: number; movementType: MovementType }[]> {
  const sql = `
    SELECT e.id::int AS "id", l.line_no AS "lineNo", e.movement_type AS "movementType"
    FROM stock_ledger e JOIN stock_document_lines l ON l.id = e.document_line_id
    WHERE e.document_id = $1 AND e.reversal_of_id IS NULL
    ORDER BY e.id`
  if ('transaction' in db) return db.query(sql, [documentId])
  return (await db.query(sql, [documentId])).rows
}

// ── tracked pieces ────────────────────────────────────────────────────────

export interface NewAssetUnit {
  assetTag: string
  serialNo?: string | null
  remark?: string | null
}

export async function createAssetUnit(
  client: Client,
  itemId: number,
  warehouseId: number,
  locationId: number,
  unit: NewAssetUnit
): Promise<number> {
  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO asset_units (item_id, asset_tag, serial_no, status, warehouse_id, location_id, remark)
     VALUES ($1, $2, $3, 'IN_STOCK', $4, $5, $6) RETURNING id::int AS "id"`,
    [itemId, unit.assetTag, unit.serialNo ?? null, warehouseId, locationId, unit.remark ?? null]
  )
  return rows[0]!.id
}

export interface AssetMove {
  status: 'IN_STOCK' | 'IN_TRANSIT' | 'ISSUED' | 'REPAIR' | 'DISPOSED'
  warehouseId?: number | null
  locationId?: number | null
  holderDepartmentId?: number | null
}

export async function moveAssetUnits(client: Client, assetUnitIds: number[], move: AssetMove): Promise<void> {
  if (assetUnitIds.length === 0) return
  await client.query(
    `UPDATE asset_units SET
       status = $2,
       warehouse_id = coalesce($3, warehouse_id),
       location_id = $4,
       holder_department_id = $5
     WHERE id = ANY ($1::bigint[])`,
    [assetUnitIds, move.status, move.warehouseId ?? null, move.locationId ?? null, move.holderDepartmentId ?? null]
  )
}

export async function assetUnitFacts(
  db: Database,
  ids: number[]
): Promise<{ id: number; itemId: number; status: string; warehouseId: number | null; assetTag: string }[]> {
  if (ids.length === 0) return []
  return db.query(
    `SELECT id::int AS "id", item_id::int AS "itemId", status, warehouse_id::int AS "warehouseId", asset_tag AS "assetTag"
     FROM asset_units WHERE id = ANY ($1::bigint[])`,
    [ids]
  )
}

// ── what is on the shelf, and how it got there ────────────────────────────

export interface BalanceFilter {
  warehouseId: number
  locationId?: number
  categoryId?: number
  q?: string
  belowReorderPoint?: boolean
  includeZero?: boolean
  shareableOnly?: boolean
  page: number
  pageSize: number
  sort?: string
}

const BALANCE_SORT = {
  itemCode: 'i.code',
  itemName: 'coalesce(i.name_en, i.name_th)',
  category: 'c.code',
  qty: 'qty',
  location: 'lo.code'
}

export async function listBalances(db: Database, filter: BalanceFilter): Promise<{ rows: unknown[]; total: number }> {
  // One row per item and location. `includeZero` brings in items the store has
  // settings for but no stock — the ones somebody meant to keep and has run
  // out of, which is exactly what a low-stock list is for.
  const source = `
    FROM (
      SELECT b.item_id, b.warehouse_id, b.location_id, b.qty
      FROM stock_balances b
      WHERE b.warehouse_id = $1 AND ($2::bigint IS NULL OR b.location_id = $2)
      UNION ALL
      SELECT s.item_id, s.warehouse_id, NULL::bigint, 0
      FROM item_warehouse_settings s
      WHERE $7::boolean IS TRUE AND s.warehouse_id = $1
        AND NOT EXISTS (SELECT 1 FROM stock_balances b
                        WHERE b.item_id = s.item_id AND b.warehouse_id = s.warehouse_id)
    ) b
    JOIN items i ON i.id = b.item_id
    JOIN item_categories c ON c.id = i.category_id
    JOIN units bu ON bu.id = i.base_unit_id
    JOIN warehouses w ON w.id = b.warehouse_id
    LEFT JOIN locations lo ON lo.id = b.location_id
    LEFT JOIN item_warehouse_settings iws ON iws.item_id = i.id AND iws.warehouse_id = b.warehouse_id
    WHERE ($3::bigint IS NULL OR i.category_id = $3)
      AND ($4::text IS NULL OR i.code ILIKE $4 OR i.name_en ILIKE $4 OR i.name_th ILIKE $4)
      AND ($5::boolean IS NOT TRUE OR b.qty <= coalesce(iws.reorder_point, 0))
      AND ($6::boolean IS NOT TRUE OR i.is_shareable)
  `
  const params = [
    filter.warehouseId,
    filter.locationId ?? null,
    filter.categoryId ?? null,
    filter.q ? likePattern(filter.q) : null,
    filter.belowReorderPoint ?? null,
    filter.shareableOnly ?? null,
    filter.includeZero ?? null
  ]
  const total = await db.one<{ count: string }>(`SELECT count(*) ${source}`, params)
  const rows = await db.query(
    `SELECT jsonb_build_object('id', i.id::int, 'code', i.code, 'nameEn', i.name_en, 'nameTh', i.name_th,
              'itemType', i.item_type,
              'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name)) AS "item",
            jsonb_build_object('id', c.id::int, 'code', c.code, 'name', c.name,
              'parentId', c.parent_id::int, 'isActive', c.is_active) AS "category",
            ${WAREHOUSE_JSON('w')} AS "warehouse",
            CASE WHEN lo.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name) END AS "location",
            b.qty::float8 AS "qty",
            iws.reorder_point::float8 AS "reorderPoint",
            (b.qty <= coalesce(iws.reorder_point, 0)) AS "belowReorderPoint"
     ${source}
     ORDER BY ${orderBy(filter.sort, BALANCE_SORT, 'i.code, lo.code')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

export interface LedgerFilter {
  warehouseId: number
  itemId?: number
  docType?: DocType
  movementType?: MovementType
  from?: string
  to?: string
  page: number
  pageSize: number
  sort?: string
}

export async function listLedger(db: Database, filter: LedgerFilter): Promise<{ rows: unknown[]; total: number }> {
  const where = `
    WHERE e.warehouse_id = $1
      AND ($2::bigint IS NULL OR e.item_id = $2)
      AND ($3::text IS NULL OR d.doc_type = $3)
      AND ($4::text IS NULL OR e.movement_type = $4)
      AND ($5::date IS NULL OR e.posting_date >= $5)
      AND ($6::date IS NULL OR e.posting_date <= $6)
  `
  const params = [
    filter.warehouseId,
    filter.itemId ?? null,
    filter.docType ?? null,
    filter.movementType ?? null,
    filter.from ?? null,
    filter.to ?? null
  ]
  const total = await db.one<{ count: string }>(
    `SELECT count(*) FROM stock_ledger e JOIN stock_documents d ON d.id = e.document_id ${where}`,
    params
  )
  const rows = await db.query(
    `SELECT e.id::int AS "id", ${UTC('e.entry_at')} AS "entryAt", e.posting_date::text AS "postingDate",
            jsonb_build_object('id', i.id::int, 'code', i.code, 'nameEn', i.name_en, 'nameTh', i.name_th,
              'itemType', i.item_type,
              'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name)) AS "item",
            ${WAREHOUSE_JSON('w')} AS "warehouse",
            jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name) AS "location",
            e.qty_change::float8 AS "qtyChange", e.balance_after::float8 AS "balanceAfter",
            e.movement_type AS "movementType",
            jsonb_build_object('id', d.id::int, 'docNo', d.doc_no, 'docType', d.doc_type) AS "document",
            CASE WHEN cd.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', cd.id::int, 'code', cd.code, 'nameEn', cd.name_en) END AS "counterpartyDepartment",
            ${USER_JSON('cu')} AS "createdBy",
            e.reversal_of_id::int AS "reversalOfId"
     FROM stock_ledger e
     JOIN stock_documents d ON d.id = e.document_id
     JOIN items i ON i.id = e.item_id
     JOIN units bu ON bu.id = i.base_unit_id
     JOIN warehouses w ON w.id = e.warehouse_id
     JOIN locations lo ON lo.id = e.location_id
     JOIN users cu ON cu.id = e.created_by
     LEFT JOIN departments cd ON cd.id = e.counterparty_department_id
     ${where}
     ORDER BY ${orderBy(filter.sort, { entryAt: 'e.entry_at', postingDate: 'e.posting_date' }, 'e.entry_at DESC, e.id DESC')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

/** What one item has on hand, per location, in one warehouse. */
export async function itemStock(db: Database, itemId: number, warehouseId: number): Promise<unknown[]> {
  return db.query(
    `SELECT jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name) AS "location",
            b.qty::float8 AS "qty"
     FROM stock_balances b JOIN locations lo ON lo.id = b.location_id
     WHERE b.item_id = $1 AND b.warehouse_id = $2 AND b.qty <> 0
     ORDER BY lo.sort_order, lo.code`,
    [itemId, warehouseId]
  )
}

/** The item's default place in a warehouse, or its MAIN, for a line that names none. */
export async function defaultLocation(db: Database, itemId: number, warehouseId: number): Promise<number | undefined> {
  const row = await db.one<{ id: number }>(
    `SELECT coalesce(
       (SELECT s.default_location_id FROM item_warehouse_settings s
        WHERE s.item_id = $1 AND s.warehouse_id = $2),
       (SELECT l.id FROM locations l WHERE l.warehouse_id = $2 AND l.code = 'MAIN'),
       (SELECT l.id FROM locations l WHERE l.warehouse_id = $2 AND l.is_active ORDER BY l.sort_order, l.id LIMIT 1)
     )::int AS "id"`,
    [itemId, warehouseId]
  )
  return row?.id ?? undefined
}

/** How much of an ISSUE line has already come back, so a RETURN cannot exceed it. */
export async function returnedSoFar(db: Database, issueLineId: number): Promise<number> {
  const row = await db.one<{ qty: string }>(
    `SELECT coalesce(sum(l.qty_base), 0) AS qty
     FROM stock_document_lines l JOIN stock_documents d ON d.id = l.document_id
     WHERE l.ref_line_id = $1 AND d.status = 'POSTED'`,
    [issueLineId]
  )
  return Number(row?.qty ?? 0)
}

export async function dashboardCounts(
  db: Database,
  warehouseId: number
): Promise<{ itemCount: number; lowStockCount: number; outOfStockCount: number; incomingTransfers: number }> {
  const row = await db.one<{
    itemCount: string
    lowStockCount: string
    outOfStockCount: string
    incomingTransfers: string
  }>(
    `SELECT
       (SELECT count(DISTINCT b.item_id) FROM stock_balances b WHERE b.warehouse_id = $1 AND b.qty > 0) AS "itemCount",
       (SELECT count(*) FROM item_warehouse_settings s
         WHERE s.warehouse_id = $1 AND s.reorder_point > 0
           AND coalesce((SELECT sum(b.qty) FROM stock_balances b
                         WHERE b.item_id = s.item_id AND b.warehouse_id = $1), 0) <= s.reorder_point) AS "lowStockCount",
       (SELECT count(*) FROM item_warehouse_settings s
         WHERE s.warehouse_id = $1
           AND coalesce((SELECT sum(b.qty) FROM stock_balances b
                         WHERE b.item_id = s.item_id AND b.warehouse_id = $1), 0) = 0) AS "outOfStockCount",
       (SELECT count(*) FROM stock_documents d
         WHERE d.to_warehouse_id = $1 AND d.status = 'IN_TRANSIT') AS "incomingTransfers"`,
    [warehouseId]
  )
  return {
    itemCount: Number(row?.itemCount ?? 0),
    lowStockCount: Number(row?.lowStockCount ?? 0),
    outOfStockCount: Number(row?.outOfStockCount ?? 0),
    incomingTransfers: Number(row?.incomingTransfers ?? 0)
  }
}

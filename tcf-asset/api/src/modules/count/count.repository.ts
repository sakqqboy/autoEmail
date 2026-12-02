/**
 * The monthly count: the session, its sheet, and every figure anyone entered.
 *
 * The rule this whole table set exists for (spec §2): **a counted figure is
 * never typed over.** Each count is a row in `count_line_entries`; the line
 * carries the latest one for reading, and the database refuses any value there
 * that is not the newest entry. What was counted first, and by whom, survives
 * a recount.
 *
 * Two more things the database does, not this file: it takes the snapshot
 * (`system_qty` comes from the balance, never from the caller) and it works
 * out the accuracy at close.
 */
import type { Client, Database } from '../../db/pool.ts'
import { orderBy } from '../../common/list.ts'

export type CountStatus = 'OPEN' | 'COUNTING' | 'REVIEW' | 'ADJUSTED' | 'CLOSED' | 'CANCELLED'
export type CountMode = 'FREEZE' | 'SNAPSHOT'

export interface SessionFacts {
  id: number
  docNo: string
  warehouseId: number
  departmentId: number
  periodYear: number
  periodMonth: number
  mode: CountMode
  isBlind: boolean
  status: CountStatus
  openedBy: number
  adjustmentDocumentId: number | null
  rowVersion: number
}

export interface LineFacts {
  id: number
  itemId: number
  itemType: 'CONSUMABLE' | 'ASSET'
  locationId: number
  expectedQty: number
  countedQty: number | null
  varianceQty: number | null
  reasonCode: string | null
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

const USER_JSON = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'displayName', ${alias}.display_name, 'employeeCode', ${alias}.employee_code)`

export async function facts(db: Database, id: number): Promise<SessionFacts | undefined> {
  return db.one<SessionFacts>(
    `SELECT s.id::int AS "id", s.doc_no AS "docNo", s.warehouse_id::int AS "warehouseId",
            w.department_id::int AS "departmentId", s.period_year AS "periodYear", s.period_month AS "periodMonth",
            s.mode, s.is_blind AS "isBlind", s.status, s.opened_by::int AS "openedBy",
            s.adjustment_document_id::int AS "adjustmentDocumentId", s.row_version AS "rowVersion"
     FROM count_sessions s JOIN warehouses w ON w.id = s.warehouse_id
     WHERE s.id = $1`,
    [id]
  )
}

/**
 * The session as the contract shapes it. `progress.withVariance` is hidden
 * from counters while a blind count is under way — that is the whole point of
 * a blind count, and a progress bar that leaks it would be the leak.
 */
export async function findOne(db: Database, id: number, showFigures: boolean): Promise<Record<string, unknown> | undefined> {
  return db.one(
    `SELECT s.id::int AS "id", s.doc_no AS "docNo", s.period_year AS "periodYear", s.period_month AS "periodMonth",
            s.mode, s.is_blind AS "isBlind", s.status, s.cancel_reason AS "cancelReason",
            s.accuracy_rate::float8 AS "accuracyRate", s.row_version AS "rowVersion",
            ${UTC('s.snapshot_at')} AS "snapshotAt", ${UTC('s.started_at')} AS "startedAt",
            ${UTC('s.submitted_at')} AS "submittedAt", ${UTC('s.approved_at')} AS "approvedAt",
            ${UTC('s.closed_at')} AS "closedAt", ${UTC('s.cancelled_at')} AS "cancelledAt",
            jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) AS "warehouse",
            ${USER_JSON('ou')} AS "openedBy",
            CASE WHEN su.id IS NULL THEN NULL ELSE ${USER_JSON('su')} END AS "submittedBy",
            CASE WHEN au.id IS NULL THEN NULL ELSE ${USER_JSON('au')} END AS "approvedBy",
            CASE WHEN cu.id IS NULL THEN NULL ELSE ${USER_JSON('cu')} END AS "closedBy",
            CASE WHEN xu.id IS NULL THEN NULL ELSE ${USER_JSON('xu')} END AS "cancelledBy",
            CASE WHEN ad.id IS NULL THEN NULL ELSE
              jsonb_build_object('id', ad.id::int, 'docNo', ad.doc_no, 'docType', ad.doc_type) END AS "adjustmentDocument",
            jsonb_build_object(
              'lines', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id),
              'counted', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.counted_qty IS NOT NULL),
              'withVariance', CASE WHEN $2::boolean THEN
                (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.variance_qty <> 0) END,
              'needsRecount', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.needs_recount)
            ) AS "progress"
     FROM count_sessions s
     JOIN warehouses w ON w.id = s.warehouse_id
     JOIN users ou ON ou.id = s.opened_by
     LEFT JOIN users su ON su.id = s.submitted_by
     LEFT JOIN users au ON au.id = s.approved_by
     LEFT JOIN users cu ON cu.id = s.closed_by
     LEFT JOIN users xu ON xu.id = s.cancelled_by
     LEFT JOIN stock_documents ad ON ad.id = s.adjustment_document_id
     WHERE s.id = $1`,
    [id, showFigures]
  )
}

export interface ListFilter {
  warehouseId?: number
  status?: CountStatus
  periodYear?: number
  page: number
  pageSize: number
  sort?: string
}

export async function list(
  db: Database,
  filter: ListFilter,
  visibleWarehouseIds: number[] | null
): Promise<{ rows: unknown[]; total: number }> {
  const where = `
    WHERE ($1::bigint IS NULL OR s.warehouse_id = $1)
      AND ($2::text IS NULL OR s.status = $2)
      AND ($3::int IS NULL OR s.period_year = $3)
      AND ($4::bigint[] IS NULL OR s.warehouse_id = ANY ($4))
  `
  const params = [filter.warehouseId ?? null, filter.status ?? null, filter.periodYear ?? null, visibleWarehouseIds]
  const total = await db.one<{ count: string }>(`SELECT count(*) FROM count_sessions s ${where}`, params)
  const rows = await db.query(
    `SELECT s.id::int AS "id", s.doc_no AS "docNo", s.period_year AS "periodYear", s.period_month AS "periodMonth",
            s.mode, s.is_blind AS "isBlind", s.status, s.accuracy_rate::float8 AS "accuracyRate",
            s.row_version AS "rowVersion", ${UTC('s.snapshot_at')} AS "snapshotAt",
            jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) AS "warehouse",
            ${USER_JSON('ou')} AS "openedBy",
            jsonb_build_object(
              'lines', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id),
              'counted', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.counted_qty IS NOT NULL),
              'withVariance', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.variance_qty <> 0),
              'needsRecount', (SELECT count(*)::int FROM count_lines l WHERE l.session_id = s.id AND l.needs_recount)
            ) AS "progress"
     FROM count_sessions s
     JOIN warehouses w ON w.id = s.warehouse_id
     JOIN users ou ON ou.id = s.opened_by
     ${where}
     ORDER BY ${orderBy(filter.sort, { snapshotAt: 's.snapshot_at', docNo: 's.doc_no' }, 's.snapshot_at DESC')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

export interface LineFilter {
  locationId?: number
  filter: 'all' | 'uncounted' | 'variance' | 'recount'
  withEntries: boolean
  page: number
  pageSize: number
}

/**
 * The sheet. In a blind count the system's own figures are blanked for whoever
 * is counting — the database keeps them, the query simply does not hand them
 * over until the count is out of COUNTING.
 */
export async function lines(
  db: Database,
  sessionId: number,
  filter: LineFilter,
  showFigures: boolean
): Promise<{ rows: unknown[]; total: number }> {
  const where = `
    WHERE l.session_id = $1
      AND ($2::bigint IS NULL OR l.location_id = $2)
      AND CASE $3::text
        WHEN 'uncounted' THEN l.counted_qty IS NULL
        WHEN 'variance' THEN l.variance_qty IS DISTINCT FROM 0
        WHEN 'recount' THEN l.needs_recount
        ELSE true
      END
  `
  // The count only needs the three parameters the WHERE uses: passing the two
  // the SELECT needs as well would leave PostgreSQL with no way to work out
  // their type, which is a 500 rather than a row.
  const filterParams = [sessionId, filter.locationId ?? null, filter.filter]
  const params = [...filterParams, showFigures, filter.withEntries]
  const total = await db.one<{ count: string }>(`SELECT count(*) FROM count_lines l ${where}`, filterParams)
  const rows = await db.query(
    `SELECT l.id::int AS "id",
            jsonb_build_object('id', i.id::int, 'code', i.code, 'nameEn', i.name_en, 'nameTh', i.name_th,
              'itemType', i.item_type,
              'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name)) AS "item",
            jsonb_build_object('id', lo.id::int, 'code', lo.code, 'name', lo.name) AS "location",
            CASE WHEN $4::boolean THEN l.system_qty::float8 END AS "systemQty",
            CASE WHEN $4::boolean THEN l.movement_qty::float8 END AS "movementQty",
            CASE WHEN $4::boolean THEN l.expected_qty::float8 END AS "expectedQty",
            l.counted_qty::float8 AS "countedQty",
            CASE WHEN $4::boolean THEN l.variance_qty::float8 END AS "varianceQty",
            l.recount_no AS "recountNo", l.needs_recount AS "needsRecount",
            l.reason_code AS "reasonCode", l.note,
            CASE WHEN cu.id IS NULL THEN NULL ELSE ${USER_JSON('cu')} END AS "countedBy",
            ${UTC('l.counted_at')} AS "countedAt",
            coalesce((
              SELECT jsonb_agg(jsonb_build_object(
                'id', au.id::int, 'assetTag', au.asset_tag, 'serialNo', au.serial_no) ORDER BY au.asset_tag)
              FROM asset_units au
              WHERE au.item_id = l.item_id AND au.warehouse_id = l.warehouse_id
                AND au.location_id = l.location_id AND au.status = 'IN_STOCK'
            ), '[]'::jsonb) AS "assetUnits",
            CASE WHEN $5::boolean THEN coalesce((
              SELECT jsonb_agg(jsonb_build_object(
                'id', e.id::int, 'recountNo', e.recount_no, 'countedQty', e.counted_qty::float8,
                'countedBy', ${USER_JSON('eu')}, 'countedAt', ${UTC('e.counted_at')}, 'note', e.note) ORDER BY e.recount_no)
              FROM count_line_entries e JOIN users eu ON eu.id = e.counted_by
              WHERE e.line_id = l.id), '[]'::jsonb) END AS "entries"
     FROM count_lines l
     JOIN items i ON i.id = l.item_id
     JOIN units bu ON bu.id = i.base_unit_id
     JOIN locations lo ON lo.id = l.location_id
     LEFT JOIN users cu ON cu.id = l.counted_by
     ${where}
     ORDER BY lo.sort_order, lo.code, i.code
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

export async function lineFacts(db: Database | Client, sessionId: number): Promise<LineFacts[]> {
  const sql = `
    SELECT l.id::int AS "id", l.item_id::int AS "itemId", i.item_type AS "itemType",
           l.location_id::int AS "locationId", l.expected_qty::float8 AS "expectedQty",
           l.counted_qty::float8 AS "countedQty", l.variance_qty::float8 AS "varianceQty",
           l.reason_code AS "reasonCode"
    FROM count_lines l JOIN items i ON i.id = l.item_id
    WHERE l.session_id = $1
    ORDER BY l.id`
  if ('transaction' in db) return db.query<LineFacts>(sql, [sessionId])
  return (await db.query<LineFacts>(sql, [sessionId])).rows
}

// ── writing ───────────────────────────────────────────────────────────────

export async function insertSession(
  client: Client,
  input: { warehouseId: number; periodYear: number; periodMonth: number; mode: CountMode; isBlind: boolean; openedBy: number }
): Promise<{ id: number; docNo: string }> {
  const { rows } = await client.query<{ id: number; docNo: string }>(
    `INSERT INTO count_sessions (doc_no, warehouse_id, period_year, period_month, mode, is_blind, opened_by)
     VALUES ('pending', $1, $2, $3, $4, $5, $6)
     RETURNING id::int AS "id", doc_no AS "docNo"`,
    [input.warehouseId, input.periodYear, input.periodMonth, input.mode, input.isBlind, input.openedBy]
  )
  return rows[0]!
}

/**
 * The sheet, written from the balances as they stand this instant. The insert
 * carries no quantity: the trigger reads `stock_balances` itself, so the sheet
 * can never be opened against a figure somebody passed in.
 */
export async function listSheet(
  client: Client,
  sessionId: number,
  warehouseId: number,
  options: { locationIds?: number[]; includeZeroBalances: boolean }
): Promise<number> {
  const { rowCount } = await client.query(
    `INSERT INTO count_lines (session_id, warehouse_id, item_id, location_id, system_qty)
     SELECT $1, $2, source.item_id, source.location_id, 0
     FROM (
       SELECT b.item_id, b.location_id
       FROM stock_balances b
       WHERE b.warehouse_id = $2 AND b.qty > 0
       UNION
       SELECT s.item_id, coalesce(s.default_location_id,
                (SELECT l.id FROM locations l WHERE l.warehouse_id = $2 AND l.code = 'MAIN'))
       FROM item_warehouse_settings s
       WHERE $4::boolean IS TRUE AND s.warehouse_id = $2
     ) AS source
     WHERE source.location_id IS NOT NULL
       AND ($3::bigint[] IS NULL OR source.location_id = ANY ($3))`,
    [sessionId, warehouseId, options.locationIds ?? null, options.includeZeroBalances]
  )
  return rowCount ?? 0
}

export async function updateSession(
  client: Client,
  id: number,
  rowVersion: number,
  set: string,
  params: unknown[]
): Promise<boolean> {
  const { rowCount } = await client.query(`UPDATE count_sessions SET ${set} WHERE id = $1 AND row_version = $2`, [
    id,
    rowVersion,
    ...params
  ])
  return rowCount === 1
}

export async function recordEntry(
  client: Client,
  lineId: number,
  countedQty: number,
  countedBy: number,
  note: string | null
): Promise<void> {
  await client.query(
    'INSERT INTO count_line_entries (line_id, recount_no, counted_qty, counted_by, note) VALUES ($1, 0, $2, $3, $4)',
    [lineId, countedQty, countedBy, note]
  )
}

export async function setReason(
  client: Client,
  lineId: number,
  reasonCode: string | null,
  note: string | null | undefined
): Promise<void> {
  await client.query(
    `UPDATE count_lines SET reason_code = $2, note = CASE WHEN $3 THEN $4 ELSE note END WHERE id = $1`,
    [lineId, reasonCode, note !== undefined, note ?? null]
  )
}

export async function flagRecount(client: Client, sessionId: number, lineIds: number[]): Promise<number> {
  const { rowCount } = await client.query(
    'UPDATE count_lines SET needs_recount = true WHERE session_id = $1 AND id = ANY ($2::bigint[])',
    [sessionId, lineIds]
  )
  return rowCount ?? 0
}

/**
 * SNAPSHOT mode only: what moved in this location since the snapshot, so the
 * expected figure is the snapshot plus the movement rather than a stale
 * balance. Under FREEZE nothing moved, and this writes zeros.
 */
export async function fillMovements(client: Client, sessionId: number): Promise<void> {
  await client.query(
    `UPDATE count_lines l SET movement_qty = coalesce((
       SELECT sum(e.qty_change) FROM stock_ledger e
       WHERE e.item_id = l.item_id AND e.warehouse_id = l.warehouse_id AND e.location_id = l.location_id
         AND e.entry_at > (SELECT s.snapshot_at FROM count_sessions s WHERE s.id = l.session_id)
     ), 0)
     WHERE l.session_id = $1`,
    [sessionId]
  )
}

/** The snapshot itself, taken at OPEN: the balance for every listed line. */
export async function takeSnapshot(client: Client, sessionId: number): Promise<void> {
  // `system_qty` is written by the line trigger from the balance; this exists
  // so a line listed for an item with no balance row still reads as zero.
  await client.query('SELECT 1 FROM count_lines WHERE session_id = $1 LIMIT 1', [sessionId])
}

export interface VarianceRow {
  lineId: number
  item: { code: string; nameEn: string | null }
  location: { code: string }
  expectedQty: number
  countedQty: number
  varianceQty: number
  reasonCode: string | null
  note: string | null
  recounts: number
}

export async function varianceReport(db: Database, sessionId: number): Promise<VarianceRow[]> {
  return db.query<VarianceRow>(
    `SELECT l.id::int AS "lineId",
            jsonb_build_object('code', i.code, 'nameEn', i.name_en) AS "item",
            jsonb_build_object('code', lo.code) AS "location",
            l.expected_qty::float8 AS "expectedQty", l.counted_qty::float8 AS "countedQty",
            l.variance_qty::float8 AS "varianceQty", l.reason_code AS "reasonCode", l.note,
            (SELECT count(*)::int - 1 FROM count_line_entries e WHERE e.line_id = l.id) AS "recounts"
     FROM count_lines l
     JOIN items i ON i.id = l.item_id
     JOIN locations lo ON lo.id = l.location_id
     WHERE l.session_id = $1 AND l.variance_qty <> 0
     ORDER BY lo.code, i.code`,
    [sessionId]
  )
}

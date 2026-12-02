/**
 * The test database, and just enough bookkeeping to move stock through it.
 *
 * `post()` below is not the stock service — that arrives in Phase 7. It is the
 * smallest sequence of plain SQL that a correct caller would send, so the tests
 * can show what the database itself allows and refuses. Everything runs as the
 * API's own role (`tcf_asset_app`) unless a test says otherwise, so the
 * privileges in migration 009 are under test too.
 */
import pg from 'pg'
import { migrate } from '../../src/db/migrate.ts'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set. Run \`npm run db:init\` first.`)
  return value
}

export const APP_URL = (): string => required('TEST_DATABASE_URL')
export const OWNER_URL = (): string => required('TEST_DATABASE_URL_MIGRATE')

/** Drops everything in the test database and migrates it from nothing. */
export async function freshDatabase(): Promise<string[]> {
  const owner = new pg.Client({ connectionString: OWNER_URL() })
  await owner.connect()
  try {
    await owner.query('DROP SCHEMA public CASCADE')
    await owner.query('CREATE SCHEMA public')
  } finally {
    await owner.end()
  }
  return migrate(OWNER_URL())
}

export type Db = pg.Pool | pg.PoolClient

export async function transaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/** The SQLSTATE of a failed query, e.g. 'TA010', or undefined if it succeeded. */
export async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
    return undefined
  } catch (error) {
    return (error as { code?: string }).code ?? 'NO_CODE'
  }
}

export async function one<T extends pg.QueryResultRow>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<T>(sql, params)
  if (rows.length !== 1) throw new Error(`expected one row, got ${rows.length}: ${sql}`)
  return rows[0]!
}

export async function id(db: Db, sql: string, params: unknown[] = []): Promise<number> {
  return Number((await one<{ id: string }>(db, sql, params)).id)
}

// ── reference lookups ─────────────────────────────────────────────────────

export const department = (db: Db, code: string): Promise<number> =>
  id(db, 'SELECT id FROM departments WHERE code = $1', [code])

export const warehouse = (db: Db, departmentCode: string): Promise<number> =>
  id(db, 'SELECT id FROM warehouses WHERE code = $1', [`WH-${departmentCode}`])

export const location = (db: Db, warehouseId: number, code = 'MAIN'): Promise<number> =>
  id(db, 'SELECT id FROM locations WHERE warehouse_id = $1 AND code = $2', [warehouseId, code])

export const unit = (db: Db, code: string): Promise<number> =>
  id(db, 'SELECT id FROM units WHERE code = $1', [code])

export async function balance(db: Db, itemId: number, warehouseId: number, locationId?: number): Promise<number> {
  const { rows } = await db.query<{ qty: string }>(
    `SELECT coalesce(sum(qty), 0) AS qty FROM stock_balances
     WHERE item_id = $1 AND warehouse_id = $2 AND ($3::bigint IS NULL OR location_id = $3)`,
    [itemId, warehouseId, locationId ?? null]
  )
  return Number(rows[0]!.qty)
}

// ── fixtures ──────────────────────────────────────────────────────────────

let serial = 0
export const unique = (prefix: string): string => `${prefix}${Date.now().toString(36).toUpperCase()}${++serial}`

export async function user(db: Db, departmentCode: string | null, name = 'Test User'): Promise<number> {
  const code = unique('T')
  const departmentId = departmentCode ? await department(db, departmentCode) : null
  return id(
    db,
    `INSERT INTO users (tcg_user_id, employee_code, display_name, directory_department_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [code, code, name, departmentId]
  )
}

export async function item(
  db: Db,
  options: { type?: 'CONSUMABLE' | 'ASSET'; base?: string; units?: Record<string, number>; shareable?: boolean } = {}
): Promise<number> {
  const client = 'release' in db ? db : await (db as pg.Pool).connect()
  const owned = client !== db
  try {
    if (owned) await client.query('BEGIN')
    const baseUnit = await unit(client, options.base ?? 'PCS')
    const itemId = await id(
      client,
      `INSERT INTO items (code, name_en, category_id, base_unit_id, item_type, is_shareable)
       VALUES ($1, 'Test item', (SELECT id FROM item_categories WHERE code = 'GENERAL'), $2, $3, $4) RETURNING id`,
      [unique('ITEM-'), baseUnit, options.type ?? 'CONSUMABLE', options.shareable ?? false]
    )
    await client.query('INSERT INTO item_units (item_id, unit_id, factor_to_base) VALUES ($1, $2, 1)', [itemId, baseUnit])
    for (const [code, factor] of Object.entries(options.units ?? {})) {
      await client.query('INSERT INTO item_units (item_id, unit_id, factor_to_base) VALUES ($1, $2, $3)', [
        itemId,
        await unit(client, code),
        factor
      ])
    }
    if (owned) await client.query('COMMIT')
    return itemId
  } catch (error) {
    if (owned) await client.query('ROLLBACK')
    throw error
  } finally {
    if (owned) (client as pg.PoolClient).release()
  }
}

export async function assetUnits(db: Db, itemId: number, warehouseId: number, count: number): Promise<number[]> {
  const loc = await location(db, warehouseId)
  const ids: number[] = []
  for (let n = 0; n < count; n++) {
    ids.push(
      await id(
        db,
        `INSERT INTO asset_units (item_id, asset_tag, status, warehouse_id, location_id)
         VALUES ($1, $2, 'IN_STOCK', $3, $4) RETURNING id`,
        [itemId, unique('TAG-'), warehouseId, loc]
      )
    )
  }
  return ids
}

// ── moving stock ──────────────────────────────────────────────────────────

export type DocType = 'RECEIVE' | 'ISSUE' | 'TRANSFER' | 'RETURN' | 'ADJUST' | 'SCRAP'

export interface LineInput {
  itemId: number
  qty: number
  unit?: string
  locationId?: number
  toLocationId?: number
  adjustSign?: 1 | -1
  refLineId?: number
  serials?: number[]
}

export interface DocumentInput {
  type: DocType
  warehouseId: number
  createdBy: number
  toWarehouseId?: number
  reasonCode?: string
  remark?: string
  refDocumentId?: number
  reversalOfId?: number
  countSessionId?: number
}

export interface CreatedDocument {
  id: number
  docNo: string
  lineIds: number[]
}

export async function createDocument(db: Db, doc: DocumentInput, lines: LineInput[]): Promise<CreatedDocument> {
  const created = await one<{ id: string; doc_no: string }>(
    db,
    `INSERT INTO stock_documents
       (doc_type, warehouse_id, to_warehouse_id, created_by, reason_code, remark, ref_document_id, reversal_of_id, count_session_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, doc_no`,
    [doc.type, doc.warehouseId, doc.toWarehouseId ?? null, doc.createdBy, doc.reasonCode ?? null, doc.remark ?? null,
     doc.refDocumentId ?? null, doc.reversalOfId ?? null, doc.countSessionId ?? null]
  )
  const documentId = Number(created.id)
  const lineIds: number[] = []
  for (const [index, line] of lines.entries()) {
    const unitId = line.unit
      ? await unit(db, line.unit)
      : await id(db, 'SELECT base_unit_id AS id FROM items WHERE id = $1', [line.itemId])
    const { factor_to_base: factor } = await one<{ factor_to_base: string }>(
      db,
      'SELECT factor_to_base FROM item_units WHERE item_id = $1 AND unit_id = $2',
      [line.itemId, unitId]
    )
    const lineId = await id(
      db,
      `INSERT INTO stock_document_lines
         (document_id, doc_type, warehouse_id, to_warehouse_id, line_no, item_id, unit_id, qty, factor_to_base, qty_base,
          location_id, to_location_id, adjust_sign, ref_line_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, round($8::numeric * $9::numeric, 3), $10, $11, $12, $13)
       RETURNING id`,
      [documentId, doc.type, doc.warehouseId, doc.toWarehouseId ?? null, index + 1, line.itemId, unitId, line.qty, factor,
       line.locationId ?? (await location(db, doc.warehouseId)), line.toLocationId ?? null, line.adjustSign ?? null,
       line.refLineId ?? null]
    )
    for (const assetUnitId of line.serials ?? []) {
      await db.query('INSERT INTO stock_document_line_serials (line_id, asset_unit_id) VALUES ($1, $2)', [lineId, assetUnitId])
    }
    lineIds.push(lineId)
  }
  return { id: documentId, docNo: created.doc_no, lineIds }
}

const TODAY = "(now() AT TIME ZONE 'Asia/Bangkok')::date"

interface LineRow {
  id: string
  item_id: string
  location_id: string
  to_location_id: string | null
  qty_base: string
  adjust_sign: number | null
  line_no: number
}

function movementFor(type: DocType, line: LineRow, arriving = false): string {
  switch (type) {
    case 'RECEIVE': return 'RECEIPT'
    case 'ISSUE': return 'ISSUE'
    case 'RETURN': return 'RETURN'
    case 'SCRAP': return 'SCRAP'
    case 'ADJUST': return line.adjust_sign === 1 ? 'ADJUST_IN' : 'ADJUST_OUT'
    case 'TRANSFER': return arriving ? 'TRANSFER_IN' : 'TRANSFER_OUT'
  }
}

const INBOUND = new Set(['RECEIPT', 'TRANSFER_IN', 'RETURN', 'ADJUST_IN'])

async function writeLedger(db: Db, documentId: number, actorId: number, arriving: boolean, postingDate?: string): Promise<void> {
  const doc = await one<{ doc_type: DocType; warehouse_id: string; to_warehouse_id: string | null; reversal_of_id: string | null; posting_date: string }>(
    db, 'SELECT doc_type, warehouse_id, to_warehouse_id, reversal_of_id, posting_date::text FROM stock_documents WHERE id = $1', [documentId])
  const { rows: lines } = await db.query<LineRow>(
    'SELECT * FROM stock_document_lines WHERE document_id = $1 ORDER BY item_id, location_id', [documentId])
  const reversal = doc.reversal_of_id !== null
  const legs: boolean[] = doc.doc_type === 'TRANSFER' && reversal ? [false, true] : [arriving]
  for (const leg of legs) {
    for (const line of lines) {
      const movement = movementFor(doc.doc_type, line, leg)
      const sign = (INBOUND.has(movement) ? 1 : -1) * (reversal ? -1 : 1)
      const inbound = movement === 'TRANSFER_IN'
      let reversalOf: string | null = null
      if (reversal) {
        reversalOf = (await one<{ id: string }>(
          db,
          `SELECT e.id FROM stock_ledger e JOIN stock_document_lines ol ON ol.id = e.document_line_id
           WHERE e.document_id = $1 AND ol.line_no = $2 AND e.movement_type = $3 AND e.reversal_of_id IS NULL`,
          [doc.reversal_of_id, line.line_no, movement])).id
      }
      await db.query(
        `INSERT INTO stock_ledger
           (posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id,
            created_by, reversal_of_id)
         VALUES (coalesce($1::date, ${TODAY}), $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [inbound ? postingDate ?? null : doc.posting_date, line.item_id,
         inbound ? doc.to_warehouse_id : doc.warehouse_id, inbound ? line.to_location_id : line.location_id,
         sign * Number(line.qty_base), movement, documentId, line.id, actorId, reversalOf]
      )
    }
  }
}

/**
 * Takes a DRAFT the whole way: approval when the type needs it, then posting
 * (or dispatch, for a transfer). Returns once the ledger rows are in.
 */
export async function post(
  db: Db,
  documentId: number,
  actorId: number,
  options: { approverId?: number; postingDate?: string } = {}
): Promise<void> {
  const { doc_type: type, reversal_of_id: reversalOf } = await one<{ doc_type: DocType; reversal_of_id: string | null }>(
    db, 'SELECT doc_type, reversal_of_id FROM stock_documents WHERE id = $1', [documentId])
  if (type === 'ADJUST' || type === 'SCRAP') {
    await db.query("UPDATE stock_documents SET status = 'WAITING_APPROVAL', submitted_at = now() WHERE id = $1", [documentId])
    await db.query("UPDATE stock_documents SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1", [
      documentId,
      options.approverId ?? actorId
    ])
  }
  const status = type === 'TRANSFER' && reversalOf === null ? 'IN_TRANSIT' : 'POSTED'
  await db.query(
    `UPDATE stock_documents SET status = $2, posting_date = coalesce($4::date, ${TODAY}), posted_by = $3, posted_at = now()
     WHERE id = $1`,
    [documentId, status, actorId, options.postingDate ?? null]
  )
  await writeLedger(db, documentId, actorId, false)
}

/** The receiving half of a transfer. */
export async function receive(db: Db, documentId: number, actorId: number, toLocationId?: number): Promise<void> {
  const { to_warehouse_id: target } = await one<{ to_warehouse_id: string }>(
    db, 'SELECT to_warehouse_id FROM stock_documents WHERE id = $1', [documentId])
  await db.query('UPDATE stock_document_lines SET to_location_id = $2 WHERE document_id = $1', [
    documentId,
    toLocationId ?? (await location(db, Number(target)))
  ])
  await db.query(
    "UPDATE stock_documents SET status = 'POSTED', received_by = $2, received_at = now() WHERE id = $1",
    [documentId, actorId]
  )
  await writeLedger(db, documentId, actorId, true)
}

/** Receive a quantity into a warehouse in one go. */
export async function stockUp(db: Db, warehouseId: number, itemId: number, qty: number, actorId: number, serials?: number[]): Promise<CreatedDocument> {
  const doc = await createDocument(db, { type: 'RECEIVE', warehouseId, createdBy: actorId }, [{ itemId, qty, serials }])
  await post(db, doc.id, actorId)
  return doc
}

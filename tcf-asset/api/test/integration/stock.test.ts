import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  APP_URL, OWNER_URL, assetUnits, balance, createDocument, freshDatabase, id, item, location, one, post,
  receive, sqlState, stockUp, transaction, user, warehouse
} from '../support/db.ts'

const app = new pg.Pool({ connectionString: APP_URL() })
const owner = new pg.Pool({ connectionString: OWNER_URL() })

let keeper: number
let head: number
let itWarehouse: number
let hrWarehouse: number

beforeAll(async () => {
  await freshDatabase()
  keeper = await user(app, 'IT', 'Keeper')
  head = await user(app, 'IT', 'Head')
  itWarehouse = await warehouse(app, 'IT')
  hrWarehouse = await warehouse(app, 'HR')
})

afterAll(async () => {
  await app.end()
  await owner.end()
})

describe('posting (BR-03)', () => {
  it('a draft changes nothing; posting changes the balance at once', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 10 }])
    expect(await balance(app, pen, itWarehouse)).toBe(0)
    await post(app, doc.id, keeper)
    expect(await balance(app, pen, itWarehouse)).toBe(10)
    const entry = await one<{ balance_after: string; movement_type: string }>(
      app, 'SELECT balance_after, movement_type FROM stock_ledger WHERE document_id = $1', [doc.id])
    expect(entry).toEqual({ balance_after: '10.000', movement_type: 'RECEIPT' })
  })

  it('refuses ledger rows for a document that is not posted', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])
    const state = await sqlState(app.query(
      `INSERT INTO stock_ledger (posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id, created_by)
       VALUES (current_date, $1, $2, $3, 1, 'RECEIPT', $4, $5, $6)`,
      [pen, itWarehouse, await location(app, itWarehouse), doc.id, doc.lineIds[0], keeper]))
    expect(state).toBe('TA003')
  })

  it("refuses a ledger quantity that is not the line's", async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 3 }])
    await app.query(
      `UPDATE stock_documents SET status = 'POSTED', posting_date = (now() AT TIME ZONE 'Asia/Bangkok')::date,
       posted_by = $2, posted_at = now() WHERE id = $1`, [doc.id, keeper])
    const state = await sqlState(app.query(
      `INSERT INTO stock_ledger (posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id, created_by)
       VALUES ((now() AT TIME ZONE 'Asia/Bangkok')::date, $1, $2, $3, 300, 'RECEIPT', $4, $5, $6)`,
      [pen, itWarehouse, await location(app, itWarehouse), doc.id, doc.lineIds[0], keeper]))
    expect(state).toBe('TA020')
  })

  it('posts each line once', async () => {
    const pen = await item(app)
    const doc = await stockUp(app, itWarehouse, pen, 5, keeper)
    const replay = await sqlState(app.query(
      `INSERT INTO stock_ledger (posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id, created_by)
       SELECT posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id, created_by
       FROM stock_ledger WHERE document_id = $1`, [doc.id]))
    expect(replay).toBe('23505')
    expect(await balance(app, pen, itWarehouse)).toBe(5)
  })
})

describe('never negative (BR-01)', () => {
  it('refuses an issue larger than the balance, and says how much there is', async () => {
    const pen = await item(app)
    await stockUp(app, itWarehouse, pen, 5, keeper)
    const doc = await createDocument(app, { type: 'ISSUE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 10 }])
    const error = await post(app, doc.id, keeper).then(() => null, (e: { code: string; detail: string }) => e)
    expect(error?.code).toBe('TA010')
    expect(error?.detail).toBe('available=5.000 requested=10.000')
    expect(await balance(app, pen, itWarehouse)).toBe(5)
  })
})

describe('the ledger is history (BR-02)', () => {
  it('cannot be changed by the API, and not even by the owner', async () => {
    const pen = await item(app)
    const doc = await stockUp(app, itWarehouse, pen, 1, keeper)
    expect(await sqlState(app.query('UPDATE stock_ledger SET qty_change = 99 WHERE document_id = $1', [doc.id]))).toBe('42501')
    expect(await sqlState(app.query('DELETE FROM stock_ledger WHERE document_id = $1', [doc.id]))).toBe('42501')
    expect(await sqlState(owner.query('UPDATE stock_ledger SET qty_change = 99 WHERE document_id = $1', [doc.id]))).toBe('TA001')
    expect(await sqlState(owner.query('DELETE FROM stock_ledger WHERE document_id = $1', [doc.id]))).toBe('TA001')
  })

  it('leaves balances to the ledger alone', async () => {
    const pen = await item(app)
    await stockUp(app, itWarehouse, pen, 1, keeper)
    expect(await sqlState(app.query('UPDATE stock_balances SET qty = 1000 WHERE item_id = $1', [pen]))).toBe('42501')
    expect(await sqlState(app.query(
      'INSERT INTO stock_balances (item_id, warehouse_id, location_id, qty) VALUES ($1, $2, $3, 5)',
      [await item(app), itWarehouse, await location(app, itWarehouse)]))).toBe('42501')
  })

  it('undoes a posted document with a reversal, once, and the balance returns', async () => {
    const pen = await item(app)
    const original = await stockUp(app, itWarehouse, pen, 10, keeper)
    const reversal = await createDocument(app,
      { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper, reversalOfId: original.id }, [{ itemId: pen, qty: 10 }])
    await post(app, reversal.id, keeper)
    expect(await balance(app, pen, itWarehouse)).toBe(0)
    const { rows } = await app.query<{ qty_change: string }>(
      'SELECT qty_change FROM stock_ledger WHERE item_id = $1 ORDER BY id', [pen])
    expect(rows.map((r) => r.qty_change)).toEqual(['10.000', '-10.000'])

    expect(await sqlState(createDocument(app,
      { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper, reversalOfId: original.id }, [{ itemId: pen, qty: 10 }])))
      .toBe('23505')
  })

  it('will not reverse stock that has already gone', async () => {
    const pen = await item(app)
    const received = await stockUp(app, itWarehouse, pen, 4, keeper)
    const issue = await createDocument(app, { type: 'ISSUE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 3 }])
    await post(app, issue.id, keeper)
    const reversal = await createDocument(app,
      { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper, reversalOfId: received.id }, [{ itemId: pen, qty: 4 }])
    expect(await sqlState(post(app, reversal.id, keeper))).toBe('TA010')
  })
})

describe('documents', () => {
  it('get their number from the database, whatever the caller sends', async () => {
    const doc = await one<{ doc_no: string }>(
      app,
      "INSERT INTO stock_documents (doc_no, doc_type, warehouse_id, created_by) VALUES ('MINE-1', 'RECEIVE', $1, $2) RETURNING doc_no",
      [itWarehouse, keeper])
    expect(doc.doc_no).toMatch(/^RCV-\d{6}-\d{4}$/)
  })

  it('are final once posted', async () => {
    const pen = await item(app)
    const doc = await stockUp(app, itWarehouse, pen, 1, keeper)
    expect(await sqlState(app.query("UPDATE stock_documents SET status = 'DRAFT' WHERE id = $1", [doc.id]))).toBe('TA002')
    expect(await sqlState(app.query("UPDATE stock_documents SET remark = 'x' WHERE id = $1", [doc.id]))).toBe('TA002')
    expect(await sqlState(app.query('UPDATE stock_document_lines SET qty = 2 WHERE document_id = $1', [doc.id]))).toBe('TA002')
  })

  it('only move along the allowed path', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])
    // A receipt needs no approval step.
    expect(await sqlState(app.query("UPDATE stock_documents SET status = 'WAITING_APPROVAL' WHERE id = $1", [doc.id]))).toBe('TA003')
  })

  it('bump row_version on every change, for optimistic locking', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])
    const updated = await app.query("UPDATE stock_documents SET remark = 'a' WHERE id = $1 AND row_version = 1", [doc.id])
    const stale = await app.query("UPDATE stock_documents SET remark = 'b' WHERE id = $1 AND row_version = 1", [doc.id])
    expect([updated.rowCount, stale.rowCount]).toEqual([1, 0])
  })

  it('never pair a location with a warehouse it is not in', async () => {
    const pen = await item(app)
    const hrMain = await location(app, hrWarehouse)
    expect(await sqlState(createDocument(app,
      { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1, locationId: hrMain }]))).toBe('23503')
  })
})

describe('units (BR-10)', () => {
  it('keeps every balance in the base unit', async () => {
    const paper = await item(app, { base: 'SHEET', units: { REAM: 500 } })
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper },
      [{ itemId: paper, qty: 2, unit: 'REAM' }])
    await post(app, doc.id, keeper)
    expect(await balance(app, paper, itWarehouse)).toBe(1000)
  })

  it('refuses a unit the item is not counted in', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [])
    expect(await sqlState(app.query(
      `INSERT INTO stock_document_lines
         (document_id, doc_type, warehouse_id, line_no, item_id, unit_id, qty, factor_to_base, qty_base, location_id)
       VALUES ($1, 'RECEIVE', $2, 1, $3, (SELECT id FROM units WHERE code = 'BOX'), 1, 12, 12, $4)`,
      [doc.id, itWarehouse, pen, await location(app, itWarehouse)]))).toBe('23503')
  })

  it('fixes a conversion once it has been used', async () => {
    const pens = await item(app, { units: { BOX: 12 } })
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper },
      [{ itemId: pens, qty: 1, unit: 'BOX' }])
    await post(app, doc.id, keeper)
    expect(await sqlState(app.query(
      "UPDATE item_units SET factor_to_base = 10 WHERE item_id = $1 AND unit_id = (SELECT id FROM units WHERE code = 'BOX')",
      [pens]))).toBe('TA002')
  })
})

describe('tracked assets (BR-12)', () => {
  it('move in whole, named pieces', async () => {
    const laptop = await item(app, { type: 'ASSET' })
    const pieces = await assetUnits(app, laptop, itWarehouse, 2)

    expect(await sqlState(createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper },
      [{ itemId: laptop, qty: 1.5 }]))).toBe('TA020')

    const unnamed = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper },
      [{ itemId: laptop, qty: 2, serials: [pieces[0]!] }])
    expect(await sqlState(post(app, unnamed.id, keeper))).toBe('TA020')

    await stockUp(app, itWarehouse, laptop, 2, keeper, pieces)
    expect(await balance(app, laptop, itWarehouse)).toBe(2)
  })

  it('can be tagged after approval when an adjustment finds one, and not after posting (migration 010)', async () => {
    const monitor = await item(app, { type: 'ASSET' })
    const doc = await createDocument(app,
      { type: 'ADJUST', warehouseId: itWarehouse, createdBy: keeper, reasonCode: 'DATA_ERROR' },
      [{ itemId: monitor, qty: 1, adjustSign: 1 }])
    await app.query("UPDATE stock_documents SET status = 'WAITING_APPROVAL', submitted_at = now() WHERE id = $1", [doc.id])
    await app.query("UPDATE stock_documents SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1", [doc.id, head])

    const [found] = await assetUnits(app, monitor, itWarehouse, 1)
    await app.query('INSERT INTO stock_document_line_serials (line_id, asset_unit_id) VALUES ($1, $2)', [doc.lineIds[0], found])
    await app.query(
      `UPDATE stock_documents SET status = 'POSTED', posting_date = (now() AT TIME ZONE 'Asia/Bangkok')::date,
       posted_by = $2, posted_at = now() WHERE id = $1`, [doc.id, keeper])
    await app.query(
      `INSERT INTO stock_ledger (posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id, created_by)
       SELECT d.posting_date, l.item_id, l.warehouse_id, l.location_id, 1, 'ADJUST_IN', d.id, l.id, $2
       FROM stock_documents d JOIN stock_document_lines l ON l.document_id = d.id WHERE d.id = $1`, [doc.id, keeper])
    expect(await balance(app, monitor, itWarehouse)).toBe(1)

    const [another] = await assetUnits(app, monitor, itWarehouse, 1)
    expect(await sqlState(app.query('INSERT INTO stock_document_line_serials (line_id, asset_unit_id) VALUES ($1, $2)',
      [doc.lineIds[0], another]))).toBe('TA002')
  })

  it('cannot give a consumable an asset tag', async () => {
    const pen = await item(app)
    expect(await sqlState(assetUnits(app, pen, itWarehouse, 1))).toBe('23503')
  })
})

describe('adjustments and write-offs (spec 8.6, BR-08)', () => {
  it('need a reason, a note for OTHER, and an approver who did not raise them', async () => {
    const pen = await item(app)
    await stockUp(app, itWarehouse, pen, 10, keeper)
    expect(await sqlState(createDocument(app, { type: 'ADJUST', warehouseId: itWarehouse, createdBy: keeper },
      [{ itemId: pen, qty: 1, adjustSign: -1 }]))).toBe('23514')
    expect(await sqlState(createDocument(app,
      { type: 'ADJUST', warehouseId: itWarehouse, createdBy: keeper, reasonCode: 'OTHER' },
      [{ itemId: pen, qty: 1, adjustSign: -1 }]))).toBe('23514')

    const doc = await createDocument(app, { type: 'ADJUST', warehouseId: itWarehouse, createdBy: keeper, reasonCode: 'DAMAGED' },
      [{ itemId: pen, qty: 2, adjustSign: -1 }])
    expect(await sqlState(post(app, doc.id, keeper, { approverId: keeper }))).toBe('23514')
    await post(app, doc.id, keeper, { approverId: head })
    expect(await balance(app, pen, itWarehouse)).toBe(8)
  })

  it('cannot be posted without passing approval', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'SCRAP', warehouseId: itWarehouse, createdBy: keeper, reasonCode: 'EXPIRED' },
      [{ itemId: pen, qty: 1 }])
    expect(await sqlState(app.query(
      `UPDATE stock_documents SET status = 'POSTED', posting_date = current_date, posted_by = $2, posted_at = now() WHERE id = $1`,
      [doc.id, keeper]))).toBe('TA003')
  })
})

describe('transfers (spec 8.4)', () => {
  it('leave on dispatch and arrive only when received', async () => {
    const toner = await item(app)
    await stockUp(app, itWarehouse, toner, 6, keeper)
    const hrKeeper = await user(app, 'HR', 'HR keeper')
    const doc = await createDocument(app,
      { type: 'TRANSFER', warehouseId: itWarehouse, toWarehouseId: hrWarehouse, createdBy: keeper }, [{ itemId: toner, qty: 4 }])
    await post(app, doc.id, keeper)
    expect([await balance(app, toner, itWarehouse), await balance(app, toner, hrWarehouse)]).toEqual([2, 0])
    expect((await one<{ status: string }>(app, 'SELECT status FROM stock_documents WHERE id = $1', [doc.id])).status).toBe('IN_TRANSIT')

    await receive(app, doc.id, hrKeeper)
    expect([await balance(app, toner, itWarehouse), await balance(app, toner, hrWarehouse)]).toEqual([2, 4])
    const legs = await app.query<{ movement_type: string; counterparty: string }>(
      `SELECT e.movement_type, d.code AS counterparty FROM stock_ledger e JOIN departments d ON d.id = e.counterparty_department_id
       WHERE e.document_id = $1 ORDER BY e.id`, [doc.id])
    expect(legs.rows).toEqual([
      { movement_type: 'TRANSFER_OUT', counterparty: 'HR' },
      { movement_type: 'TRANSFER_IN', counterparty: 'IT' }
    ])
  })
})

describe('returns (spec 8.5)', () => {
  it('never exceed what was issued', async () => {
    const pen = await item(app)
    await stockUp(app, itWarehouse, pen, 10, keeper)
    const issue = await createDocument(app, { type: 'ISSUE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 5 }])
    await post(app, issue.id, keeper)

    const back = (qty: number) => createDocument(app,
      { type: 'RETURN', warehouseId: itWarehouse, createdBy: keeper, refDocumentId: issue.id },
      [{ itemId: pen, qty, refLineId: issue.lineIds[0] }])
    const first = await back(3)
    await post(app, first.id, keeper)
    const second = await back(3)
    expect(await sqlState(post(app, second.id, keeper))).toBe('TA020')
    expect(await balance(app, pen, itWarehouse)).toBe(8)
  })
})

describe('dates and periods (BR-06)', () => {
  it('refuse a posting date in the future', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])
    expect(await sqlState(post(app, doc.id, keeper, { postingDate: '2999-01-01' }))).toBe('TA020')
  })

  it('refuse a posting into a locked month, and into any month before it', async () => {
    const legalWarehouse = await warehouse(app, 'LEGAL')
    const clerk = await user(app, 'LEGAL')
    const pen = await item(app)
    await owner.query(
      `INSERT INTO period_locks (warehouse_id, period_year, period_month, locked_by)
       SELECT $1, extract(year FROM d)::int, extract(month FROM d)::int, $2
       FROM (SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS d) today`, [legalWarehouse, clerk])

    const thisMonth = await createDocument(app, { type: 'RECEIVE', warehouseId: legalWarehouse, createdBy: clerk }, [{ itemId: pen, qty: 1 }])
    expect(await sqlState(post(app, thisMonth.id, clerk))).toBe('TA011')

    const earlier = await createDocument(app, { type: 'RECEIVE', warehouseId: legalWarehouse, createdBy: clerk }, [{ itemId: pen, qty: 1 }])
    expect(await sqlState(post(app, earlier.id, clerk, { postingDate: '2026-01-15' }))).toBe('TA011')

    // Other warehouses are unaffected.
    await stockUp(app, itWarehouse, pen, 1, keeper)
    expect(await balance(app, pen, itWarehouse)).toBe(1)
  })
})

describe('FREEZE counts (spec 8.7)', () => {
  it('stop every movement in the warehouse until the count is approved', async () => {
    const maWarehouse = await warehouse(app, 'MA')
    const clerk = await user(app, 'MA')
    const pen = await item(app)
    await stockUp(app, maWarehouse, pen, 3, clerk)
    await app.query(
      `INSERT INTO count_sessions (warehouse_id, period_year, period_month, mode, opened_by)
       VALUES ($1, 2026, 8, 'FREEZE', $2)`, [maWarehouse, clerk])
    const doc = await createDocument(app, { type: 'ISSUE', warehouseId: maWarehouse, createdBy: clerk }, [{ itemId: pen, qty: 1 }])
    expect(await sqlState(post(app, doc.id, clerk))).toBe('TA012')
    expect(await balance(app, pen, maWarehouse)).toBe(3)
  })
})

describe('the API role', () => {
  it('cannot issue document numbers by writing the sequence table', async () => {
    expect(await sqlState(app.query("UPDATE document_sequences SET last_no = 1"))).toBe('42501')
  })

  it('works through a transaction like the service will', async () => {
    const pen = await item(app)
    await transaction(app, async (client) => {
      await stockUp(client, itWarehouse, pen, 7, keeper)
    })
    expect(await balance(app, pen, itWarehouse)).toBe(7)
    expect(await id(app, "SELECT count(*) AS id FROM stock_ledger WHERE item_id = $1", [pen])).toBe(1)
  })
})

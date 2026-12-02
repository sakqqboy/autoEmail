/**
 * Spec §17 tests 16–18, at the database level: two connections really racing,
 * not two calls one after the other. Each test holds one transaction open at
 * the critical moment so the other has to meet the lock.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  APP_URL, balance, createDocument, freshDatabase, item, one, post, sqlState, stockUp, user, warehouse
} from '../support/db.ts'

const app = new pg.Pool({ connectionString: APP_URL(), max: 60 })

let keeper: number
let itWarehouse: number

beforeAll(async () => {
  await freshDatabase()
  keeper = await user(app, 'IT', 'Keeper')
  itWarehouse = await warehouse(app, 'IT')
})

afterAll(async () => {
  await app.end()
})

/** Resolves to 'pending' if the promise has not settled within `ms`. */
async function stillWaiting(promise: Promise<unknown>, ms = 300): Promise<boolean> {
  const marker = Symbol('pending')
  const winner = await Promise.race([promise.then(() => null, () => null), sleep(ms).then(() => marker)])
  return winner === marker
}

describe('spec 16 — two people take the last piece at once', () => {
  it('one succeeds, the other is told there is not enough, and the balance never goes negative', async () => {
    const pen = await item(app)
    await stockUp(app, itWarehouse, pen, 1, keeper)

    // Both drafts already saved, as they would be: a document's number is held
    // until the transaction that took it commits, so drafts are created in their
    // own short transaction, never inside a posting.
    const firstIssue = await createDocument(app, { type: 'ISSUE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])
    const secondIssue = await createDocument(app, { type: 'ISSUE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])

    const first = await app.connect()
    const second = await app.connect()
    try {
      await first.query('BEGIN')
      await second.query('BEGIN')
      await post(first, firstIssue.id, keeper) // holds the balance row lock, not yet committed
      const racing = sqlState(post(second, secondIssue.id, keeper))
      expect(await stillWaiting(racing)).toBe(true) // the second is queued behind the first's lock

      await first.query('COMMIT')
      expect(await racing).toBe('TA010')
      await second.query('ROLLBACK')
    } finally {
      // A failed assertion must not leave a transaction holding locks for the next test.
      await first.query('ROLLBACK').catch(() => {})
      await second.query('ROLLBACK').catch(() => {})
      first.release()
      second.release()
    }

    expect(await balance(app, pen, itWarehouse)).toBe(0)
    const issued = await one<{ n: string }>(app,
      "SELECT count(*) AS n FROM stock_ledger WHERE item_id = $1 AND movement_type = 'ISSUE'", [pen])
    expect(issued.n).toBe('1')
  })
})

describe('spec 17 — the same posting sent twice', () => {
  it('moves the stock once, even when both arrive together', async () => {
    const pen = await item(app)
    const doc = await createDocument(app, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 5 }])
    await app.query(
      `UPDATE stock_documents SET status = 'POSTED', posting_date = (now() AT TIME ZONE 'Asia/Bangkok')::date,
       posted_by = $2, posted_at = now() WHERE id = $1`, [doc.id, keeper])
    const insert = (): Promise<unknown> => app.query(
      `INSERT INTO stock_ledger (posting_date, item_id, warehouse_id, location_id, qty_change, movement_type, document_id, document_line_id, created_by)
       SELECT d.posting_date, l.item_id, l.warehouse_id, l.location_id, l.qty_base, 'RECEIPT', d.id, l.id, $2
       FROM stock_documents d JOIN stock_document_lines l ON l.document_id = d.id WHERE d.id = $1`, [doc.id, keeper])
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => sqlState(insert())))
    expect(outcomes.filter((code) => code === undefined)).toHaveLength(1)
    expect(outcomes.filter((code) => code === '23505')).toHaveLength(4)
    expect(await balance(app, pen, itWarehouse)).toBe(5)
  })
})

describe('spec 18 — fifty document numbers at once', () => {
  it('are all different and leave no gaps', async () => {
    const numbers = await Promise.all(
      Array.from({ length: 50 }, () => one<{ no: string }>(app, "SELECT next_doc_no('REQ') AS no").then((row) => row.no))
    )
    expect(new Set(numbers).size).toBe(50)
    const sequence = numbers.map((no) => Number(no.split('-')[2])).sort((a, b) => a - b)
    expect(sequence.at(-1)! - sequence[0]! + 1).toBe(50)
  })

  it('gives a number back when its transaction rolls back', async () => {
    const client = await app.connect()
    try {
      await client.query('BEGIN')
      const taken = (await one<{ no: string }>(client, "SELECT next_doc_no('CNT') AS no")).no
      await client.query('ROLLBACK')
      const next = (await one<{ no: string }>(app, "SELECT next_doc_no('CNT') AS no")).no
      expect(next).toBe(taken)
    } finally {
      client.release()
    }
  })
})

describe('a FREEZE count opening while stock is moving', () => {
  it('waits for the posting, snapshots its result, and freezes everything after', async () => {
    const hrWarehouse = await warehouse(app, 'HR')
    const clerk = await user(app, 'HR')
    const pen = await item(app)
    await stockUp(app, hrWarehouse, pen, 10, clerk)

    const issue = await createDocument(app, { type: 'ISSUE', warehouseId: hrWarehouse, createdBy: clerk }, [{ itemId: pen, qty: 4 }])
    const posting = await app.connect()
    const counting = await app.connect()
    try {
      await posting.query('BEGIN')
      await post(posting, issue.id, clerk) // not committed: the warehouse is held FOR SHARE

      await counting.query('BEGIN')
      const opening = counting.query(
        `INSERT INTO count_sessions (warehouse_id, period_year, period_month, mode, opened_by)
         VALUES ($1, 2026, 7, 'FREEZE', $2) RETURNING id`, [hrWarehouse, clerk])
      expect(await stillWaiting(opening)).toBe(true) // the count waits for the posting

      await posting.query('COMMIT')
      const sessionId = Number((await opening).rows[0].id)
      await counting.query(
        `INSERT INTO count_lines (session_id, warehouse_id, item_id, location_id, system_qty)
         SELECT $1, warehouse_id, item_id, location_id, 999 FROM stock_balances WHERE warehouse_id = $2 AND item_id = $3`,
        [sessionId, hrWarehouse, pen])
      await counting.query('COMMIT')

      const line = await one<{ system_qty: string }>(app, 'SELECT system_qty FROM count_lines WHERE session_id = $1', [sessionId])
      expect(line.system_qty).toBe('6.000') // the posting's result, and not the 999 the caller claimed
    } finally {
      await posting.query('ROLLBACK').catch(() => {})
      await counting.query('ROLLBACK').catch(() => {})
      posting.release()
      counting.release()
    }

    const late = await createDocument(app, { type: 'ISSUE', warehouseId: hrWarehouse, createdBy: clerk }, [{ itemId: pen, qty: 1 }])
    expect(await sqlState(post(app, late.id, clerk))).toBe('TA012')
    expect(await balance(app, pen, hrWarehouse)).toBe(6)
  })
})

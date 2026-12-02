/**
 * The monthly count (spec 8.7), end to end at the database level: open, count,
 * find a difference, recount, explain, approve, adjust, close — then prove the
 * month is shut and the history cannot be rewritten.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  APP_URL, OWNER_URL, balance, createDocument, freshDatabase, item, location, one, post, sqlState, stockUp, user, warehouse
} from '../support/db.ts'

const app = new pg.Pool({ connectionString: APP_URL() })
const owner = new pg.Pool({ connectionString: OWNER_URL() })

let keeper: number
let head: number
let accWarehouse: number
let pen: number
let stapler: number
let sessionId: number
let penLine: number
let staplerLine: number

const today = await (async () => {
  const client = new pg.Client({ connectionString: APP_URL() })
  await client.connect()
  const { rows } = await client.query<{ y: number; m: number }>(
    "SELECT extract(year FROM d)::int AS y, extract(month FROM d)::int AS m FROM (SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS d) t")
  await client.end()
  return rows[0]!
})()

const status = async (): Promise<string> =>
  (await one<{ status: string }>(app, 'SELECT status FROM count_sessions WHERE id = $1', [sessionId])).status
const setStatus = (next: string, extra = ''): Promise<unknown> =>
  app.query(`UPDATE count_sessions SET status = $2 ${extra} WHERE id = $1`, [sessionId, next])
const enter = (lineId: number, qty: number, by = keeper): Promise<unknown> =>
  app.query('INSERT INTO count_line_entries (line_id, counted_qty, counted_by) VALUES ($1, $2, $3)', [lineId, qty, by])

beforeAll(async () => {
  await freshDatabase()
  keeper = await user(app, 'ACC', 'Keeper')
  head = await user(app, 'ACC', 'Head')
  accWarehouse = await warehouse(app, 'ACC')
  pen = await item(app)
  stapler = await item(app)
  await stockUp(app, accWarehouse, pen, 20, keeper)
  await stockUp(app, accWarehouse, stapler, 5, keeper)
})

afterAll(async () => {
  await app.end()
  await owner.end()
})

describe('a monthly count', () => {
  it('opens with a snapshot taken from the balances, whatever the caller claims', async () => {
    sessionId = Number((await one<{ id: string }>(app,
      `INSERT INTO count_sessions (warehouse_id, period_year, period_month, mode, opened_by)
       VALUES ($1, $2, $3, 'FREEZE', $4) RETURNING id`, [accWarehouse, today.y, today.m, keeper])).id)
    const main = await location(app, accWarehouse)
    const insertLine = async (itemId: number): Promise<number> => Number((await one<{ id: string }>(app,
      `INSERT INTO count_lines (session_id, warehouse_id, item_id, location_id, system_qty)
       VALUES ($1, $2, $3, $4, 12345) RETURNING id`, [sessionId, accWarehouse, itemId, main])).id)
    penLine = await insertLine(pen)
    staplerLine = await insertLine(stapler)
    const { rows } = await app.query<{ system_qty: string }>(
      'SELECT system_qty FROM count_lines WHERE session_id = $1 ORDER BY id', [sessionId])
    expect(rows.map((r) => r.system_qty)).toEqual(['20.000', '5.000'])
  })

  it('is the only one for that warehouse and month', async () => {
    expect(await sqlState(app.query(
      `INSERT INTO count_sessions (warehouse_id, period_year, period_month, mode, opened_by)
       VALUES ($1, $2, $3, 'SNAPSHOT', $4)`, [accWarehouse, today.y, today.m, keeper]))).toBe('23505')
  })

  it('never lets a snapshot figure change', async () => {
    expect(await sqlState(app.query('UPDATE count_lines SET system_qty = 18 WHERE id = $1', [penLine]))).toBe('TA002')
  })

  it('takes figures only while COUNTING, and keeps every one of them', async () => {
    expect(await sqlState(enter(penLine, 18))).toBe('TA003')
    await setStatus('COUNTING', ', started_at = now()')
    await enter(penLine, 18)
    await enter(staplerLine, 5)
    const line = await one<{ counted_qty: string; recount_no: number; variance_qty: string }>(app,
      'SELECT counted_qty, recount_no, variance_qty FROM count_lines WHERE id = $1', [penLine])
    expect(line).toEqual({ counted_qty: '18.000', recount_no: 0, variance_qty: '-2.000' })
  })

  it('refuses to have a counted figure typed over', async () => {
    expect(await sqlState(app.query('UPDATE count_lines SET counted_qty = 20 WHERE id = $1', [penLine]))).toBe('TA002')
    expect(await sqlState(app.query('UPDATE count_line_entries SET counted_qty = 20 WHERE line_id = $1', [penLine]))).toBe('42501')
    expect(await sqlState(owner.query('UPDATE count_line_entries SET counted_qty = 20 WHERE line_id = $1', [penLine]))).toBe('TA001')
  })

  it('goes back to COUNTING for a recount, and the recount is a new entry', async () => {
    await setStatus('REVIEW', `, submitted_by = ${keeper}, submitted_at = now()`)
    await app.query('UPDATE count_lines SET needs_recount = true WHERE id = $1', [penLine])
    await setStatus('COUNTING')
    await enter(penLine, 19)
    const { rows } = await app.query<{ recount_no: number; counted_qty: string }>(
      'SELECT recount_no, counted_qty FROM count_line_entries WHERE line_id = $1 ORDER BY recount_no', [penLine])
    expect(rows).toEqual([{ recount_no: 0, counted_qty: '18.000' }, { recount_no: 1, counted_qty: '19.000' }])
    await setStatus('REVIEW')
  })

  it('cannot be approved while a difference has no reason (COUNT_VARIANCE_UNRESOLVED)', async () => {
    expect(await sqlState(setStatus('ADJUSTED', `, approved_by = ${head}, approved_at = now()`))).toBe('TA013')
  })

  it('cannot be approved by whoever opened it', async () => {
    await app.query("UPDATE count_lines SET reason_code = 'LOST' WHERE id = $1", [penLine])
    expect(await sqlState(setStatus('ADJUSTED', `, approved_by = ${keeper}, approved_at = now()`))).toBe('23514')
  })

  it('cannot close before its adjustment is posted', async () => {
    await setStatus('ADJUSTED', `, approved_by = ${head}, approved_at = now()`)
    expect(await sqlState(setStatus('CLOSED', `, closed_by = ${head}, closed_at = now()`))).toBe('TA003')
  })

  it('posts its adjustment once approved — the freeze has lifted', async () => {
    const adjustment = await createDocument(app,
      { type: 'ADJUST', warehouseId: accWarehouse, createdBy: keeper, reasonCode: 'COUNT_VARIANCE', countSessionId: sessionId },
      [{ itemId: pen, qty: 1, adjustSign: -1 }])
    await post(app, adjustment.id, keeper, { approverId: head })
    await app.query('UPDATE count_sessions SET adjustment_document_id = $2 WHERE id = $1', [sessionId, adjustment.id])
    expect(await balance(app, pen, accWarehouse)).toBe(19)
  })

  it('closes with its accuracy worked out by the database, and locks the month', async () => {
    await setStatus('CLOSED', `, closed_by = ${head}, closed_at = now(), accuracy_rate = 100`)
    const closed = await one<{ lines_total: number; lines_matched: number; accuracy_rate: string }>(app,
      'SELECT lines_total, lines_matched, accuracy_rate FROM count_sessions WHERE id = $1', [sessionId])
    expect(closed).toEqual({ lines_total: 2, lines_matched: 1, accuracy_rate: '50.00' })
    const lock = await one<{ count_session_id: string }>(app,
      'SELECT count_session_id FROM period_locks WHERE warehouse_id = $1 AND period_year = $2 AND period_month = $3',
      [accWarehouse, today.y, today.m])
    expect(Number(lock.count_session_id)).toBe(sessionId)
  })

  it('leaves the month shut: nothing more can be posted into it', async () => {
    const late = await createDocument(app, { type: 'RECEIVE', warehouseId: accWarehouse, createdBy: keeper }, [{ itemId: pen, qty: 1 }])
    expect(await sqlState(post(app, late.id, keeper))).toBe('TA011')
  })

  it('is final: not reopened, not edited, not deleted', async () => {
    expect(await status()).toBe('CLOSED')
    expect(await sqlState(setStatus('REVIEW'))).toBe('TA002')
    expect(await sqlState(app.query("UPDATE count_lines SET note = 'x' WHERE id = $1", [penLine]))).toBe('TA002')
    expect(await sqlState(app.query('DELETE FROM count_sessions WHERE id = $1', [sessionId]))).toBe('42501')
    expect(await sqlState(owner.query('DELETE FROM count_sessions WHERE id = $1', [sessionId]))).toBe('TA001')
  })
})

describe('opening a count', () => {
  it('is refused for a month that is already closed', async () => {
    const hrWarehouse = await warehouse(app, 'HR')
    const clerk = await user(app, 'HR')
    await owner.query('INSERT INTO period_locks (warehouse_id, period_year, period_month, locked_by) VALUES ($1, 2026, 5, $2)',
      [hrWarehouse, clerk])
    expect(await sqlState(app.query(
      `INSERT INTO count_sessions (warehouse_id, period_year, period_month, mode, opened_by)
       VALUES ($1, 2026, 4, 'FREEZE', $2)`, [hrWarehouse, clerk]))).toBe('TA011')
  })

  it('refuses REVIEW while a line is uncounted', async () => {
    const itWarehouse = await warehouse(app, 'IT')
    const clerk = await user(app, 'IT')
    const cable = await item(app)
    await stockUp(app, itWarehouse, cable, 3, clerk)
    const id = Number((await one<{ id: string }>(app,
      `INSERT INTO count_sessions (warehouse_id, period_year, period_month, mode, opened_by)
       VALUES ($1, 2026, 6, 'SNAPSHOT', $2) RETURNING id`, [itWarehouse, clerk])).id)
    await app.query(
      'INSERT INTO count_lines (session_id, warehouse_id, item_id, location_id, system_qty) VALUES ($1, $2, $3, $4, 0)',
      [id, itWarehouse, cable, await location(app, itWarehouse)])
    await app.query("UPDATE count_sessions SET status = 'COUNTING' WHERE id = $1", [id])
    expect(await sqlState(app.query("UPDATE count_sessions SET status = 'REVIEW' WHERE id = $1", [id]))).toBe('TA020')
  })
})

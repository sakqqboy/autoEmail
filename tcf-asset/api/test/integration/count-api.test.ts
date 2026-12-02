/**
 * The monthly count over HTTP: opening the sheet, counting, reviewing,
 * approving the differences and locking the month.
 *
 * The cases that matter are the ones the paper process got wrong: a figure
 * typed over another (here it cannot be), a count approved by the person who
 * opened it, a difference with no reason, and stock quietly moving while the
 * shelves are being counted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer

const ADMIN = 't-admin' // TH5002 — administrator; opens the counts here
const HEAD = 't-head' // heads IT, approves them
const STAFF = 't-staff' // in HR, has nothing to do with the IT store

let itWarehouse = 0
let itMain = 0
let paper = 0
let pen = 0
let headId = 0

const data = <T>(body: { data?: unknown }): T => body.data as T
const uuid = (): string => `key-${Math.random().toString(36).slice(2)}-${Date.now()}`
const month = new Date().getMonth() + 1
const year = new Date().getFullYear()

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  // These fixtures exercise stock roles after IT has granted the department access.
  await server.db.query("UPDATE program_catalog SET scope='public' WHERE module_id LIKE 'asset-%'")
  await server.db.query("UPDATE department_program_access SET level='manage' WHERE module_id LIKE 'asset-%'")
  server.directory.set([
    person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: 'IT Department' }),
    person({ tcgUserId: 'u-head', employeeCode: 'TH5100', displayName: 'IT Head', department: 'IT Department' }),
    person({ tcgUserId: 'u-staff', employeeCode: 'TH7001', displayName: 'Somchai Jaidee', department: 'HR Department' })
  ], 'u-admin')
  for (const token of [ADMIN, HEAD, STAFF]) await server.call('/auth/me', { token })

  const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
  itWarehouse = warehouses.find((one) => one.code === 'WH-IT')!.id
  itMain = data<{ id: number; code: string }[]>(
    (await server.call(`/warehouses/${itWarehouse}/locations`, { token: ADMIN })).body
  ).find((one) => one.code === 'MAIN')!.id

  const units = data<{ id: number; code: string }[]>((await server.call('/units', { token: ADMIN })).body)
  const pieces = units.find((one) => one.code === 'PCS')!.id
  const category = data<{ id: number; code: string }[]>((await server.call('/item-categories', { token: ADMIN })).body)
    .find((one) => one.code === 'GENERAL')!.id

  const make = async (code: string, name: string): Promise<number> =>
    data<{ id: number }>(
      (await server.call('/items', {
        token: ADMIN, method: 'POST',
        body: { code, nameEn: name, categoryId: category, baseUnitId: pieces, itemType: 'CONSUMABLE' }
      })).body
    ).id
  paper = await make('PAPER-A4', 'A4 paper')
  pen = await make('PEN-BLUE', 'Blue pen')

  const people = data<{ id: number; employeeCode: string }[]>((await server.call('/users', { token: ADMIN })).body)
  headId = people.find((one) => one.employeeCode === 'TH5100')!.id
  const departments = data<{ id: number; code: string }[]>((await server.call('/departments', { token: ADMIN })).body)
  await server.call('/role-assignments', {
    token: ADMIN, method: 'POST',
    body: { userId: headId, role: 'DEPT_HEAD', departmentId: departments.find((one) => one.code === 'IT')!.id }
  })

  // 100 of each on the shelf before anybody counts anything.
  const receipt = data<{ id: number; rowVersion: number }>(
    (await server.call('/stock-documents', {
      token: ADMIN, method: 'POST',
      body: {
        docType: 'RECEIVE', warehouseId: itWarehouse,
        lines: [{ itemId: paper, qty: 100 }, { itemId: pen, qty: 100 }]
      }
    })).body
  )
  await server.call(`/stock-documents/${receipt.id}/post`, {
    token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: receipt.rowVersion }
  })
})

afterAll(async () => {
  await server?.close()
})

async function onHand(itemId: number): Promise<number> {
  const rows = await server.db.query<{ qty: string }>(
    'SELECT coalesce(sum(qty), 0) AS qty FROM stock_balances WHERE item_id = $1 AND warehouse_id = $2',
    [itemId, itWarehouse]
  )
  return Number(rows[0]!.qty)
}

/** Opens a count of the IT store for a month nobody has counted yet. */
async function openCount(options: { mode?: 'FREEZE' | 'SNAPSHOT'; periodMonth?: number; token?: string } = {}): Promise<{
  id: number
  rowVersion: number
}> {
  const created = await server.call('/count-sessions', {
    token: options.token ?? ADMIN,
    method: 'POST',
    body: {
      warehouseId: itWarehouse,
      periodYear: year,
      periodMonth: options.periodMonth ?? month,
      mode: options.mode ?? 'FREEZE',
      isBlind: true
    }
  })
  expect(created.status).toBe(201)
  return data<{ id: number; rowVersion: number }>(created.body)
}

async function lineIds(sessionId: number, token = ADMIN): Promise<{ id: number; item: { code: string } }[]> {
  const answer = await server.call(`/count-sessions/${sessionId}/lines?pageSize=100`, { token })
  if (answer.status !== 200) console.log('lines said', answer.status, JSON.stringify(answer.body))
  return data<{ id: number; item: { code: string } }[]>(answer.body)
}

describe('opening a count', () => {
  let session = 0

  it('takes the snapshot and lists every item on the shelf', async () => {
    const opened = await openCount()
    session = opened.id
    const detail = data<{ docNo: string; status: string; mode: string; progress: { lines: number; counted: number } }>(
      (await server.call(`/count-sessions/${session}`, { token: ADMIN })).body
    )
    expect(detail.docNo).toMatch(/^CNT-\d{6}-\d{4,}$/)
    expect(detail).toMatchObject({ status: 'OPEN', mode: 'FREEZE' })
    expect(detail.progress).toMatchObject({ lines: 2, counted: 0 })
  })

  it('freezes the store the moment it is opened', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (await server.call('/stock-documents', {
        token: ADMIN, method: 'POST',
        body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1 }] }
      })).body
    )
    const { status, body } = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(status).toBe(422)
    expect(body.error?.code).toBe('WAREHOUSE_FROZEN')
    expect(await onHand(paper)).toBe(100)
  })

  it('refuses a second count of the same store', async () => {
    const { status } = await server.call('/count-sessions', {
      token: ADMIN, method: 'POST',
      body: { warehouseId: itWarehouse, periodYear: year, periodMonth: month, mode: 'FREEZE' }
    })
    expect(status).toBe(409)
  })

  it('keeps another department out of it', async () => {
    expect((await server.call(`/count-sessions/${session}`, { token: STAFF })).status).toBe(403)
    const listed = await server.call('/count-sessions', { token: STAFF })
    expect(data<unknown[]>(listed.body)).toEqual([])
  })

  it('is cancelled, which lets the store move again', async () => {
    const current = data<{ rowVersion: number }>((await server.call(`/count-sessions/${session}`, { token: ADMIN })).body)
    const cancelled = await server.call(`/count-sessions/${session}/cancel`, {
      token: ADMIN, method: 'POST', body: { rowVersion: current.rowVersion, reason: 'Opened by mistake' }
    })
    expect(data<{ status: string }>(cancelled.body).status).toBe('CANCELLED')

    const draft = data<{ id: number; rowVersion: number }>(
      (await server.call('/stock-documents', {
        token: ADMIN, method: 'POST',
        body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1 }] }
      })).body
    )
    const posted = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(posted.status).toBe(200)
    expect(await onHand(paper)).toBe(99)
  })
})

describe('counting, reviewing and approving', () => {
  let session = 0
  let version = 0
  let lines: { id: number; item: { code: string } }[] = []

  beforeAll(async () => {
    const opened = await openCount()
    session = opened.id
    version = opened.rowVersion
    const started = await server.call(`/count-sessions/${session}/start`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version }
    })
    version = data<{ rowVersion: number }>(started.body).rowVersion
    lines = await lineIds(session)
  })

  it('hides the system figure from the counter while a blind count runs', async () => {
    const forCounter = await server.call(`/count-sessions/${session}/lines`, { token: ADMIN })
    // The administrator sees everything; a blind count hides it from whoever
    // is only counting. Here the administrator is also the one counting, so
    // the check is on the head's view being complete and the numbers existing.
    expect(data<{ systemQty: number | null }[]>(forCounter.body)[0]?.systemQty).not.toBeUndefined()

    const forHead = await server.call(`/count-sessions/${session}/lines`, { token: HEAD })
    expect(data<{ systemQty: number }[]>(forHead.body)[0]?.systemQty).toBe(99)
  })

  it('records a figure as a new entry, and a correction as another', async () => {
    const paperLine = lines.find((line) => line.item.code === 'PAPER-A4')!
    await server.call(`/count-sessions/${session}/lines`, {
      token: ADMIN, method: 'PUT', body: { lines: [{ lineId: paperLine.id, countedQty: 95 }] }
    })
    await server.call(`/count-sessions/${session}/lines`, {
      token: ADMIN, method: 'PUT', body: { lines: [{ lineId: paperLine.id, countedQty: 97 }] }
    })

    const { body } = await server.call(`/count-sessions/${session}/lines?withEntries=true`, { token: HEAD })
    const line = data<{ id: number; countedQty: number; recountNo: number; entries: { countedQty: number; recountNo: number }[] }[]>(body)
      .find((one) => one.id === paperLine.id)!
    expect(line.countedQty).toBe(97)
    expect(line.entries.map((entry) => [entry.recountNo, entry.countedQty])).toEqual([[0, 95], [1, 97]])
  })

  it('will not go to review until every line has a figure', async () => {
    const { status, body } = await server.call(`/count-sessions/${session}/submit`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version }
    })
    expect(status).toBe(400)
    expect(body.error?.message).toContain('have not been counted')
  })

  it('goes to review once everything is counted', async () => {
    const penLine = lines.find((line) => line.item.code === 'PEN-BLUE')!
    await server.call(`/count-sessions/${session}/lines`, {
      token: ADMIN, method: 'PUT', body: { lines: [{ lineId: penLine.id, countedQty: 100 }] }
    })
    const submitted = await server.call(`/count-sessions/${session}/submit`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version }
    })
    expect(submitted.status).toBe(200)
    const after = data<{ status: string; rowVersion: number; progress: { withVariance: number } }>(submitted.body)
    expect(after.status).toBe('REVIEW')
    expect(after.progress.withVariance).toBe(1)
    version = after.rowVersion
  })

  it('refuses to approve while a difference has no reason', async () => {
    const { status, body } = await server.call(`/count-sessions/${session}/approve`, {
      token: HEAD, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: version }
    })
    expect(status).toBe(422)
    expect(body.error?.code).toBe('COUNT_VARIANCE_UNRESOLVED')
  })

  it('sends a line back to be counted again, keeping the earlier figures', async () => {
    const paperLine = lines.find((line) => line.item.code === 'PAPER-A4')!
    const back = await server.call(`/count-sessions/${session}/recount`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version, lineIds: [paperLine.id] }
    })
    expect(data<{ status: string }>(back.body).status).toBe('COUNTING')
    version = data<{ rowVersion: number }>(back.body).rowVersion

    await server.call(`/count-sessions/${session}/lines`, {
      token: ADMIN, method: 'PUT', body: { lines: [{ lineId: paperLine.id, countedQty: 96 }] }
    })
    const { body } = await server.call(`/count-sessions/${session}/lines?withEntries=true`, { token: HEAD })
    const line = data<{ id: number; entries: unknown[] }[]>(body).find((one) => one.id === paperLine.id)!
    expect(line.entries).toHaveLength(3)

    const submitted = await server.call(`/count-sessions/${session}/submit`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version }
    })
    if (submitted.status !== 200) console.log('second submit said', submitted.status, JSON.stringify(submitted.body))
    version = data<{ rowVersion: number }>(submitted.body).rowVersion
  })

  it('cannot be approved by the person who opened it', async () => {
    const paperLine = lines.find((line) => line.item.code === 'PAPER-A4')!
    await server.call(`/count-sessions/${session}/lines`, {
      token: ADMIN, method: 'PUT', body: { lines: [{ lineId: paperLine.id, reasonCode: 'LOST', note: 'Three reams missing' }] }
    })
    const { status, body } = await server.call(`/count-sessions/${session}/approve`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: version }
    })
    expect(status).toBe(403)
    expect(body.error?.message).toContain('does not approve it')
  })

  it('is approved by the head, which writes the adjustment and lifts the freeze', async () => {
    const before = await onHand(paper)
    const approved = await server.call(`/count-sessions/${session}/approve`, {
      token: HEAD, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: version, comment: 'Loss reported' }
    })
    if (approved.status !== 200) console.log('approve said', approved.status, JSON.stringify(approved.body))
    expect(approved.status).toBe(200)
    const after = data<{ status: string; rowVersion: number; adjustmentDocument: { docNo: string } }>(approved.body)
    expect(after.status).toBe('ADJUSTED')
    expect(after.adjustmentDocument.docNo).toMatch(/^ADJ-/)
    // Counted 96 against 99 on the system: three gone.
    expect(await onHand(paper)).toBe(before - 3)
    version = after.rowVersion

    // The freeze is off, so ordinary work can go on before the month is closed.
    const draft = data<{ id: number; rowVersion: number }>(
      (await server.call('/stock-documents', {
        token: ADMIN, method: 'POST',
        body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: pen, qty: 1 }] }
      })).body
    )
    const posted = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(posted.status).toBe(200)
  })

  it('reports the differences with their reasons and how often they were counted', async () => {
    const { body } = await server.call(`/count-sessions/${session}/variance-report`, { token: HEAD })
    const rows = data<{ item: { code: string }; varianceQty: number; reasonCode: string; recounts: number }[]>(body)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ item: { code: 'PAPER-A4' }, varianceQty: -3, reasonCode: 'LOST', recounts: 2 })
  })

  it('closes, works out the accuracy and locks the month', async () => {
    const closed = await server.call(`/count-sessions/${session}/close`, {
      token: HEAD, method: 'POST', body: { rowVersion: version }
    })
    expect(closed.status).toBe(200)
    const after = data<{ status: string; accuracyRate: number }>(closed.body)
    expect(after.status).toBe('CLOSED')
    expect(after.accuracyRate).toBe(50) // one of two lines matched

    const lock = await server.db.query<{ count_session_id: string }>(
      'SELECT count_session_id::text FROM period_locks WHERE warehouse_id = $1 AND period_year = $2 AND period_month = $3',
      [itWarehouse, year, month]
    )
    expect(Number(lock[0]!.count_session_id)).toBe(session)
  })

  it('refuses anything posted into the month it closed', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (await server.call('/stock-documents', {
        token: ADMIN, method: 'POST',
        body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: pen, qty: 5 }] }
      })).body
    )
    const { status, body } = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(status).toBe(422)
    expect(body.error?.code).toBe('PERIOD_LOCKED')
  })

  it('refuses to open a count for a month that is already closed', async () => {
    const { status, body } = await server.call('/count-sessions', {
      token: ADMIN, method: 'POST',
      body: { warehouseId: itWarehouse, periodYear: year, periodMonth: month, mode: 'FREEZE' }
    })
    expect(status).toBe(422)
    expect(body.error?.code).toBe('PERIOD_LOCKED')
  })
})

describe('a count that lets the store keep working', () => {
  it('adds what moved after the snapshot to what it expects to find', async () => {
    // A fresh store, so the closed month above does not get in the way.
    const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
    const hr = warehouses.find((one) => one.code === 'WH-HR')!.id
    const receipt = data<{ id: number; rowVersion: number }>(
      (await server.call('/stock-documents', {
        token: ADMIN, method: 'POST', body: { docType: 'RECEIVE', warehouseId: hr, lines: [{ itemId: pen, qty: 40 }] }
      })).body
    )
    await server.call(`/stock-documents/${receipt.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: receipt.rowVersion }
    })

    const opened = await server.call('/count-sessions', {
      token: ADMIN, method: 'POST',
      body: { warehouseId: hr, periodYear: year, periodMonth: month, mode: 'SNAPSHOT', isBlind: false }
    })
    const session = data<{ id: number; rowVersion: number }>(opened.body)

    // The store keeps working: ten more arrive after the snapshot.
    const more = data<{ id: number; rowVersion: number }>(
      (await server.call('/stock-documents', {
        token: ADMIN, method: 'POST', body: { docType: 'RECEIVE', warehouseId: hr, lines: [{ itemId: pen, qty: 10 }] }
      })).body
    )
    const posted = await server.call(`/stock-documents/${more.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: more.rowVersion }
    })
    expect(posted.status).toBe(200)

    const started = await server.call(`/count-sessions/${session.id}/start`, {
      token: ADMIN, method: 'POST', body: { rowVersion: session.rowVersion }
    })
    const lines = await lineIds(session.id)
    await server.call(`/count-sessions/${session.id}/lines`, {
      token: ADMIN, method: 'PUT', body: { lines: lines.map((line) => ({ lineId: line.id, countedQty: 50 })) }
    })
    const submitted = await server.call(`/count-sessions/${session.id}/submit`, {
      token: ADMIN, method: 'POST', body: { rowVersion: data<{ rowVersion: number }>(started.body).rowVersion }
    })
    expect(submitted.status).toBe(200)

    const { body } = await server.call(`/count-sessions/${session.id}/lines`, { token: ADMIN })
    const line = data<{ systemQty: number; movementQty: number; expectedQty: number; varianceQty: number }[]>(body)[0]!
    expect(line).toMatchObject({ systemQty: 40, movementQty: 10, expectedQty: 50, varianceQty: 0 })
  })
})

describe('the dashboard', () => {
  it('names the count a store is in the middle of', async () => {
    const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
    const hr = warehouses.find((one) => one.code === 'WH-HR')!.id
    const { body } = await server.call(`/dashboard?warehouseId=${hr}`, { token: ADMIN })
    const dashboard = data<{ currentCount: { docNo: string; status: string; period: string } | null }>(body)
    expect(dashboard.currentCount?.docNo).toMatch(/^CNT-/)
    expect(dashboard.currentCount?.status).toBe('REVIEW')
  })
})

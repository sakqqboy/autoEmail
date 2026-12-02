/**
 * Moving stock over HTTP: receive, issue, transfer, return, adjust, write off,
 * reverse — and every way the system says no.
 *
 * The database's own rules are already tested against raw SQL in
 * `stock.test.ts` and `concurrency.test.ts`. What is tested here is the API on
 * top of them: that a keeper may and a stranger may not, that a draft moves
 * nothing, that the balance and the ledger say the same thing afterwards, that
 * an adjustment cannot be approved by whoever raised it, and that the same
 * posting sent twice moves the stock once.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer

const ADMIN = 't-admin' // TH5002, the bootstrap administrator, and IT's keeper
const KEEPER = 't-keeper' // keeps the HR store
const STAFF = 't-staff' // HR, no role at all

let itWarehouse = 0
let hrWarehouse = 0
let itMain = 0
let paper = 0
let laptop = 0
let pieceUnit = 0
let boxUnit = 0
let adminId = 0
let keeperId = 0

const data = <T>(body: { data?: unknown }): T => body.data as T
const uuid = (): string => `key-${Math.random().toString(36).slice(2)}-${Date.now()}`

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  // These fixtures exercise stock roles after IT has granted the department access.
  await server.db.query("UPDATE program_catalog SET scope='public' WHERE module_id LIKE 'asset-%'")
  await server.db.query("UPDATE department_program_access SET level='manage' WHERE module_id LIKE 'asset-%'")
  server.directory.set([
    person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: 'IT Department' }),
    person({ tcgUserId: 'u-keeper', employeeCode: 'TH7100', displayName: 'Keeper One', department: 'HR Department' }),
    person({ tcgUserId: 'u-staff', employeeCode: 'TH7001', displayName: 'Somchai Jaidee', department: 'HR Department' })
  ], 'u-admin')
  for (const token of [ADMIN, KEEPER, STAFF]) await server.call('/auth/me', { token })

  const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
  itWarehouse = warehouses.find((warehouse) => warehouse.code === 'WH-IT')!.id
  hrWarehouse = warehouses.find((warehouse) => warehouse.code === 'WH-HR')!.id
  itMain = data<{ id: number; code: string }[]>(
    (await server.call(`/warehouses/${itWarehouse}/locations`, { token: ADMIN })).body
  ).find((place) => place.code === 'MAIN')!.id

  const units = data<{ id: number; code: string }[]>((await server.call('/units', { token: ADMIN })).body)
  pieceUnit = units.find((unit) => unit.code === 'PCS')!.id
  boxUnit = units.find((unit) => unit.code === 'BOX')!.id
  const category = data<{ id: number; code: string }[]>((await server.call('/item-categories', { token: ADMIN })).body)
    .find((one) => one.code === 'GENERAL')!.id

  paper = data<{ id: number }>(
    (
      await server.call('/items', {
        token: ADMIN,
        method: 'POST',
        body: {
          code: 'PAPER-A4', nameEn: 'A4 paper', categoryId: category, baseUnitId: pieceUnit,
          itemType: 'CONSUMABLE', isShareable: true, units: [{ unitId: boxUnit, factorToBase: 500 }]
        }
      })
    ).body
  ).id
  laptop = data<{ id: number }>(
    (
      await server.call('/items', {
        token: ADMIN,
        method: 'POST',
        body: { code: 'LAPTOP', nameEn: 'Laptop', categoryId: category, baseUnitId: pieceUnit, itemType: 'ASSET' }
      })
    ).body
  ).id

  // The people whose roles the tests need.
  const people = data<{ id: number; employeeCode: string }[]>((await server.call('/users', { token: ADMIN })).body)
  adminId = people.find((one) => one.employeeCode === 'TH5002')!.id
  keeperId = people.find((one) => one.employeeCode === 'TH7100')!.id
  await server.call('/role-assignments', {
    token: ADMIN, method: 'POST', body: { userId: keeperId, role: 'STOCK_KEEPER', warehouseId: hrWarehouse }
  })
})

afterAll(async () => {
  await server?.close()
})

/** A receipt of `qty` base units into the IT store, posted. */
async function receive(qty: number, options: { token?: string; postingDate?: string } = {}): Promise<number> {
  const token = options.token ?? ADMIN
  const draft = data<{ id: number; rowVersion: number }>(
    (
      await server.call('/stock-documents', {
        token, method: 'POST',
        body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty }] }
      })
    ).body
  )
  const posted = await server.call(`/stock-documents/${draft.id}/post`, {
    token, method: 'POST', idempotencyKey: uuid(),
    body: { rowVersion: draft.rowVersion, ...(options.postingDate ? { postingDate: options.postingDate } : {}) }
  })
  expect(posted.status).toBe(200)
  return draft.id
}

async function onHand(itemId = paper, warehouseId = itWarehouse): Promise<number> {
  const rows = await server.db.query<{ qty: string }>(
    'SELECT coalesce(sum(qty), 0) AS qty FROM stock_balances WHERE item_id = $1 AND warehouse_id = $2',
    [itemId, warehouseId]
  )
  return Number(rows[0]!.qty)
}

describe('receiving', () => {
  it('writes a draft that moves nothing, then posts it', async () => {
    const created = await server.call('/stock-documents', {
      token: ADMIN,
      method: 'POST',
      body: {
        docType: 'RECEIVE',
        warehouseId: itWarehouse,
        remark: 'Delivery note DN-1',
        lines: [{ itemId: paper, unitId: boxUnit, qty: 2 }]
      }
    })
    expect(created.status).toBe(201)
    const draft = data<{ id: number; docNo: string; status: string; rowVersion: number; lines: { qtyBase: number }[] }>(created.body)
    expect(draft.docNo).toMatch(/^RCV-\d{6}-\d{4,}$/)
    expect(draft.status).toBe('DRAFT')
    expect(draft.lines[0]?.qtyBase).toBe(1000)
    expect(await onHand()).toBe(0)

    const posted = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(posted.status).toBe(200)
    expect(data<{ status: string; postingDate: string }>(posted.body).status).toBe('POSTED')
    expect(await onHand()).toBe(1000)
  })

  it('shows the movement on the item, with the balance after it', async () => {
    const { body } = await server.call(`/items/${paper}/ledger?warehouseId=${itWarehouse}`, { token: ADMIN })
    const entries = data<{ movementType: string; qtyChange: number; balanceAfter: number }[]>(body)
    expect(entries[0]).toMatchObject({ movementType: 'RECEIPT', qtyChange: 1000, balanceAfter: 1000 })
  })

  it('refuses somebody who keeps no store', async () => {
    const { status, body } = await server.call('/stock-documents', {
      token: STAFF,
      method: 'POST',
      body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1 }] }
    })
    expect(status).toBe(403)
    expect(body.error?.message).toContain('keeper')
  })

  it('refuses a unit the item is not counted in', async () => {
    const { status, body } = await server.call('/stock-documents', {
      token: ADMIN,
      method: 'POST',
      body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: laptop, unitId: boxUnit, qty: 1 }] }
    })
    expect(status).toBe(400)
    expect(body.error?.details?.[0]?.field).toBe('lines[0].unitId')
  })

  it('refuses a posting date in the future', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1 }] }
        })
      ).body
    )
    const tomorrow = new Date(Date.now() + 36 * 3600_000).toISOString().slice(0, 10)
    const { status } = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion, postingDate: tomorrow }
    })
    expect(status).toBe(400)
    expect(await onHand()).toBe(1000)
  })
})

describe('issuing', () => {
  it('takes stock out and leaves the ledger and the balance agreeing', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 300 }] }
        })
      ).body
    )
    await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(await onHand()).toBe(700)

    const sum = await server.db.query<{ total: string }>(
      'SELECT sum(qty_change) AS total FROM stock_ledger WHERE item_id = $1 AND warehouse_id = $2',
      [paper, itWarehouse]
    )
    expect(Number(sum[0]!.total)).toBe(700)
  })

  it('refuses to issue more than there is, and says how much there is', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 5000 }] }
        })
      ).body
    )
    const { status, body } = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(status).toBe(422)
    expect(body.error?.code).toBe('INSUFFICIENT_STOCK')
    expect(await onHand()).toBe(700)

    // The document is untouched, so it can be corrected and posted again.
    const after = data<{ status: string }>((await server.call(`/stock-documents/${draft.id}`, { token: ADMIN })).body)
    expect(after.status).toBe('DRAFT')
  })

  it('returns part of an issue, and refuses more than was issued', async () => {
    const issue = data<{ id: number; rowVersion: number; lines: { id: number }[] }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 100 }] }
        })
      ).body
    )
    await server.call(`/stock-documents/${issue.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: issue.rowVersion }
    })
    const issuedLine = issue.lines[0]!.id

    const back = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: {
            docType: 'RETURN', warehouseId: itWarehouse, refDocumentId: issue.id,
            lines: [{ itemId: paper, qty: 40, refLineId: issuedLine }]
          }
        })
      ).body
    )
    await server.call(`/stock-documents/${back.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: back.rowVersion }
    })
    expect(await onHand()).toBe(640)

    const tooMuch = await server.call('/stock-documents', {
      token: ADMIN, method: 'POST',
      body: {
        docType: 'RETURN', warehouseId: itWarehouse, refDocumentId: issue.id,
        lines: [{ itemId: paper, qty: 70, refLineId: issuedLine }]
      }
    })
    expect(tooMuch.status).toBe(400)
    expect(tooMuch.body.error?.message).toContain('More is being returned')
  })
})

describe('adjustments', () => {
  let adjustment = 0
  let version = 0

  it('goes for approval rather than posting straight away', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: {
            docType: 'ADJUST', warehouseId: itWarehouse, reasonCode: 'DAMAGED',
            remark: 'Water leak', lines: [{ itemId: paper, qty: 40, adjustSign: -1 }]
          }
        })
      ).body
    )
    adjustment = draft.id

    const early = await server.call(`/stock-documents/${adjustment}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(early.status).toBe(409)

    const submitted = await server.call(`/stock-documents/${adjustment}/submit`, {
      token: ADMIN, method: 'POST', body: { rowVersion: draft.rowVersion }
    })
    expect(data<{ status: string }>(submitted.body).status).toBe('WAITING_APPROVAL')
    version = data<{ rowVersion: number }>(submitted.body).rowVersion
  })

  it('cannot be approved by the person who raised it', async () => {
    const { status, body } = await server.call(`/stock-documents/${adjustment}/approve`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version }
    })
    expect(status).toBe(403)
    expect(body.error?.message).toContain('cannot approve')
  })

  it('is approved by a head, then posted, and the stock moves once', async () => {
    // The IT department's head, who did not raise it.
    await server.db.query(
      `INSERT INTO role_assignments (user_id, role_code, department_id, assigned_by)
       SELECT $1, 'DEPT_HEAD', w.department_id, $1 FROM warehouses w WHERE w.id = $2`,
      [keeperId, itWarehouse]
    )
    const approved = await server.call(`/stock-documents/${adjustment}/approve`, {
      token: KEEPER, method: 'POST', body: { rowVersion: version }
    })
    expect(approved.status).toBe(200)
    const ready = data<{ status: string; rowVersion: number }>(approved.body)
    expect(ready.status).toBe('APPROVED')

    const before = await onHand()
    const posted = await server.call(`/stock-documents/${adjustment}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: ready.rowVersion }
    })
    expect(posted.status).toBe(200)
    expect(await onHand()).toBe(before - 40)
  })

  it('refuses an adjustment with no reason', async () => {
    const { status, body } = await server.call('/stock-documents', {
      token: ADMIN, method: 'POST',
      body: { docType: 'ADJUST', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1, adjustSign: 1 }] }
    })
    expect(status).toBe(400)
    expect(body.error?.details?.[0]?.field).toBe('reasonCode')
  })
})

describe('transfers', () => {
  let transfer = 0

  it('leaves the sending store when posted and arrives only when received', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'TRANSFER', warehouseId: itWarehouse, toWarehouseId: hrWarehouse, lines: [{ itemId: paper, qty: 100 }] }
        })
      ).body
    )
    transfer = draft.id
    const before = await onHand()

    const dispatched = await server.call(`/stock-documents/${transfer}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(data<{ status: string }>(dispatched.body).status).toBe('IN_TRANSIT')
    expect(await onHand()).toBe(before - 100)
    expect(await onHand(paper, hrWarehouse)).toBe(0)

    const inTransit = data<{ rowVersion: number }>(dispatched.body).rowVersion
    const refused = await server.call(`/stock-documents/${transfer}/confirm-receipt`, {
      token: STAFF, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: inTransit }
    })
    expect(refused.status).toBe(403)

    const received = await server.call(`/stock-documents/${transfer}/confirm-receipt`, {
      token: KEEPER, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: inTransit }
    })
    expect(received.status).toBe(200)
    expect(data<{ status: string }>(received.body).status).toBe('POSTED')
    expect(await onHand(paper, hrWarehouse)).toBe(100)
  })

  it('is on the receiving store\'s incoming list while it is on its way', async () => {
    const { body } = await server.call(`/stock-documents?warehouseId=${hrWarehouse}&incoming=true`, { token: KEEPER })
    expect(data<{ id: number }[]>(body).map((document) => document.id)).toContain(transfer)
  })

  it('refuses a transfer to the same store', async () => {
    const { status, body } = await server.call('/stock-documents', {
      token: ADMIN, method: 'POST',
      body: { docType: 'TRANSFER', warehouseId: itWarehouse, toWarehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1 }] }
    })
    expect(status).toBe(400)
    expect(body.error?.details?.[0]?.field).toBe('toWarehouseId')
  })
})

describe('tracked assets', () => {
  it('names its pieces when it is received, and follows each one out again', async () => {
    const draft = data<{ id: number; rowVersion: number; lines: { id: number }[] }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: laptop, qty: 2 }] }
        })
      ).body
    )
    const lineId = draft.lines[0]!.id

    const unnamed = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
    })
    expect(unnamed.status).toBe(400)
    expect(unnamed.body.error?.message).toContain('names 0')

    const posted = await server.call(`/stock-documents/${draft.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(),
      body: {
        rowVersion: draft.rowVersion,
        newAssetUnits: [{ lineId, units: [{ assetTag: 'IT-NB-0041', serialNo: 'PF3ZK21A' }, { assetTag: 'IT-NB-0042' }] }]
      }
    })
    expect(posted.status).toBe(200)
    expect(await onHand(laptop)).toBe(2)

    const pieces = await server.db.query<{ id: number; asset_tag: string; status: string }>(
      'SELECT id::int, asset_tag, status FROM asset_units WHERE item_id = $1 ORDER BY asset_tag',
      [laptop]
    )
    expect(pieces.map((piece) => [piece.asset_tag, piece.status])).toEqual([
      ['IT-NB-0041', 'IN_STOCK'],
      ['IT-NB-0042', 'IN_STOCK']
    ])

    // Issuing one names the piece, and the register follows it.
    const issue = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: laptop, qty: 1, assetUnitIds: [pieces[0]!.id] }] }
        })
      ).body
    )
    await server.call(`/stock-documents/${issue.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: issue.rowVersion }
    })
    const after = await server.db.query<{ status: string; holder: string | null }>(
      'SELECT status, holder_department_id::text AS holder FROM asset_units WHERE id = $1',
      [pieces[0]!.id]
    )
    expect(after[0]).toMatchObject({ status: 'ISSUED' })
    expect(after[0]!.holder).not.toBeNull()
    expect(await onHand(laptop)).toBe(1)
  })

  it('refuses a piece that is not in this store', async () => {
    const issued = await server.db.query<{ id: number }>(
      "SELECT id::int FROM asset_units WHERE status = 'ISSUED' LIMIT 1"
    )
    const { status, body } = await server.call('/stock-documents', {
      token: ADMIN, method: 'POST',
      body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: laptop, qty: 1, assetUnitIds: [issued[0]!.id] }] }
    })
    expect(status).toBe(400)
    expect(body.error?.message).toContain('not in this store')
  })
})

describe('undoing what was posted', () => {
  it('reverses a receipt with a mirror document, and only once', async () => {
    const receipt = await receive(500)
    const before = await onHand()

    const reversal = await server.call(`/stock-documents/${receipt}/reverse`, {
      token: ADMIN, method: 'POST', body: { reason: 'Received into the wrong store' }
    })
    expect(reversal.status).toBe(201)
    const mirror = data<{ id: number; rowVersion: number; status: string; reversalOf: { docNo: string } }>(reversal.body)
    expect(mirror.status).toBe('DRAFT')
    expect(mirror.reversalOf.docNo).toMatch(/^RCV-/)
    expect(await onHand()).toBe(before)

    const posted = await server.call(`/stock-documents/${mirror.id}/post`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: mirror.rowVersion }
    })
    expect(posted.status).toBe(200)
    expect(await onHand()).toBe(before - 500)

    const again = await server.call(`/stock-documents/${receipt}/reverse`, {
      token: ADMIN, method: 'POST', body: { reason: 'Twice' }
    })
    expect(again.status).toBe(409)
  })

  it('cancels a draft, and refuses to cancel a posted document', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 5 }] }
        })
      ).body
    )
    const cancelled = await server.call(`/stock-documents/${draft.id}/cancel`, {
      token: ADMIN, method: 'POST', body: { rowVersion: draft.rowVersion, reason: 'Entered twice' }
    })
    expect(data<{ status: string; cancelReason: string }>(cancelled.body)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Entered twice'
    })

    const posted = await receive(10)
    const refused = await server.call(`/stock-documents/${posted}/cancel`, {
      token: ADMIN, method: 'POST', body: { rowVersion: 2, reason: 'No' }
    })
    expect(refused.status).toBe(409)
  })
})

describe('two people at once', () => {
  it('moves the stock once when the same posting is sent twice', async () => {
    const draft = data<{ id: number; rowVersion: number }>(
      (
        await server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 25 }] }
        })
      ).body
    )
    const before = await onHand()
    const key = uuid()
    const body = { rowVersion: draft.rowVersion }

    const [first, second] = await Promise.all([
      server.call(`/stock-documents/${draft.id}/post`, { token: ADMIN, method: 'POST', idempotencyKey: key, body }),
      server.call(`/stock-documents/${draft.id}/post`, { token: ADMIN, method: 'POST', idempotencyKey: key, body })
    ])
    // One of them did the work; the other either waited for it or was told it
    // was already running. Neither moved the stock a second time.
    const statuses = [first.status, second.status].sort()
    expect(statuses[0]).toBe(200)
    expect([200, 409]).toContain(statuses[1])
    expect(await onHand()).toBe(before - 25)
  })

  it('refuses the same key for a different request', async () => {
    const key = uuid()
    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 10)
    const first = await receiveWithKey(key, today)
    expect(first.status).toBe(200)
    const other = await receiveWithKey(key, yesterday)
    expect(other.status).toBe(400)
    expect(other.body.error?.message).toContain('Idempotency-Key')
  })

  it('lets only one of two racing issues take the last of the stock', async () => {
    // Bring the balance to exactly 30, then try to issue 20 twice at once.
    const balance = await onHand()
    if (balance > 30) {
      const draft = data<{ id: number; rowVersion: number }>(
        (
          await server.call('/stock-documents', {
            token: ADMIN, method: 'POST',
            body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: balance - 30 }] }
          })
        ).body
      )
      await server.call(`/stock-documents/${draft.id}/post`, {
        token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
      })
    }
    expect(await onHand()).toBe(30)

    const drafts = await Promise.all(
      [0, 1].map(async () =>
        data<{ id: number; rowVersion: number }>(
          (
            await server.call('/stock-documents', {
              token: ADMIN, method: 'POST',
              body: { docType: 'ISSUE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 20 }] }
            })
          ).body
        )
      )
    )
    const results = await Promise.all(
      drafts.map((draft) =>
        server.call(`/stock-documents/${draft.id}/post`, {
          token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: draft.rowVersion }
        })
      )
    )
    const codes = results.map((result) => result.status).sort()
    expect(codes).toEqual([200, 422])
    expect(await onHand()).toBe(10)
  })

  it('gives every document its own number, with no gaps, when several are saved at once', async () => {
    const before = await server.db.query<{ last: number }>(
      "SELECT coalesce(max(last_no), 0) AS last FROM document_sequences WHERE prefix = 'RCV'"
    )
    const created = await Promise.all(
      Array.from({ length: 8 }, () =>
        server.call('/stock-documents', {
          token: ADMIN, method: 'POST',
          body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 1 }] }
        })
      )
    )
    const numbers = created.map((result) => data<{ docNo: string }>(result.body).docNo)
    expect(new Set(numbers).size).toBe(8)
    const after = await server.db.query<{ last: number }>(
      "SELECT max(last_no) AS last FROM document_sequences WHERE prefix = 'RCV'"
    )
    expect(Number(after[0]!.last)).toBe(Number(before[0]!.last) + 8)
  })
})

/** Posts a receipt with a given key, varying only the posting date. */
async function receiveWithKey(key: string, postingDate: string): Promise<{ status: number; body: { error?: { message?: string } } }> {
  const draft = data<{ id: number; rowVersion: number }>(
    (
      await server.call('/stock-documents', {
        token: ADMIN, method: 'POST',
        body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, qty: 5 }] }
      })
    ).body
  )
  return server.call(`/stock-documents/${draft.id}/post`, {
    token: ADMIN, method: 'POST', idempotencyKey: key, body: { rowVersion: draft.rowVersion, postingDate }
  })
}

describe('what the store shows', () => {
  it('lists the balances of the store, and keeps another department out', async () => {
    const mine = await server.call(`/stock/balances?warehouseId=${itWarehouse}&pageSize=50`, { token: ADMIN })
    expect(mine.status).toBe(200)
    const rows = data<{ item: { code: string }; qty: number }[]>(mine.body)
    expect(rows.map((row) => row.item.code)).toContain('PAPER-A4')
    expect(mine.body.meta?.total).toBeGreaterThan(0)

    const theirs = await server.call(`/stock/balances?warehouseId=${itWarehouse}`, { token: STAFF })
    expect(theirs.status).toBe(403)
  })

  it('counts what the dashboard shows for the store', async () => {
    const { body } = await server.call(`/dashboard?warehouseId=${itWarehouse}`, { token: ADMIN })
    const dashboard = data<{ warehouse: { code: string }; stock: { itemCount: number }; incomingTransfers: number }>(body)
    expect(dashboard.warehouse.code).toBe('WH-IT')
    expect(dashboard.stock.itemCount).toBeGreaterThan(0)
    expect(dashboard.incomingTransfers).toBe(0)
  })

  it('shows the whole ledger of the store, newest first', async () => {
    const { body } = await server.call(`/stock/ledger?warehouseId=${itWarehouse}&pageSize=5`, { token: ADMIN })
    const entries = data<{ entryAt: string }[]>(body)
    expect(entries.length).toBe(5)
    expect(Date.parse(entries[0]!.entryAt)).toBeGreaterThanOrEqual(Date.parse(entries[4]!.entryAt))
  })
})

describe('the audit trail', () => {
  it('records who posted what, with the trace of the request', async () => {
    const rows = await server.db.query<{ action: string; user_id: string; trace_id: string }>(
      `SELECT action, user_id::text, trace_id FROM audit_logs
       WHERE entity = 'stock_documents' AND action LIKE 'STATUS:%' ORDER BY id DESC LIMIT 1`
    )
    expect(rows[0]?.action).toMatch(/^STATUS:/)
    expect(rows[0]?.user_id).toBe(String(adminId))
    expect(rows[0]?.trace_id).toMatch(/^[0-9a-f]{12}$/)
  })
})

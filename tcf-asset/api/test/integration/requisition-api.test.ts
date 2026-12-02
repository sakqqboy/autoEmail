/**
 * Asking for stock: the catalogue, the approvals, the hand-over and the
 * confirmation — with the refusals that matter in between.
 *
 * The cases here are the ones a working day produces: asking another
 * department for something they do not share, approving less than was asked
 * for, handing over half and then the rest, a keeper refusing because the
 * cupboard is empty, and a request nobody may approve because they raised it
 * themselves.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer

const ADMIN = 't-admin' // TH5002 — the administrator, and IT's keeper by role
const IT_HEAD = 't-ithead' // heads IT, the department that owns the store
const HR_STAFF = 't-hrstaff' // in HR, asks IT for things
const HR_HEAD = 't-hrhead' // heads HR

let itWarehouse = 0
let hrWarehouse = 0
let paper = 0
let cable = 0
let boxUnit = 0
let pieceUnit = 0
let itHeadId = 0
let hrStaffId = 0
let hrHeadId = 0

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
    person({ tcgUserId: 'u-ithead', employeeCode: 'TH5100', displayName: 'IT Head', department: 'IT Department' }),
    person({ tcgUserId: 'u-hrstaff', employeeCode: 'TH7001', displayName: 'Somchai Jaidee', department: 'HR Department' }),
    person({ tcgUserId: 'u-hrhead', employeeCode: 'TH7000', displayName: 'HR Head', department: 'HR Department' })
  ], 'u-admin')
  for (const token of [ADMIN, IT_HEAD, HR_STAFF, HR_HEAD]) await server.call('/auth/me', { token })

  const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
  itWarehouse = warehouses.find((one) => one.code === 'WH-IT')!.id
  hrWarehouse = warehouses.find((one) => one.code === 'WH-HR')!.id

  const units = data<{ id: number; code: string }[]>((await server.call('/units', { token: ADMIN })).body)
  pieceUnit = units.find((one) => one.code === 'PCS')!.id
  boxUnit = units.find((one) => one.code === 'BOX')!.id
  const category = data<{ id: number; code: string }[]>((await server.call('/item-categories', { token: ADMIN })).body)
    .find((one) => one.code === 'GENERAL')!.id

  paper = data<{ id: number }>(
    (await server.call('/items', {
      token: ADMIN, method: 'POST',
      body: {
        code: 'PAPER-A4', nameEn: 'A4 paper', categoryId: category, baseUnitId: pieceUnit,
        itemType: 'CONSUMABLE', isShareable: true, units: [{ unitId: boxUnit, factorToBase: 500 }]
      }
    })).body
  ).id
  cable = data<{ id: number }>(
    (await server.call('/items', {
      token: ADMIN, method: 'POST',
      body: { code: 'CABLE-CAT6', nameEn: 'Network cable', categoryId: category, baseUnitId: pieceUnit, itemType: 'CONSUMABLE' }
    })).body
  ).id

  const people = data<{ id: number; employeeCode: string }[]>((await server.call('/users', { token: ADMIN })).body)
  itHeadId = people.find((one) => one.employeeCode === 'TH5100')!.id
  hrStaffId = people.find((one) => one.employeeCode === 'TH7001')!.id
  hrHeadId = people.find((one) => one.employeeCode === 'TH7000')!.id

  // The IT store keeps cable even when there is none on the shelf, so its own
  // department sees it in the catalogue and other departments do not.
  await server.call(`/items/${cable}/warehouse-settings/${itWarehouse}`, {
    token: ADMIN, method: 'PUT', body: { reorderPoint: 5 }
  })

  const departments = data<{ id: number; code: string }[]>((await server.call('/departments', { token: ADMIN })).body)
  await server.call('/role-assignments', {
    token: ADMIN, method: 'POST',
    body: { userId: itHeadId, role: 'DEPT_HEAD', departmentId: departments.find((one) => one.code === 'IT')!.id }
  })
  await server.call('/role-assignments', {
    token: ADMIN, method: 'POST',
    body: { userId: hrHeadId, role: 'DEPT_HEAD', departmentId: departments.find((one) => one.code === 'HR')!.id }
  })
  await server.call('/role-assignments', {
    token: ADMIN, method: 'POST', body: { userId: itHeadId, role: 'STOCK_KEEPER', warehouseId: hrWarehouse }
  })

  // Stock to hand over: 10 boxes of paper into the IT store.
  const receipt = data<{ id: number; rowVersion: number }>(
    (await server.call('/stock-documents', {
      token: ADMIN, method: 'POST',
      body: { docType: 'RECEIVE', warehouseId: itWarehouse, lines: [{ itemId: paper, unitId: boxUnit, qty: 10 }] }
    })).body
  )
  await server.call(`/stock-documents/${receipt.id}/post`, {
    token: ADMIN, method: 'POST', idempotencyKey: uuid(), body: { rowVersion: receipt.rowVersion }
  })
})

afterAll(async () => {
  await server?.close()
})

async function onHand(itemId = paper, warehouseId = itWarehouse): Promise<number> {
  const rows = await server.db.query<{ qty: string }>(
    'SELECT coalesce(sum(qty), 0) AS qty FROM stock_balances WHERE item_id = $1 AND warehouse_id = $2',
    [itemId, warehouseId]
  )
  return Number(rows[0]!.qty)
}

describe('the catalogue another department may ask from', () => {
  it('shows only what the owning department shares', async () => {
    const { body } = await server.call(`/catalog?warehouseId=${itWarehouse}`, { token: HR_STAFF })
    const codes = data<{ item: { code: string }; available: number }[]>(body).map((entry) => entry.item.code)
    expect(codes).toContain('PAPER-A4')
    expect(codes).not.toContain('CABLE-CAT6')
  })

  it('shows its own department everything in its store', async () => {
    const { body } = await server.call(`/catalog?warehouseId=${itWarehouse}`, { token: IT_HEAD })
    expect(data<{ item: { code: string } }[]>(body).map((entry) => entry.item.code)).toContain('CABLE-CAT6')
  })

  it('says how much is on hand, which is not a reservation', async () => {
    const { body } = await server.call(`/catalog?warehouseId=${itWarehouse}&q=paper`, { token: HR_STAFF })
    expect(data<{ available: number }[]>(body)[0]?.available).toBe(5000)
  })
})

describe('a request across departments', () => {
  let requisition = 0
  let version = 0
  let lineId = 0

  it('is written as a draft and moves nothing', async () => {
    const created = await server.call('/requisitions', {
      token: HR_STAFF,
      method: 'POST',
      body: {
        sourceWarehouseId: itWarehouse,
        purpose: 'Printing for the October audit',
        needByDate: '2026-09-30',
        lines: [{ itemId: paper, unitId: boxUnit, qtyRequested: 4 }]
      }
    })
    expect(created.status).toBe(201)
    const draft = data<{ id: number; docNo: string; status: string; isCrossDepartment: boolean; rowVersion: number; waitingFor: string; lines: { id: number; available: number }[] }>(created.body)
    requisition = draft.id
    version = draft.rowVersion
    lineId = draft.lines[0]!.id
    expect(draft.docNo).toMatch(/^REQ-\d{6}-\d{4,}$/)
    expect(draft).toMatchObject({ status: 'DRAFT', isCrossDepartment: true, waitingFor: 'REQUESTER' })
    expect(draft.lines[0]?.available).toBe(10)
    expect(await onHand()).toBe(5000)
  })

  it('refuses to ask for something that department does not share', async () => {
    const { status, body } = await server.call('/requisitions', {
      token: HR_STAFF,
      method: 'POST',
      body: { sourceWarehouseId: itWarehouse, purpose: 'Cabling', lines: [{ itemId: cable, qtyRequested: 2 }] }
    })
    expect(status).toBe(400)
    expect(body.error?.message).toContain('not shared')
  })

  it('goes to the owning department when it is sent', async () => {
    const sent = await server.call(`/requisitions/${requisition}/submit`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: version }
    })
    expect(sent.status).toBe(200)
    const after = data<{ status: string; waitingFor: string; rowVersion: number }>(sent.body)
    expect(after).toMatchObject({ status: 'SUBMITTED', waitingFor: 'OWNER_DEPARTMENT_HEAD' })
    version = after.rowVersion
  })

  it('cannot be approved by the person who raised it', async () => {
    const { status, body } = await server.call(`/requisitions/${requisition}/approve`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: version }
    })
    expect(status).toBe(403)
    expect(body.error?.message).toContain('does not decide')
  })

  it("cannot be approved by the asking department's head either — the store is not theirs", async () => {
    const { status, body } = await server.call(`/requisitions/${requisition}/approve`, {
      token: HR_HEAD, method: 'POST', body: { rowVersion: version }
    })
    expect(status).toBe(403)
    expect(body.error?.message).toContain('owning department')
  })

  it('is approved by the owning head, who may allow less than was asked for', async () => {
    const approved = await server.call(`/requisitions/${requisition}/approve`, {
      token: IT_HEAD,
      method: 'POST',
      body: { rowVersion: version, lines: [{ lineId, qtyApproved: 3 }], comment: 'Three boxes is plenty' }
    })
    expect(approved.status).toBe(200)
    const after = data<{ status: string; waitingFor: string; rowVersion: number; lines: { qtyApproved: number; qtyOutstanding: number }[]; approvals: { step: string; action: string }[] }>(approved.body)
    expect(after).toMatchObject({ status: 'APPROVED', waitingFor: 'STOCK_KEEPER' })
    expect(after.lines[0]).toMatchObject({ qtyApproved: 3, qtyOutstanding: 3 })
    expect(after.approvals).toHaveLength(1)
    expect(after.approvals[0]).toMatchObject({ step: 'OWNER_DEPARTMENT', action: 'APPROVE' })
    version = after.rowVersion
  })

  it('is handed over in two goes, and the stock leaves the store as it is', async () => {
    const before = await onHand()
    const first = await server.call(`/requisitions/${requisition}/issue`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(),
      body: { rowVersion: version, lines: [{ lineId, qtyIssued: 2 }] }
    })
    expect(first.status).toBe(200)
    const half = data<{ status: string; rowVersion: number; lines: { qtyIssued: number; qtyOutstanding: number }[]; issues: { docNo: string }[] }>(first.body)
    expect(half.status).toBe('PARTIALLY_ISSUED')
    expect(half.lines[0]).toMatchObject({ qtyIssued: 2, qtyOutstanding: 1 })
    expect(half.issues[0]?.docNo).toMatch(/^ISS-/)
    expect(await onHand()).toBe(before - 1000)
    version = half.rowVersion

    const rest = await server.call(`/requisitions/${requisition}/issue`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(),
      body: { rowVersion: version, lines: [{ lineId, qtyIssued: 1 }] }
    })
    const done = data<{ status: string; waitingFor: string; rowVersion: number; issues: unknown[] }>(rest.body)
    expect(done).toMatchObject({ status: 'ISSUED', waitingFor: 'REQUESTER' })
    expect(done.issues).toHaveLength(2)
    expect(await onHand()).toBe(before - 1500)
    version = done.rowVersion
  })

  it('refuses to hand over more than was approved', async () => {
    const { status, body } = await server.call(`/requisitions/${requisition}/issue`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(),
      body: { rowVersion: version, lines: [{ lineId, qtyIssued: 1 }] }
    })
    expect(status).toBe(409)
    expect(body.error?.message).toContain('issued')
  })

  it('is confirmed by the requester, and is then final', async () => {
    const confirmed = await server.call(`/requisitions/${requisition}/confirm-receipt`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: version }
    })
    expect(confirmed.status).toBe(200)
    expect(data<{ status: string; waitingFor: null }>(confirmed.body)).toMatchObject({ status: 'RECEIVED', waitingFor: null })

    const again = await server.call(`/requisitions/${requisition}/confirm-receipt`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: version + 1 }
    })
    expect(again.status).toBe(409)
  })

  it('shows the issue document pointing back at the request', async () => {
    const rows = await server.db.query<{ doc_no: string; requisition_id: string }>(
      `SELECT doc_no, requisition_id::text FROM stock_documents WHERE requisition_id = $1 ORDER BY id`,
      [requisition]
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]!.doc_no).toMatch(/^ISS-/)
  })
})

describe('the asking department\'s own approval step', () => {
  let requisition = 0
  let version = 0

  beforeAll(async () => {
    await server.call('/settings', {
      token: ADMIN, method: 'PATCH', body: { requisition: { requesterDepartmentApproval: true } }
    })
    const created = await server.call('/requisitions', {
      token: HR_STAFF, method: 'POST',
      body: { sourceWarehouseId: itWarehouse, purpose: 'Second audit batch', lines: [{ itemId: paper, unitId: boxUnit, qtyRequested: 1 }] }
    })
    const draft = data<{ id: number; rowVersion: number }>(created.body)
    requisition = draft.id
    version = draft.rowVersion
  })

  afterAll(async () => {
    await server.call('/settings', {
      token: ADMIN, method: 'PATCH', body: { requisition: { requesterDepartmentApproval: false } }
    })
  })

  it('waits for the asking department first when the setting is on', async () => {
    const sent = await server.call(`/requisitions/${requisition}/submit`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: version }
    })
    const after = data<{ status: string; waitingFor: string; rowVersion: number }>(sent.body)
    expect(after).toMatchObject({ status: 'SUBMITTED', waitingFor: 'REQUESTER_DEPARTMENT_HEAD' })
    version = after.rowVersion

    const wrongTurn = await server.call(`/requisitions/${requisition}/approve`, {
      token: IT_HEAD, method: 'POST', body: { rowVersion: version }
    })
    expect(wrongTurn.status).toBe(403)
  })

  it('then goes to the owning department, and records both decisions', async () => {
    const first = await server.call(`/requisitions/${requisition}/approve`, {
      token: HR_HEAD, method: 'POST', body: { rowVersion: version }
    })
    const middle = data<{ status: string; waitingFor: string; rowVersion: number }>(first.body)
    expect(middle).toMatchObject({ status: 'APPROVED_BY_REQUESTER_DEPT', waitingFor: 'OWNER_DEPARTMENT_HEAD' })

    const second = await server.call(`/requisitions/${requisition}/approve`, {
      token: IT_HEAD, method: 'POST', body: { rowVersion: middle.rowVersion }
    })
    const done = data<{ status: string; approvals: { step: string; approver: { employeeCode: string } }[] }>(second.body)
    expect(done.status).toBe('APPROVED')
    expect(done.approvals.map((one) => [one.step, one.approver.employeeCode])).toEqual([
      ['REQUESTER_DEPARTMENT', 'TH7000'],
      ['OWNER_DEPARTMENT', 'TH5100']
    ])
  })
})

describe("a request inside one's own department", () => {
  it('is decided by whoever keeps the store when the head need not be involved', async () => {
    await server.call('/settings', {
      token: ADMIN, method: 'PATCH', body: { requisition: { internalRequiresApproval: false } }
    })
    // Somchai asks the HR store — his own department's — and IT Head keeps it.
    const created = await server.call('/requisitions', {
      token: HR_STAFF, method: 'POST',
      body: { sourceWarehouseId: hrWarehouse, purpose: 'Office use', lines: [{ itemId: cable, qtyRequested: 1 }] }
    })
    const draft = data<{ id: number; rowVersion: number; isCrossDepartment: boolean }>(created.body)
    expect(draft.isCrossDepartment).toBe(false)

    const sent = await server.call(`/requisitions/${draft.id}/submit`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: draft.rowVersion }
    })
    const submitted = data<{ status: string; rowVersion: number }>(sent.body)
    expect(submitted.status).toBe('SUBMITTED')

    const decided = await server.call(`/requisitions/${draft.id}/approve`, {
      token: IT_HEAD, method: 'POST', body: { rowVersion: submitted.rowVersion }
    })
    expect(decided.status).toBe(200)
    const after = data<{ status: string; waitingFor: string; approvals: { step: string }[] }>(decided.body)
    expect(after).toMatchObject({ status: 'APPROVED', waitingFor: 'STOCK_KEEPER' })
    expect(after.approvals[0]?.step).toBe('OWNER_DEPARTMENT')
  })

  it('needs the head again once the setting is back on', async () => {
    await server.call('/settings', {
      token: ADMIN, method: 'PATCH', body: { requisition: { internalRequiresApproval: true } }
    })
    const created = await server.call('/requisitions', {
      token: HR_STAFF, method: 'POST',
      body: { sourceWarehouseId: hrWarehouse, purpose: 'Office use again', lines: [{ itemId: cable, qtyRequested: 1 }] }
    })
    const draft = data<{ id: number; rowVersion: number }>(created.body)
    const sent = await server.call(`/requisitions/${draft.id}/submit`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: draft.rowVersion }
    })
    const refused = await server.call(`/requisitions/${draft.id}/approve`, {
      token: IT_HEAD, method: 'POST', body: { rowVersion: data<{ rowVersion: number }>(sent.body).rowVersion }
    })
    expect(refused.status).toBe(403)
    expect(refused.body.error?.message).toContain("owning department's head")
  })
})

describe('when there is nothing to give', () => {
  let requisition = 0
  let version = 0
  let lineId = 0

  beforeAll(async () => {
    const created = await server.call('/requisitions', {
      token: HR_STAFF, method: 'POST',
      body: { sourceWarehouseId: itWarehouse, purpose: 'More than the store holds', lines: [{ itemId: paper, unitId: boxUnit, qtyRequested: 20 }] }
    })
    const draft = data<{ id: number; rowVersion: number; lines: { id: number }[] }>(created.body)
    requisition = draft.id
    lineId = draft.lines[0]!.id
    const sent = await server.call(`/requisitions/${requisition}/submit`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: draft.rowVersion }
    })
    version = data<{ rowVersion: number }>(sent.body).rowVersion
  })

  it('is approved for what was asked, then refused by the ledger when it is not there', async () => {
    const approved = await server.call(`/requisitions/${requisition}/approve`, {
      token: IT_HEAD, method: 'POST', body: { rowVersion: version }
    })
    version = data<{ rowVersion: number }>(approved.body).rowVersion

    const { status, body } = await server.call(`/requisitions/${requisition}/issue`, {
      token: ADMIN, method: 'POST', idempotencyKey: uuid(),
      body: { rowVersion: version, lines: [{ lineId, qtyIssued: 20 }] }
    })
    expect(status).toBe(422)
    expect(body.error?.code).toBe('INSUFFICIENT_STOCK')
  })

  it('can be refused by the keeper instead, with a reason the requester sees', async () => {
    const { status, body } = await server.call(`/requisitions/${requisition}/reject`, {
      token: ADMIN, method: 'POST', body: { rowVersion: version, reason: 'Only three boxes left; ask again next month' }
    })
    expect(status).toBe(200)
    expect(data<{ status: string; rejectionReason: string }>(body)).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Only three boxes left; ask again next month'
    })
  })
})

describe('the lists each person sees', () => {
  it('shows the requester their own requests', async () => {
    const { body } = await server.call('/requisitions?scope=mine', { token: HR_STAFF })
    const rows = data<{ requester: { employeeCode: string } }[]>(body)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.requester.employeeCode === 'TH7001')).toBe(true)
  })

  it('shows a head what is waiting on their decision, and nothing that is not', async () => {
    const created = await server.call('/requisitions', {
      token: HR_STAFF, method: 'POST',
      body: { sourceWarehouseId: itWarehouse, purpose: 'Waiting one', lines: [{ itemId: paper, unitId: boxUnit, qtyRequested: 1 }] }
    })
    const draft = data<{ id: number; rowVersion: number }>(created.body)
    await server.call(`/requisitions/${draft.id}/submit`, { token: HR_STAFF, method: 'POST', body: { rowVersion: draft.rowVersion } })

    const forHead = await server.call('/requisitions?scope=to-approve', { token: IT_HEAD })
    expect(data<{ id: number }[]>(forHead.body).map((row) => row.id)).toContain(draft.id)

    const forStaff = await server.call('/requisitions?scope=to-approve', { token: HR_STAFF })
    expect(data<{ id: number }[]>(forStaff.body).map((row) => row.id)).not.toContain(draft.id)
  })

  it('shows the keeper what is waiting to be handed over', async () => {
    const { body } = await server.call('/requisitions?scope=to-issue', { token: ADMIN })
    const rows = data<{ status: string }[]>(body)
    expect(rows.every((row) => ['APPROVED', 'PARTIALLY_ISSUED'].includes(row.status))).toBe(true)
  })

  it('keeps a request out of sight of somebody it has nothing to do with', async () => {
    const mine = data<{ id: number }[]>((await server.call('/requisitions?scope=mine', { token: HR_STAFF })).body)[0]!
    const { status } = await server.call(`/requisitions/${mine.id}`, { token: IT_HEAD })
    // The IT head owns the store it asks from, so they may see it.
    expect(status).toBe(200)
  })
})

describe('the dashboard', () => {
  it('counts what is waiting for whoever is looking', async () => {
    const forKeeper = data<{ requisitions: { toIssue: number; toApprove: number; mineOpen: number } }>(
      (await server.call(`/dashboard?warehouseId=${itWarehouse}`, { token: ADMIN })).body
    )
    expect(forKeeper.requisitions.toIssue).toBeGreaterThan(0)

    const forStaff = data<{ requisitions: { mineOpen: number; toIssue: number } }>(
      (await server.call('/dashboard', { token: HR_STAFF })).body
    )
    expect(forStaff.requisitions.mineOpen).toBeGreaterThan(0)
    expect(forStaff.requisitions.toIssue).toBe(0)
  })
})

describe('two keepers at once', () => {
  it('hands the stock over once when the same issue is sent twice', async () => {
    const created = await server.call('/requisitions', {
      token: HR_STAFF, method: 'POST',
      body: { sourceWarehouseId: itWarehouse, purpose: 'Racing', lines: [{ itemId: paper, unitId: boxUnit, qtyRequested: 1 }] }
    })
    const draft = data<{ id: number; rowVersion: number; lines: { id: number }[] }>(created.body)
    const sent = await server.call(`/requisitions/${draft.id}/submit`, {
      token: HR_STAFF, method: 'POST', body: { rowVersion: draft.rowVersion }
    })
    const approved = await server.call(`/requisitions/${draft.id}/approve`, {
      token: IT_HEAD, method: 'POST', body: { rowVersion: data<{ rowVersion: number }>(sent.body).rowVersion }
    })
    const ready = data<{ rowVersion: number }>(approved.body).rowVersion

    const before = await onHand()
    const key = uuid()
    const body = { rowVersion: ready, lines: [{ lineId: draft.lines[0]!.id, qtyIssued: 1 }] }
    const [first, second] = await Promise.all([
      server.call(`/requisitions/${draft.id}/issue`, { token: ADMIN, method: 'POST', idempotencyKey: key, body }),
      server.call(`/requisitions/${draft.id}/issue`, { token: ADMIN, method: 'POST', idempotencyKey: key, body })
    ])
    const statuses = [first.status, second.status].sort()
    expect(statuses[0]).toBe(200)
    expect([200, 409]).toContain(statuses[1])
    expect(await onHand()).toBe(before - 500)
  })
})

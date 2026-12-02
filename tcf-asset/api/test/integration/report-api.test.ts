import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer
const ADMIN = 't-admin'
const STAFF = 't-staff'
let warehouseId = 0
let itemId = 0
let adminId = 0

const data = <T>(body: { data?: unknown }): T => body.data as T
const key = (): string => `report-${Date.now()}-${Math.random().toString(36).slice(2)}`

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  // These fixtures exercise stock roles after IT has granted the department access.
  await server.db.query("UPDATE program_catalog SET scope='public' WHERE module_id LIKE 'asset-%'")
  await server.db.query("UPDATE department_program_access SET level='manage' WHERE module_id LIKE 'asset-%'")
  server.directory.set([
    person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Report Admin', department: 'IT Department' }),
    person({ tcgUserId: 'u-staff', employeeCode: 'TH7001', displayName: 'HR Staff', department: 'HR Department' })
  ], 'u-admin')
  await server.call('/auth/me', { token: ADMIN })
  await server.call('/auth/me', { token: STAFF })
  const warehouses = data<{ id: number; code: string }[]>((await server.call('/warehouses', { token: ADMIN })).body)
  warehouseId = warehouses.find((row) => row.code === 'WH-IT')!.id
  const units = data<{ id: number; code: string }[]>((await server.call('/units', { token: ADMIN })).body)
  const categories = data<{ id: number; code: string }[]>((await server.call('/item-categories', { token: ADMIN })).body)
  itemId = data<{ id: number }>((await server.call('/items', {
    token: ADMIN, method: 'POST',
    body: {
      code: 'REPORT-PAPER', nameEn: 'Report paper', nameTh: 'กระดาษรายงาน',
      categoryId: categories.find((row) => row.code === 'GENERAL')!.id,
      baseUnitId: units.find((row) => row.code === 'PCS')!.id, itemType: 'CONSUMABLE', isShareable: true
    }
  })).body).id
  await server.call(`/items/${itemId}/warehouse-settings/${warehouseId}`, {
    token: ADMIN, method: 'PUT', body: { reorderPoint: 10 }
  })
  const draft = data<{ id: number; rowVersion: number }>((await server.call('/stock-documents', {
    token: ADMIN, method: 'POST', body: { docType: 'RECEIVE', warehouseId, lines: [{ itemId, qty: 5 }] }
  })).body)
  await server.call(`/stock-documents/${draft.id}/post`, {
    token: ADMIN, method: 'POST', idempotencyKey: key(), body: { rowVersion: draft.rowVersion, postingDate: '2026-09-10' }
  })
  const people = data<{ id: number; employeeCode: string }[]>((await server.call('/users', { token: ADMIN })).body)
  adminId = people.find((row) => row.employeeCode === 'TH5002')!.id
  const staffId = people.find((row) => row.employeeCode === 'TH7001')!.id
  await server.db.transaction({ userId: adminId }, async (client) => {
    const count = await client.query<{ id: number }>(
      `INSERT INTO count_sessions
       (doc_no, warehouse_id, period_year, period_month, mode, is_blind, status, snapshot_at, opened_by)
       VALUES ('pending', $1, 2026, 8, 'SNAPSHOT', false, 'OPEN', now(), $2) RETURNING id::int`,
      [warehouseId, adminId]
    )
    const countId = count.rows[0]!.id
    await client.query("UPDATE count_sessions SET status = 'COUNTING', started_at = now() WHERE id = $1", [countId])
    await client.query("UPDATE count_sessions SET status = 'REVIEW', submitted_by = $2, submitted_at = now() WHERE id = $1", [countId, adminId])
    await client.query("UPDATE count_sessions SET status = 'ADJUSTED', approved_by = $2, approved_at = now() WHERE id = $1", [countId, staffId])
    await client.query("UPDATE count_sessions SET status = 'CLOSED', closed_by = $2, closed_at = now(), lines_total = 10, lines_matched = 10, accuracy_rate = 100 WHERE id = $1", [countId, adminId])
  })
  await server.call('/requisitions', {
    token: STAFF, method: 'POST', body: { sourceWarehouseId: warehouseId, purpose: 'Cross report fixture', lines: [{ itemId, qtyRequested: 1 }] }
  })
})

afterAll(async () => { await server?.close() })

describe('Phase 10 reports', () => {
  it('builds a stock card with an opening and closing balance from the ledger', async () => {
    const response = await server.call(`/reports/stock-card?itemId=${itemId}&warehouseId=${warehouseId}&from=2026-09-11&to=2026-09-30`, { token: ADMIN })
    expect(response.status).toBe(200)
    expect(data<{ openingBalance: number; closingBalance: number; entries: unknown[] }>(response.body)).toMatchObject({ openingBalance: 5, closingBalance: 5, entries: [] })
  })

  it('returns movement, historical balance, low stock and count accuracy', async () => {
    const movement = await server.call(`/reports/movement?warehouseId=${warehouseId}&from=2026-09-01&to=2026-09-30`, { token: ADMIN })
    expect(data<unknown[]>(movement.body)).toHaveLength(1)
    expect(movement.body.meta?.total).toBe(1)
    const balance = await server.call(`/reports/balance?warehouseId=${warehouseId}&asOf=2026-09-10`, { token: ADMIN })
    expect(data<{ qty: number }[]>(balance.body)[0]?.qty).toBe(5)
    const low = await server.call(`/reports/low-stock?warehouseId=${warehouseId}`, { token: ADMIN })
    expect(data<{ item: { code: string }; qty: number }[]>(low.body)).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ code: 'REPORT-PAPER' }), qty: 5 }))
    const accuracy = await server.call(`/reports/count-accuracy?warehouseId=${warehouseId}&year=2026`, { token: ADMIN })
    expect(data<{ accuracyRate: number }[]>(accuracy.body)[0]?.accuracyRate).toBe(100)
  })

  it('reports cross-department requisitions and keeps ordinary staff out', async () => {
    const report = await server.call('/reports/cross-department', { token: ADMIN })
    expect(data<{ requesterDepartment: { code: string }; ownerDepartment: { code: string } }[]>(report.body)[0]).toMatchObject({
      requesterDepartment: { code: 'HR' }, ownerDepartment: { code: 'IT' }
    })
    expect((await server.call(`/reports/low-stock?warehouseId=${warehouseId}`, { token: STAFF })).status).toBe(403)
  })

  it.each([
    ['csv', 'text/csv', [0xef, 0xbb, 0xbf]],
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', [0x50, 0x4b]]
  ])('streams %s and audits the export', async (format, contentType, prefix) => {
    const response = await fetch(`${server.url}/api/v1/reports/low-stock?warehouseId=${warehouseId}&format=${format}`, {
      headers: { Authorization: `Bearer ${ADMIN}`, 'X-Client-Version': '0.6.56' }
    })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(response.headers.get('content-type')).toContain(contentType)
    expect([...new Uint8Array(await response.arrayBuffer()).slice(0, prefix.length)]).toEqual(prefix)
  })

  it('records a PDF after TCF Connect renders it', async () => {
    const response = await server.call('/reports/low-stock/export', { token: ADMIN, method: 'POST', body: { format: 'pdf', rows: 1 } })
    expect(response.status).toBe(204)
  })

  it('records each file export with its format and actor', async () => {
    const rows = await server.db.query<{ userId: number; format: string }>(
      `SELECT user_id::int AS "userId", after ->> 'format' AS format FROM audit_logs
       WHERE entity = 'reports' AND action = 'EXPORT' ORDER BY id`
    )
    expect(rows).toEqual([
      { userId: adminId, format: 'csv' }, { userId: adminId, format: 'xlsx' }, { userId: adminId, format: 'pdf' }
    ])
  })
})

/**
 * Requisitions at the database level (spec 8.2–8.3, BR-07). The API decides who
 * may act; these tests show what the database refuses whoever asks.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { APP_URL, department, freshDatabase, id, item, one, sqlState, unit, user, warehouse } from '../support/db.ts'

const app = new pg.Pool({ connectionString: APP_URL() })

let requester: number
let ownerHead: number
let itWarehouse: number
let pen: number

beforeAll(async () => {
  await freshDatabase()
  requester = await user(app, 'JPM', 'Requester')
  ownerHead = await user(app, 'IT', 'IT head')
  itWarehouse = await warehouse(app, 'IT')
  pen = await item(app, { shareable: true })
})

afterAll(async () => {
  await app.end()
})

async function draft(by = requester, departmentCode = 'JPM'): Promise<{ id: number; lineId: number }> {
  const requisitionId = await id(app,
    `INSERT INTO requisitions (requester_id, requester_department_id, source_warehouse_id, is_cross_department, purpose)
     VALUES ($1, $2, $3, false, 'Team supplies') RETURNING id`,
    [by, await department(app, departmentCode), itWarehouse])
  const lineId = await id(app,
    `INSERT INTO requisition_lines (requisition_id, line_no, item_id, unit_id, factor_to_base, qty_requested)
     VALUES ($1, 1, $2, $3, 1, 10) RETURNING id`, [requisitionId, pen, await unit(app, 'PCS')])
  return { id: requisitionId, lineId }
}

const setStatus = (requisitionId: number, status: string, extra = ''): Promise<unknown> =>
  app.query(`UPDATE requisitions SET status = $2 ${extra} WHERE id = $1`, [requisitionId, status])

describe('a requisition', () => {
  it("is raised for the requester's own department, and the database decides whether it crosses departments", async () => {
    expect(await sqlState(draft(requester, 'IT'))).toBe('TA020')
    const { id: requisitionId } = await draft()
    const row = await one<{ is_cross_department: boolean; doc_no: string }>(app,
      'SELECT is_cross_department, doc_no FROM requisitions WHERE id = $1', [requisitionId])
    expect(row.is_cross_department).toBe(true) // the caller said false
    expect(row.doc_no).toMatch(/^REQ-\d{6}-\d{4}$/)
  })

  it("cannot be approved without the owning department's recorded decision (BR-07)", async () => {
    const { id: requisitionId, lineId } = await draft()
    await setStatus(requisitionId, 'SUBMITTED', ', submitted_at = now()')
    await app.query('UPDATE requisition_lines SET qty_approved = 6 WHERE id = $1', [lineId])
    expect(await sqlState(setStatus(requisitionId, 'APPROVED'))).toBe('TA003')

    await app.query(
      `INSERT INTO requisition_approvals (requisition_id, step_no, step, approver_id, acted_as_role, action)
       VALUES ($1, 2, 'OWNER_DEPARTMENT', $2, 'DEPT_HEAD', 'APPROVE')`, [requisitionId, ownerHead])
    await setStatus(requisitionId, 'APPROVED', ', approved_at = now()')
    expect((await one<{ status: string }>(app, 'SELECT status FROM requisitions WHERE id = $1', [requisitionId])).status)
      .toBe('APPROVED')
  })

  it('is never approved by the person who asked', async () => {
    const { id: requisitionId } = await draft()
    await setStatus(requisitionId, 'SUBMITTED')
    expect(await sqlState(app.query(
      `INSERT INTO requisition_approvals (requisition_id, step_no, step, approver_id, acted_as_role, action)
       VALUES ($1, 2, 'OWNER_DEPARTMENT', $2, 'DEPT_HEAD', 'APPROVE')`, [requisitionId, requester]))).toBe('TA020')
  })

  it('needs a reason to be rejected, and the decision cannot be edited afterwards', async () => {
    const { id: requisitionId } = await draft()
    await setStatus(requisitionId, 'SUBMITTED')
    expect(await sqlState(app.query(
      `INSERT INTO requisition_approvals (requisition_id, step_no, step, approver_id, acted_as_role, action)
       VALUES ($1, 2, 'OWNER_DEPARTMENT', $2, 'DEPT_HEAD', 'REJECT')`, [requisitionId, ownerHead]))).toBe('23514')
    await app.query(
      `INSERT INTO requisition_approvals (requisition_id, step_no, step, approver_id, acted_as_role, action, comment)
       VALUES ($1, 2, 'OWNER_DEPARTMENT', $2, 'DEPT_HEAD', 'REJECT', 'Not for personal use')`, [requisitionId, ownerHead])
    expect(await sqlState(app.query("UPDATE requisition_approvals SET action = 'APPROVE' WHERE requisition_id = $1",
      [requisitionId]))).toBe('42501')
    expect(await sqlState(setStatus(requisitionId, 'REJECTED'))).toBe('23514') // no reason on the requisition
    await setStatus(requisitionId, 'REJECTED',
      `, rejected_by = ${ownerHead}, rejected_at = now(), rejection_reason = 'Not for personal use'`)
    expect(await sqlState(setStatus(requisitionId, 'SUBMITTED'))).toBe('TA002')
  })

  it('freezes its lines once submitted, and issued quantities only grow', async () => {
    const { id: requisitionId, lineId } = await draft()
    await setStatus(requisitionId, 'SUBMITTED')
    expect(await sqlState(app.query(
      `INSERT INTO requisition_lines (requisition_id, line_no, item_id, unit_id, factor_to_base, qty_requested)
       VALUES ($1, 2, $2, $3, 1, 1)`, [requisitionId, pen, await unit(app, 'PCS')]))).toBe('TA002')
    expect(await sqlState(app.query('UPDATE requisition_lines SET qty_requested = 99 WHERE id = $1', [lineId]))).toBe('TA002')

    await app.query('UPDATE requisition_lines SET qty_approved = 10 WHERE id = $1', [lineId])
    await app.query(
      `INSERT INTO requisition_approvals (requisition_id, step_no, step, approver_id, acted_as_role, action)
       VALUES ($1, 2, 'OWNER_DEPARTMENT', $2, 'DEPT_HEAD', 'APPROVE')`, [requisitionId, ownerHead])
    await setStatus(requisitionId, 'APPROVED')
    await app.query('UPDATE requisition_lines SET qty_issued = 4 WHERE id = $1', [lineId])
    await setStatus(requisitionId, 'PARTIALLY_ISSUED')
    expect(await sqlState(app.query('UPDATE requisition_lines SET qty_issued = 2 WHERE id = $1', [lineId]))).toBe('TA002')
    expect(await sqlState(app.query('UPDATE requisition_lines SET qty_issued = 11 WHERE id = $1', [lineId]))).toBe('23514')

    // Partly issued stays open until the rest goes out or it is closed short with a reason (spec 8.3).
    expect(await sqlState(setStatus(requisitionId, 'ISSUED'))).toBe('TA020')
    await setStatus(requisitionId, 'ISSUED',
      `, short_closed_by = ${ownerHead}, short_closed_at = now(), short_close_reason = 'Out of stock until next order'`)
    await setStatus(requisitionId, 'RECEIVED', ', received_at = now()')
    expect(await sqlState(setStatus(requisitionId, 'ISSUED'))).toBe('TA002')
  })

  it('is cancelled, never deleted', async () => {
    const { id: requisitionId } = await draft()
    expect(await sqlState(app.query('DELETE FROM requisitions WHERE id = $1', [requisitionId]))).toBe('42501')
  })
})

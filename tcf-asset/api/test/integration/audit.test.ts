/**
 * BR-13: every change to master data and documents is recorded by the database,
 * with who and where taken from the transaction's context.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { APP_URL, createDocument, freshDatabase, item, one, post, sqlState, transaction, user, warehouse } from '../support/db.ts'

const app = new pg.Pool({ connectionString: APP_URL() })

let actor: number

beforeAll(async () => {
  await freshDatabase()
  actor = await user(app, 'IT', 'Auditor subject')
})

afterAll(async () => {
  await app.end()
})

async function asActor(client: pg.PoolClient): Promise<void> {
  await client.query(
    `SELECT set_config('tcf.user_id', $1, true), set_config('tcf.ip', '10.0.0.5', true),
            set_config('tcf.client_version', '0.5.0', true), set_config('tcf.trace_id', 'trace-1', true)`,
    [String(actor)])
}

describe('the audit log', () => {
  it('records a change with who, where, before and after', async () => {
    const pen = await item(app)
    await transaction(app, async (client) => {
      await asActor(client)
      await client.query("UPDATE items SET name_en = 'Blue pen' WHERE id = $1", [pen])
    })
    const entry = await one<{ user_id: string; action: string; ip: string; trace_id: string; before_name: string; after_name: string }>(app,
      `SELECT user_id, action, host(ip) AS ip, trace_id, before ->> 'name_en' AS before_name, after ->> 'name_en' AS after_name
       FROM audit_logs WHERE entity = 'items' AND entity_id = $1 AND action = 'UPDATE'`, [String(pen)])
    expect(entry).toEqual({
      user_id: String(actor), action: 'UPDATE', ip: '10.0.0.5', trace_id: 'trace-1',
      before_name: 'Test item', after_name: 'Blue pen'
    })
  })

  it('names every status change of a document', async () => {
    const pen = await item(app)
    const itWarehouse = await warehouse(app, 'IT')
    const doc = await transaction(app, async (client) => {
      await asActor(client)
      const created = await createDocument(client, { type: 'RECEIVE', warehouseId: itWarehouse, createdBy: actor }, [{ itemId: pen, qty: 2 }])
      await post(client, created.id, actor)
      return created
    })
    const { rows } = await app.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE entity = 'stock_documents' AND entity_id = $1 ORDER BY id", [String(doc.id)])
    expect(rows.map((r) => r.action)).toEqual(['INSERT', 'STATUS:POSTED'])
  })

  it('still records a change made without context, as nobody in particular', async () => {
    const pen = await item(app)
    const entry = await one<{ user_id: string | null }>(app,
      "SELECT user_id FROM audit_logs WHERE entity = 'items' AND entity_id = $1 AND action = 'INSERT'", [String(pen)])
    expect(entry.user_id).toBeNull()
  })

  it('cannot be written, edited or erased by the API directly; record_audit is its one door', async () => {
    expect(await sqlState(app.query("INSERT INTO audit_logs (entity, action) VALUES ('forged', 'X')"))).toBe('42501')
    expect(await sqlState(app.query('DELETE FROM audit_logs'))).toBe('42501')
    await transaction(app, async (client) => {
      await asActor(client)
      await client.query("SELECT record_audit('reports', 'stock-card', 'EXPORT', '{\"format\":\"xlsx\"}')")
    })
    const entry = await one<{ user_id: string; after: { format: string } }>(app,
      "SELECT user_id, after FROM audit_logs WHERE entity = 'reports' AND action = 'EXPORT'")
    expect(entry).toEqual({ user_id: String(actor), after: { format: 'xlsx' } })
  })
})

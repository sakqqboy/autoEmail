import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
import { mergeEmployees, type TcgSyncSource, type TcgEmployee } from '../../src/modules/workspace/tcg-sync.ts'
import type { WorkspaceEmployee } from '../../src/modules/workspace/workspace.repository.ts'

let server: TestServer
const roster: TcgEmployee[] = Array.from({ length: 67 }, (_, n) => ({
  id: `u-${n}`, eid: `TEST${n}`, name: `Employee ${n}`, status: 'Active',
  phone: n === 0 ? '0812345678' : null,
  department: n < 2 ? 'IT Department' : n < 4 ? 'HR Department' : 'Legal Department',
  role: n % 2 ? 'Junior' : 'Senior'
}))
let source: TcgSyncSource = { roster, details: roster.slice(0, 2), detailsUnavailable: false }
const read = vi.fn(async () => source)
beforeAll(async () => {
  await freshDatabase()
  server = await startServer({}, { tcgSyncReader: read })
  server.directory.set([person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', department: 'IT Department' }),
    ...roster.map(row => person({ tcgUserId: row.id, employeeCode: row.eid!, displayName: row.name, department: row.department!, role: row.role! }))])
  const all = [...roster, ...Array.from({ length: 127 }, (_, n) => ({ id: `old-${n}`, name: `Inactive ${n}`, status: 'Inactive' }))]
  const employees = mergeEmployees({ roster: all, details: [], detailsUnavailable: false }, [], { units: [], positions: [] }, '2026-10-14T00:00:00Z')
  employees[10]!.email = 'keep@example.test'
  const saved = await server.call('/workspace/directory/sync', { token: 't-admin', method: 'POST', body: { employees, catalog: { units: [], positions: [] } } })
  expect(saved.status).toBe(200)
})
afterAll(async () => { await server?.close() })

describe('IT and HR synchronize the company roster', () => {
  it('allows a non-admin IT Senior to refresh all 67 active employees while retaining 127 inactive records', async () => {
    source = { roster: roster.map(row => ({ ...row, name: `${row.name} Updated` })), details: roster.slice(0, 2), detailsUnavailable: false }
    const result = await server.call('/workspace/directory/sync-tcg', { token: 't-0', method: 'POST', body: {} })
    expect(result.status).toBe(200)
    expect(result.body.data).toMatchObject({ received: 67, inserted: 0, updated: 67, deactivated: 0, coverage: { roster: 67, detailed: 2, retained: 127, missingActive: 0, departments: 3 } })
    const records = (await server.call('/workspace/directory/employees', { token: 't-0' })).body.data as WorkspaceEmployee[]
    expect(records).toHaveLength(194)
    expect(records.filter(row => row.isActive)).toHaveLength(67)
    expect(records.find(row => row.externalId === 'u-10')).toMatchObject({ fullName: 'Employee 10 Updated', email: 'keep@example.test' })
    expect(records.find(row => row.externalId === 'u-0')?.phone).toBe('0812345678')
    expect(records.find(row => row.externalId === 'old-0')).toMatchObject({ isActive: false, lastSyncedAt: '2026-10-14T00:00:00.000Z' })
  })
  it('allows ordinary HR staff but refuses another department before calling upstream', async () => {
    expect((await server.call('/workspace/directory/sync-tcg', { token: 't-3', method: 'POST', body: {} })).status).toBe(200)
    read.mockClear()
    expect((await server.call('/workspace/directory/sync-tcg', { token: 't-5', method: 'POST', body: {} })).status).toBe(403)
    expect(read).not.toHaveBeenCalled()
  })
  it('rejects a team-only roster without writing a sync or dropping existing employees', async () => {
    source = { roster: roster.slice(0, 2), details: roster.slice(0, 2), detailsUnavailable: false }
    const before = await server.db.one('SELECT count(*)::int AS n FROM workspace_directory_syncs')
    expect((await server.call('/workspace/directory/sync-tcg', { token: 't-0', method: 'POST', body: {} })).status).toBe(400)
    expect(await server.db.one('SELECT count(*)::int AS n FROM workspace_directory_syncs')).toEqual(before)
    expect((await server.call('/workspace/directory/employees', { token: 't-0' })).body.data).toHaveLength(194)
  })
  it('keeps a missing active employee for review and never infers resignation from absence', async () => {
    source = { roster: roster.slice(0, 66), details: roster.slice(0, 2), detailsUnavailable: false }
    const result = await server.call('/workspace/directory/sync-tcg', { token: 't-0', method: 'POST', body: {} })
    expect(result.status).toBe(200)
    expect(result.body.data).toMatchObject({ deactivated: 0, coverage: { missingActive: 1, retained: 128 } })
    const records = (await server.call('/workspace/directory/employees', { token: 't-0' })).body.data as WorkspaceEmployee[]
    expect(records.find(row => row.externalId === 'u-66')?.isActive).toBe(true)
  })
  it('rolls back the entire import when an employee write fails', async () => {
    source = { roster: [...roster, { ...roster[0]!, id: 'conflicting-new-id' }], details: [], detailsUnavailable: false }
    const before = await server.db.one('SELECT count(*)::int AS n FROM workspace_directory_syncs')
    const result = await server.call('/workspace/directory/sync-tcg', { token: 't-0', method: 'POST', body: {} })
    expect(result.status).toBeGreaterThanOrEqual(400)
    expect(await server.db.one('SELECT count(*)::int AS n FROM workspace_directory_syncs')).toEqual(before)
    expect((await server.call('/workspace/directory/employees', { token: 't-0' })).body.data).toHaveLength(194)
  })
})

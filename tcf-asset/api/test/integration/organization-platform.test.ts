import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
import { mergeEmployees, type TcgSyncSource } from '../../src/modules/workspace/tcg-sync.ts'

let server: TestServer
const base = [
  { id: 'u-admin', eid: 'TH5002', name: 'Admin', status: 'Active', role: 'Senior', device_user_id: '5002' },
  { id: 'u-member', eid: 'A17', name: 'Engineer', status: 'Active', role: 'Coordinator', position: 'Engineer', device_user_id: '0017' }
]
let source: TcgSyncSource = { roster: base, details: base, detailsUnavailable: false }
const read = vi.fn(async () => source)
const write = (path: string, body: unknown, token = 't-admin') => server.call(`/workspace/organization/${path}`, { method: 'PUT', body, token })
beforeAll(async () => {
  await freshDatabase()
  server = await startServer({}, { tcgSyncReader: read })
  server.directory.set(base.map(row => person({ tcgUserId: row.id, employeeCode: row.eid, role: row.role, department: row.id === 'u-admin' ? 'IT Department' : 'Legal Department' })))
  await server.call('/auth/me', { token: 't-admin' })
  const employees = mergeEmployees(source, [], { units: [], positions: [] }, new Date().toISOString())
  expect((await server.call('/workspace/directory/sync', { method: 'POST', token: 't-admin', body: { employees, catalog: { units: [], positions: [] } } })).status).toBe(200)
})
afterAll(async () => { await server?.close() })

describe('configurable organization platform', () => {
  it('requires authority for structure and access changes', async () => {
    expect((await write('types/REGION', { name: 'Region', kind: 'UNIT', rowVersion: 0 }, 't-member')).status).toBe(403)
    expect((await write('profiles/unauthorized', { name: 'Bad grant', attendanceScope: 'ALL', lowerRankOnly: false, grants: { manageStructure: true }, active: true, rowVersion: 0 }, 't-member')).status).toBe(403)
  })
  it('supports custom types, arbitrary levels and protected edit versions', async () => {
    expect((await write('types/REGION', { name: 'Region', kind: 'UNIT', rowVersion: 0 })).status).toBe(200)
    expect((await write('units/a', { code: 'A', name: 'Region A', type: 'REGION', parentId: null, active: true, rowVersion: 0 })).status).toBe(200)
    expect((await write('units/b', { code: 'B', name: 'Child B', type: 'REGION', parentId: 'a', active: true, rowVersion: 0 })).status).toBe(200)
    expect((await write('units/c', { code: 'C', name: 'Child C', type: 'TEAM', parentId: 'b', active: true, rowVersion: 0 })).status).toBe(200)
    const cycle = await write('units/a', { code: 'A', name: 'Region A', type: 'REGION', parentId: 'c', active: true, rowVersion: 1 })
    expect(cycle.status).toBe(400)
    expect(cycle.body.error?.message).toMatch(/cycle/)
    expect((await write('units/a', { code: 'A', name: 'Renamed A', type: 'REGION', parentId: null, active: true, rowVersion: 1 })).status).toBe(200)
    expect((await write('units/a', { code: 'A', name: 'Stale overwrite', type: 'REGION', parentId: null, active: true, rowVersion: 1 })).status).toBe(400)
    expect((await server.db.one<{ name: string }>('SELECT name FROM workspace_organization_units WHERE id=$1', ['a']))?.name).toBe('Renamed A')
  })
  it('keeps local hierarchy edits during an upstream directory refresh', async () => {
    expect((await server.call('/workspace/directory/sync-tcg', { method: 'POST', token: 't-admin', body: {} })).status).toBe(200)
    expect((await server.db.one<{ name: string }>('SELECT name FROM workspace_organization_units WHERE id=$1', ['a']))?.name).toBe('Renamed A')
    read.mockClear()
  })
  it('never grants access from a high job position order', async () => {
    expect((await write('positions/director', { code: 'DIRECTOR', name: 'Director', rankOrder: 9999, isManagement: true, active: true, rowVersion: 0 })).status).toBe(200)
    expect((await server.call('/workspace/directory/employees/u-member/assignment', { method: 'PUT', token: 't-admin', body: { organizationUnitId: 'c', positionId: 'director' } })).status).toBe(200)
    const me = (await server.call('/auth/me', { token: 't-member' })).body.data as any
    expect(me.can.administer).toBe(false)
    expect(me.organizationAccess.grants.provisionMail).not.toBe(true)
  })
  it('assigns a configurable profile without requiring a known TCG role or title', async () => {
    expect((await write('profiles/coordinator', { name: 'Regional operations', attendanceScope: 'SUBTREE', lowerRankOnly: false, grants: { manageStructure: true, manageDirectory: true, postAnnouncements: true }, active: true, rowVersion: 0 })).status).toBe(200)
    expect((await write('bindings/member-profile', { profileId: 'coordinator', targetType: 'EMPLOYEE', targetId: 'u-member', active: true, rowVersion: 0 })).status).toBe(200)
    const me = (await server.call('/auth/me', { token: 't-member' })).body.data as any
    expect(me.organizationAccess.grants.manageStructure).toBe(true)
    expect((await server.call('/announcements/posted-by/legal', { token: 't-member' })).body.data).toMatchObject({ mayPost: true })
    expect((await server.call('/announcements', { token: 't-member', method: 'POST', body: { title: 'Configured access', body: 'A custom profile can grant this workflow.', audience: ['legal'] } })).status).toBe(201)
    expect((await write('units/member-unit', { code: 'M', name: 'Configured by coordinator', type: 'REGION', parentId: 'a', active: true, rowVersion: 0 }, 't-member')).status).toBe(403)
    // A profile cannot override IT's program gate. Explicit department delegation is required.
    const policy=(await server.call('/app-control',{token:'t-admin'})).body.data as any
    const row=policy.matrix.find((entry:any)=>entry.department==='legal'&&entry.moduleId==='employee-directory')
    expect((await server.call('/app-control/departments/legal/employee-directory',{token:'t-admin',method:'PUT',body:{level:'manage',revision:row.revision}})).status).toBe(200)
    expect((await write('units/member-unit', { code: 'M', name: 'Configured by coordinator', type: 'REGION', parentId: 'a', active: true, rowVersion: 0 }, 't-member')).status).toBe(200)
    expect((await write('profiles/escalation', { name: 'Escalation', attendanceScope: 'ALL', lowerRankOnly: false, grants: { provisionMail: true }, active: true, rowVersion: 0 }, 't-member')).status).toBe(403)
  })
  it('rejects reporting cycles and archiving units containing active employees', async () => {
    expect((await server.call('/workspace/directory/employees/u-member/manager', { method: 'PUT', token: 't-admin', body: { managerEmployeeId: 'u-admin' } })).status).toBe(200)
    expect((await server.call('/workspace/directory/employees/u-admin/manager', { method: 'PUT', token: 't-admin', body: { managerEmployeeId: 'u-member' } })).status).toBe(400)
    expect((await write('units/c', { code: 'C', name: 'Child C', type: 'TEAM', parentId: 'b', active: false, rowVersion: 1 })).status).toBe(400)
  })
  it('automatically enriches an unknown device ID without a directory-sync action', async () => {
    const hire = { id: 'new-hire', eid: 'NEWCODE', name: 'New Hire', status: 'Active', role: 'Junior', position: 'Engineer', email: 'hire@example.test', device_user_id: '399' }
    source = { roster: [...base, hire], details: [...base, hire], detailsUnavailable: false }
    const result = await server.call('/workspace/directory/resolve-scan-identities', { method: 'POST', token: 't-admin', body: { terminalId: 'office-a', deviceUserIds: ['399', '17'] } })
    expect(result.status).toBe(200)
    expect(result.body.data).toMatchObject({ queued: true })
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await server.db.one<{ state: string }>("SELECT state FROM workspace_scanner_lookups WHERE terminal_id='office-a' AND device_user_id='399'"))?.state === 'RESOLVED') break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const people = (await server.call('/workspace/directory/employees', { token: 't-admin' })).body.data as any[]
    expect(people.find(row => row.externalId === 'new-hire')).toMatchObject({ deviceUserId: '399', externalRole: 'Junior', externalPosition: 'Engineer', email: 'hire@example.test' })
    expect(read).toHaveBeenCalledTimes(1)
    const again = await server.call('/workspace/directory/resolve-scan-identities', { method: 'POST', token: 't-admin', body: { terminalId: 'office-a', deviceUserIds: ['399', '17'] } })
    expect(again.body.data).toMatchObject({ queued: false, matched: [{ deviceUserId: '399', employeeId: 'new-hire' }] })
    expect(read).toHaveBeenCalledTimes(1)
    // Internal UID 17 must not be confused with device user ID 0017.
    expect((again.body.data as any).matched.some((row: any) => row.deviceUserId === '17')).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { createTcgSyncReader, mergeEmployees, parseEmployees } from '../../src/modules/workspace/tcg-sync.ts'

const person = { id: 'one', name: 'Employee One', status: 'Active', department: 'IT Department', role: 'Senior' }
describe('TCG directory sync sources', () => {
  it('prioritizes relevant roster IDs but keeps the returned scanner binding authoritative', async () => {
    const calls: string[] = []
    const rows = [{ ...person, id: 'a', eid: 'ORG100' }, { ...person, id: 'b', eid: 'OTHER399' }]
    const request: typeof fetch = async input => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (path === '/api/employees') return new Response(JSON.stringify(rows))
      if (path === '/api/items/employees') return new Response('[]')
      const row = rows.find(row => path.endsWith('/' + row.id))!
      return new Response(JSON.stringify({ ...row, deviceUserId: row.id === 'b' ? 'different' : '100' }))
    }
    const result = await createTcgSyncReader('https://tcg.example.test', request)('token', { deviceUserIds: ['399'] })
    expect(calls[2]).toBe('/api/items/employees/b')
    expect(result.details.find(row => row.id === 'b')?.deviceUserId).toBe('different')
  })
  it('retains the scanner ID through explicit directory sync while excluding device secrets', () => {
    const detail = parseEmployees([{ ...person, device_user_id: 17, device_password: 'private' }])[0]!
    expect(detail).not.toHaveProperty('device_password')
    const source = { roster: [person], details: [detail], detailsUnavailable: false }
    const original = mergeEmployees(source, [], { units: [], positions: [] }, '2026-10-27T00:00:00Z')[0]!
    expect(original.deviceUserId).toBe('17')
    const updated = mergeEmployees({ roster: [person], details: [], detailsUnavailable: true }, [original], { units: [], positions: [] }, '2026-10-27T01:00:00Z')[0]!
    expect(updated.deviceUserId).toBe('17')
  })
  it('uses the all-department roster and keeps scoped details separate without forwarding secrets', async () => {
    const calls: string[] = []
    const fetcher: typeof fetch = async (url, init) => {
      calls.push(String(url))
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer caller-token' })
      expect(init?.redirect).toBe('error')
      return new Response(JSON.stringify(calls.length === 1
        ? { data: [person, { ...person, id: 'two', department: 'HR Department' }] }
        : [{ ...person, email: 'one@example.test', push_token: 'secret', password_set_at: 'private' }]))
    }
    const source = await createTcgSyncReader('https://tcg.example.test', fetcher)('caller-token')
    expect(source.roster).toHaveLength(2)
    expect(source.details).toHaveLength(1)
    expect(source.details[0]).not.toHaveProperty('push_token')
    expect(calls.map(url => new URL(url).pathname)).toEqual(['/api/employees', '/api/items/employees', '/api/items/employees/two'])
  })
  it('keeps the roster usable when detail access is denied, but rejects an expired session', async () => {
    for (const status of [403, 401]) {
      const fetcher: typeof fetch = async url => new URL(String(url)).pathname === '/api/employees'
        ? new Response(JSON.stringify([person])) : new Response('', { status })
      const read = createTcgSyncReader('https://tcg.example.test', fetcher)('token')
      if (status === 401) await expect(read).rejects.toThrow(/expired/)
      else expect(await read).toMatchObject({ roster: [person], details: [], detailsUnavailable: true })
    }
  })
  it('rejects malformed, paginated and duplicate responses before any data is written', () => {
    expect(() => parseEmployees({ data: [person], meta: { total: 67 } })).toThrow(/one page/)
    expect(() => parseEmployees([person, person])).toThrow(/duplicate/)
    expect(() => parseEmployees([{ id: 'broken' }])).toThrow(/invalid/)
  })
  it('preserves unavailable details and manual assignments while refreshing basic fields', () => {
    const catalog = { units: [], positions: [] }
    const original = mergeEmployees({ roster: [person], details: [{ ...person, email: 'old@example.test' }], detailsUnavailable: false }, [], catalog, '2026-10-14T00:00:00Z')[0]!
    original.assignmentSource = 'MANUAL'
    original.organizationUnitId = 'manual-unit'
    original.positionCode = 'MANUAL'
    original.assignmentResolution = 'RESOLVED'
    original.managerId = 'manager'
    const updated = mergeEmployees({ roster: [{ ...person, name: 'Updated Name', department: 'HR Department' }], details: [], detailsUnavailable: true }, [original], catalog, '2026-10-16T00:00:00Z')[0]!
    expect(updated).toMatchObject({ fullName: 'Updated Name', email: 'old@example.test', externalDepartment: 'HR Department', organizationUnitId: 'manual-unit', positionCode: 'MANUAL', managerId: 'manager', assignmentSource: 'MANUAL' })
  })
})

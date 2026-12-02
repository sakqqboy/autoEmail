import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { presence } from '../../src/modules/workforce/workforce.service.ts'
import { readTcgDailyLeaves } from '../../src/modules/workforce/daily-leaves.ts'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

vi.mock('../../src/modules/workforce/workforce.service.ts', async original => ({ ...await original<typeof import('../../src/modules/workforce/workforce.service.ts')>(), presence: vi.fn() }))
let server: TestServer
vi.mock('../../src/modules/workforce/daily-leaves.ts', () => ({ readTcgDailyLeaves: vi.fn() }))
beforeAll(async () => {
  await freshDatabase()
  server = await startServer({ WORKFORCE_ENABLED: 'true', WORKFORCE_SOURCE: 'tcg' })
  server.directory.set([
    person({ tcgUserId: 'u-alice', employeeCode: 'MEMBER-A', displayName: 'Alice HR', department: 'HR Department' }),
    person({ tcgUserId: 'u-bob', employeeCode: 'MEMBER-B', displayName: 'Bob IT', department: 'IT Department' }),
    person({ tcgUserId: 'u-carol', employeeCode: 'MEMBER-C', displayName: 'Carol Legal', department: 'Legal Department' })
  ])
  for (const token of ['t-alice', 't-bob', 't-carol']) await server.call('/auth/me', { token })
})
afterAll(async () => { await server?.close() })

describe('department member statuses', () => {
  it('requires authentication for leave details and returns both groups to signed-in employees', async () => {
    expect((await server.call('/workforce/leaves')).status).toBe(401)
    const data = { date: '2026-10-09', updatedAt: '2026-10-09T05:00:00Z', approved: [], pending: [] }
    vi.mocked(readTcgDailyLeaves).mockResolvedValue(data)
    const response = await server.call('/workforce/leaves', { token: 't-bob' })
    expect(response.status).toBe(200)
    expect(response.body.data).toEqual(data)
    expect(vi.mocked(readTcgDailyLeaves).mock.calls[0]![1]).toBe(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date()))
  })

  it('reports a leave source failure without disguising it as an empty list', async () => {
    vi.mocked(readTcgDailyLeaves).mockRejectedValue(new Error('Upstream unavailable'))
    const response = await server.call('/workforce/leaves', { token: 't-bob' })
    expect(response.status).toBe(503)
    expect(response.body.error?.code).toBe('DIRECTORY_UNAVAILABLE')
  })

  it('requires authentication', async () => {
    expect((await server.call('/workforce/member-status')).status).toBe(401)
  })

  it('shares profile choices even with colleagues who have never exchanged messages', async () => {
    for(const [index,token] of ['t-alice','t-bob','t-carol'].entries())await server.call('/chat/presence/sessions',{token,method:'POST',body:{sessionId:`10000000-0000-4000-8000-00000000000${index}`}})
    await server.call('/chat/presence', { token: 't-alice', method: 'PUT', body: { status: 'offline' } })
    await server.call('/chat/presence', { token: 't-bob', method: 'PUT', body: { status: 'busy' } })
    vi.mocked(presence).mockResolvedValue({
      status: 'live', updatedAt: '2026-10-07T08:00:00Z', arrivals: [{ employeeId: 'u-bob' }]
    } as Awaited<ReturnType<typeof presence>>)
    const response = await server.call('/workforce/member-status', { token: 't-carol' })
    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({ attendanceAvailable: true, members: expect.arrayContaining([
      { employeeId: 'u-alice', presenceStatus: 'offline', attendanceStatus: 'no-record' },
      { employeeId: 'u-bob', presenceStatus: 'busy', attendanceStatus: 'at-office' },
      { employeeId: 'u-carol', presenceStatus: 'online', attendanceStatus: 'no-record' }
    ]) })
    await server.call('/chat/presence', { token: 't-bob', method: 'PUT', body: { status: 'offline' } })
    const refreshed = await server.call('/workforce/member-status', { token: 't-alice' })
    expect(refreshed.body.data).toMatchObject({ members: expect.arrayContaining([
      { employeeId: 'u-bob', presenceStatus: 'offline', attendanceStatus: 'at-office' }
    ]) })
  })

  it('keeps profile lights available during attendance outages without inventing No record', async () => {
    vi.mocked(presence).mockRejectedValue(new Error('Upstream unavailable'))
    const response = await server.call('/workforce/member-status', { token: 't-bob' })
    expect(response.body.data).toMatchObject({ attendanceAvailable: false, updatedAt: null, members: expect.arrayContaining([
      { employeeId: 'u-bob', presenceStatus: 'offline', attendanceStatus: null }
    ]) })
  })
})

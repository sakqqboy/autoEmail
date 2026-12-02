import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
import type { attendanceRecords } from '../../src/modules/workforce/attendance-records.ts'

vi.mock('../../src/modules/workforce/hip-reader.ts',()=>({readHipScanner:async()=>{throw new Error('Connection timeout')}}))

const scanner = vi.hoisted(() => ({ reads: 0 }))
vi.mock('@graphland/zkteco', () => ({ ZKTecoClient: class {
  ip: string
  constructor(options: { ip: string }) { this.ip = options.ip }
  async connect() { if (this.ip === 'unavailable') throw new Error('Connection timeout') }
  async disconnect() {}
  async getAttendances() {
    scanner.reads++
    return [
      { deviceUserId: '00017', recordTime: new Date(2026, 9, 26, 8, 15, 0) },
      { deviceUserId: '00017', recordTime: new Date(2026, 9, 26, 8, 15, 0) },
      { deviceUserId: '00017', recordTime: new Date(2026, 9, 26, 17, 0, 0) },
      { deviceUserId: '00017', recordTime: new Date(2026, 9, 27, 8, 0, 0) },
      { deviceUserId: '22', recordTime: new Date(2026, 9, 26, 8, 30, 0) },
      { deviceUserId: '44', recordTime: new Date(2026, 9, 26, 7, 30, 0) }
    ]
  }
} }))
let server: TestServer
beforeAll(async () => {
  await freshDatabase()
  server = await startServer({ WORKFORCE_ENABLED: 'true', IAPF_FINGERPRINT_ENABLED:'true', IAPF_FINGERPRINT_IP: 'unavailable', IAPF_FINGERPRINT_PUBLIC_IP: 'unavailable' })
  server.directory.set([
    person({ tcgUserId: 'u-alice', employeeCode: 'TH999', displayName: 'Alice', department: 'IT Department' }),
    person({ tcgUserId: 'u-bob', employeeCode: 'TH888', displayName: 'Bob', department: 'IT Department' }),
    person({ tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Admin', department: 'HR Department' }),
    person({ tcgUserId: 'u-former', employeeCode: 'TH777', displayName: 'Former employee', department: 'IT Department', isActive: false })
  ])
  for (const token of ['t-alice', 't-bob', 't-admin']) await server.call('/auth/me', { token })
  await server.db.transaction({ userId: null }, async client => {
    for (const [id, device] of [['u-alice', '00017'], ['u-bob', '22'], ['u-admin', '33'], ['u-former', '44']]) {
      await client.query(`INSERT INTO workspace_employee_profiles (user_id, external_id, status, external_entity_id, source_payload)
        SELECT id, tcg_user_id, 'Active', 'entity_tcf', jsonb_build_object('deviceUserId', $2::text) FROM users WHERE tcg_user_id=$1`, [id, device])
    }
  })
})
afterAll(async () => { await server?.close() })
const path = '/workforce/attendance?startDate=2026-10-26&endDate=2026-10-27'

describe('finger scanner attendance API', () => {
  it('requires sign-in and rejects invalid periods', async () => {
    expect((await server.call(path)).status).toBe(401)
    expect((await server.call('/workforce/attendance?startDate=2026-02-30&endDate=2026-03-02', { token: 't-alice' })).status).toBe(400)
  })
  it('matches the explicit device ID, deduplicates stamps and keeps device clock fields in Bangkok', async () => {
    const response = await server.call(path, { token: 't-alice' })
    expect(response.status).toBe(200)
    expect(response.body.data).toMatchObject({ source: 'finger-scan', message: expect.stringContaining('did not respond'), employees: [{ id: 'u-alice',
      daily: {
        '2026-10-26': { clockIn: '08:15:00', clockOut: null, lastScan:'17:00:00', totalHours: 0,flags:{missingClockOut:true} },
        '2026-10-27': { clockIn: '08:00:00', clockOut: null, flags: { missingClockOut: true } }
      }, summary: { daysWorked: 2, daysAbsent: 0, daysLate: 0 }
    }] })
    const data = response.body.data as Awaited<ReturnType<typeof attendanceRecords>>
    expect(data.employees).toHaveLength(1)
    expect(data.employees[0]!.daily['2026-10-25']).toBeUndefined()
  })
  it('enforces self access and HR mail access on the server', async () => {
    expect((await server.call(path + '&employeeId=u-bob', { token: 't-alice' })).status).toBe(403)
    expect((await server.call(path + '&scope=mail', { token: 't-alice' })).status).toBe(403)
    const response = await server.call(path + '&scope=mail', { token: 't-admin' })
    expect(response.status).toBe(200)
    const data = response.body.data as Awaited<ReturnType<typeof attendanceRecords>>
    expect(data.employees).toHaveLength(4)
    expect(data.employees.some(row => row.id === 'u-bob')).toBe(true)
    expect(data.employees.find(row => row.id === 'u-former')?.summary.daysWorked).toBe(1)
  })
  it('shares successful scanner reads across requests', async () => {
    await server.call(path, { token: 't-bob' })
    expect(scanner.reads).toBe(1)
  })
})

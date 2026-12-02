import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../src/main/database/migrations'
import { readTerminalSettings, saveTerminalSettings, storeTerminalScans, terminalScanPage, terminalScanRows } from '../src/main/database/time-attendance'
import { TimeAttendanceReader, type AttendanceClient } from '../src/main/attendance/time-attendance'
import { attendanceCsv, attendanceQuery, DEFAULT_TERMINAL, terminalRequest, type TerminalRequest, type TerminalScan, type TimeAttendanceState } from '../src/shared/timeAttendance'

const databases: DatabaseSync[] = []
function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:'); databases.push(db)
  for (const migration of MIGRATIONS.filter(m => m.version >= 8)) db.exec(migration.sql)
  return db
}
const scans: TerminalScan[] = [
  { userId: '00017', uid: '17', scannedAt: '2026-10-26T08:15:30', status: 1, punch: 0 },
  { userId: '00017', uid: '17', scannedAt: '2026-10-26T17:10:00', status: 1, punch: 1 },
  { userId: '200', uid: '200', scannedAt: '2026-10-25T08:00:00', status: 15, punch: 0 }
]
afterEach(() => { for (const db of databases.splice(0)) db.close(); vi.useRealTimers() })

describe('Time Attendance persistence', () => {
  it('keeps only new scans, retains leading zeros, and isolates terminal history', () => {
    const db = database()
    expect(storeTerminalScans(db, DEFAULT_TERMINAL, scans)).toBe(3)
    expect(storeTerminalScans(db, DEFAULT_TERMINAL, scans)).toBe(0)
    const q = { ip: DEFAULT_TERMINAL.ip, port: 4370 }
    const page = terminalScanPage(db, q, new Date('2026-10-26T10:00:00+07:00'))
    expect(page.total).toBe(3)
    expect(page.summary).toMatchObject({ total: 3, today: 2, peopleToday: 1 })
    expect(page.summary.hourly[8]).toBe(1)
    expect(page.records[0]?.userId).toBe('00017')
    expect(terminalScanPage(db, { ...q, ip: '192.168.1.120' }).total).toBe(0)
  })
  it('filters dates and literal search terms and exports all rows rather than one page', () => {
    const db = database(); storeTerminalScans(db, DEFAULT_TERMINAL, scans)
    const q = { ip: DEFAULT_TERMINAL.ip, port: 4370, from: '2026-10-26', to: '2026-10-26', limit: 1 }
    expect(terminalScanPage(db, q).records).toHaveLength(1)
    expect(terminalScanPage(db, q).total).toBe(2)
    expect(terminalScanRows(db, q, true)).toHaveLength(2)
    expect(terminalScanPage(db, { ...q, search: '%' }).records).toHaveLength(0)
  })
  it('stores per-account connection settings without storing the communication key', () => {
    const db = database()
    saveTerminalSettings(db, 'hr1', { ...DEFAULT_TERMINAL, ip: '192.168.1.120', commKey: 54321 } as typeof DEFAULT_TERMINAL)
    const raw = db.prepare('SELECT settings_json FROM time_attendance_settings').get() as { settings_json: string }
    expect(raw.settings_json).not.toMatch(/commKey|54321/)
    expect(readTerminalSettings(db, 'hr1').ip).toBe('192.168.1.120')
    expect(readTerminalSettings(db, 'hr2').ip).toBe(DEFAULT_TERMINAL.ip)
  })
  it('quotes CSV correctly, preserves UTF-8 BOM and neutralizes spreadsheet formulas', () => {
    const db = database(); storeTerminalScans(db, DEFAULT_TERMINAL, [{ ...scans[0]!, userId: '=1+1' }])
    const csv = attendanceCsv(terminalScanRows(db, { ip: DEFAULT_TERMINAL.ip, port: 4370 }, true))
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('"\'=1+1"')
    expect(csv).toContain('2026-10-26 08:15:30')
  })
  it('rejects malformed endpoints, keys and reversed date ranges before accessing a device', () => {
    expect(() => terminalRequest({ ...DEFAULT_TERMINAL, ip: '192.168.1.999' })).toThrow(/IPv4/)
    expect(() => terminalRequest({ ...DEFAULT_TERMINAL, commKey: -1 })).toThrow(/Comm Key/)
    expect(() => attendanceQuery({ ip: DEFAULT_TERMINAL.ip, port: 4370, from: '2026-10-27', to: '2026-10-26' })).toThrow(/start date/)
  })
})

function fakeClient(): AttendanceClient {
  return { connectionType: 'udp', connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
    getInfo: vi.fn(async () => ({ userCounts: 2, logCounts: 1 })),
    getAttendances: vi.fn(async () => [{ deviceUserId: '00017', userSn: 17, recordTime: new Date(2026, 9, 26, 8, 15, 30), status: 1, punch: 0 }]) }
}
describe('Time Attendance reader lifecycle', () => {
  it('starts the new account automatically after an old signed-out transfer drains', async () => {
    const first = fakeClient()
    let finish: (() => void) | undefined
    vi.mocked(first.getAttendances).mockImplementation(() => new Promise(resolve => { finish = () => resolve([]) }))
    const client = vi.fn().mockReturnValueOnce(first).mockImplementation(() => fakeClient())
    const reader = new TimeAttendanceReader({ client, authorize: async () => {}, save: () => 0, notify: () => {} })
    const previous = reader.run('old', DEFAULT_TERMINAL, true, true)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    reader.stop(true)
    reader.activate('new', DEFAULT_TERMINAL)
    finish!(); await previous
    await vi.waitFor(() => expect(reader.stateFor('new')).toMatchObject({ phase: 'ready', automatic: true }))
    expect(client).toHaveBeenCalledTimes(2)
    expect(reader.stateFor('old').phase).toBe('idle')
    reader.stop(true)
  })
  it('retries network outages automatically and resumes reads without another click', async () => {
    vi.useFakeTimers()
    const client = fakeClient()
    vi.mocked(client.connect).mockRejectedValueOnce(new Error('ECONNREFUSED'))
    const reader = new TimeAttendanceReader({ client: () => client, authorize: async () => {}, save: () => 1, notify: () => {} })
    expect(await reader.run('hr', DEFAULT_TERMINAL, true, true)).toMatchObject({ phase: 'error', automatic: true, errorCode: 'network' })
    await vi.advanceTimersByTimeAsync(60000)
    expect(reader.stateFor('hr')).toMatchObject({ phase: 'ready', automatic: true, added: 1 })
    expect(client.connect).toHaveBeenCalledTimes(2)
    reader.stop()
    await vi.advanceTimersByTimeAsync(120000)
    expect(client.connect).toHaveBeenCalledTimes(2)
  })
  it('reuses a session key on manual refresh and forgets it at sign-out', async () => {
    const client = vi.fn((_request: TerminalRequest) => fakeClient())
    const reader = new TimeAttendanceReader({ client, authorize: async () => {}, save: () => 0, notify: () => {} })
    await reader.run('hr', { ...DEFAULT_TERMINAL, commKey: 123 }, true)
    await reader.run('hr', DEFAULT_TERMINAL, true)
    expect(client.mock.calls[1]?.[0]).toMatchObject({ commKey: 123 })
    reader.stop(true)
    await reader.run('hr', DEFAULT_TERMINAL, true)
    expect(client.mock.calls[2]?.[0]).toMatchObject({ commKey: 0 })
  })
  it('decodes device identity after the SDK response header', async () => {
    const client = fakeClient()
    client.executeCmd = async command => Buffer.concat([Buffer.alloc(8), Buffer.from(command === 11 ? '~DeviceName=MB40-VL\0' : 'Ver 6.60\0')])
    const reader = new TimeAttendanceReader({ client: () => client, authorize: async () => {}, save: () => 0, notify: () => {} })
    expect(await reader.run('hr', DEFAULT_TERMINAL, false)).toMatchObject({ device: { model: 'MB40-VL', firmware: 'Ver 6.60' } })
  })
  it('passes only public state to the renderer and closes the device after each read', async () => {
    const client = fakeClient(), states: TimeAttendanceState[] = [], save = vi.fn((_request: TerminalRequest, _scans: TerminalScan[]) => 1)
    const reader = new TimeAttendanceReader({ client: () => client, authorize: async () => {}, save, notify: s => states.push(s) })
    const result = await reader.run('hr', { ...DEFAULT_TERMINAL, commKey: 54321 }, true)
    expect(result).toMatchObject({ phase: 'ready', downloaded: 1, added: 1, device: { protocol: 'udp' } })
    expect(JSON.stringify(states)).not.toMatch(/commKey|54321/)
    expect(client.disconnect).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[1]?.[0]).toMatchObject({ userId: '00017', scannedAt: '2026-10-26T08:15:30' })
    expect(reader.stateFor('other').phase).toBe('idle')
  })
  it('stops automatic sync after authentication failure instead of retrying', async () => {
    vi.useFakeTimers()
    const client = fakeClient(); vi.mocked(client.connect).mockRejectedValue(new Error('Unauthorized CommKey'))
    const save = vi.fn(() => 0)
    const reader = new TimeAttendanceReader({ client: () => client, authorize: async () => {}, save, notify: () => {} })
    expect(await reader.run('hr', DEFAULT_TERMINAL, true, true)).toMatchObject({ phase: 'error', automatic: false, errorCode: 'authentication' })
    await vi.advanceTimersByTimeAsync(120000)
    expect(client.connect).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
  })
  it('prevents overlapping reads and discards an in-flight result after sign-out', async () => {
    const client = fakeClient()
    let finish: (() => void) | undefined
    vi.mocked(client.getAttendances).mockImplementation(() => new Promise(resolve => { finish = () => resolve([]) }))
    const save = vi.fn(() => 0)
    const reader = new TimeAttendanceReader({ client: () => client, authorize: async () => {}, save, notify: () => {} })
    const pending = reader.run('hr', DEFAULT_TERMINAL, true)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await expect(reader.run('hr', DEFAULT_TERMINAL, true)).rejects.toThrow(/already/)
    reader.stop(true); finish!(); await pending
    expect(save).not.toHaveBeenCalled()
    expect(reader.stateFor('hr')).toMatchObject({ phase: 'idle', automatic: false })
  })
})

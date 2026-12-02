import { describe, expect, it, vi } from 'vitest'
import { readTcgAttendance, readTcgMemberAttendance } from '../../src/modules/workforce/tcg-attendance.ts'

const record = (clock: string | null, entity = 'entity_iapf') => ({
  id: 'external-person', eid: 'TH9001', entity_id: entity, clock_in: clock
})

describe('department member attendance from TCG Workspace', () => {
  it('uses clock-in before approved leave and does not label a pending application as leave', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      date: '2026-10-07', records: [
        { ...record('08:35'), id: 'at-office', status: 'Late' },
        { ...record(null), id: 'leave', status: 'On Leave' },
        { ...record(null), id: 'pending-leave', status: 'Absent' },
        { ...record('08:00'), id: 'half-day', status: 'On Leave' }
      ],
      leaves: [{ employee_id: 'pending-leave', status: 'pending', leave_type: 'private reason' }]
    }))
    const result = await readTcgMemberAttendance('https://members.example.test', '2026-10-07', request)
    expect(result.members).toEqual([
      { employeeId: 'at-office', attendanceStatus: 'at-office' },
      { employeeId: 'leave', attendanceStatus: 'leave' },
      { employeeId: 'pending-leave', attendanceStatus: 'no-record' },
      { employeeId: 'half-day', attendanceStatus: 'at-office' }
    ])
    expect(JSON.stringify(result)).not.toContain('private reason')
    await readTcgMemberAttendance('https://members.example.test', '2026-10-07', request)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not reuse yesterday or pretend a failed request has no attendance', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (url) => Response.json({
      date: new URL(String(url)).searchParams.get('date'), records: [{ ...record(null), status: 'On Leave' }]
    }))
    await readTcgMemberAttendance('https://midnight.example.test', '2026-10-07', request)
    await readTcgMemberAttendance('https://midnight.example.test', '2026-10-08', request)
    expect(request).toHaveBeenCalledTimes(2)
    request.mockResolvedValue(new Response(null, { status: 503 }))
    await expect(readTcgMemberAttendance('https://midnight.example.test', '2026-10-09', request)).rejects.toThrow('HTTP 503')
  })
})

describe('TCG Workspace attendance reader', () => {
  it('reads the requested day, retains stable IDs and treats office times as Bangkok time', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      date: '2026-10-07', records: [record('00:05'), { ...record(null), id: 'absent-person' }]
    }))
    const result = await readTcgAttendance('https://tcg.example.test', '2026-10-07', '2026-10-07', request)
    expect(result).toEqual({
      records: [{ employeeId: 'external-person', deviceUserId: 'TH9001', entityId: 'entity_iapf', recordTime: '2026-10-07T00:05:00+07:00' }],
      employeeIds: ['external-person', 'absent-person']
    })
    expect(new Date(result.records[0]!.recordTime).toISOString()).toBe('2026-10-06T17:05:00.000Z')
    expect(String(request.mock.calls[0]![0])).toBe('https://tcg.example.test/api/public/todays-attendance?date=2026-10-07')
  })

  it('caches past days but rereads the current day to pick up new clock-ins', async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (url) => Response.json({
      date: new URL(String(url)).searchParams.get('date'), records: [record('08:10:25')]
    }))
    await readTcgAttendance('https://history.example.test', '2026-10-05', '2026-10-07', request)
    await readTcgAttendance('https://history.example.test', '2026-10-05', '2026-10-07', request)
    expect(request).toHaveBeenCalledTimes(4)
    expect(String(request.mock.calls[3]![0])).toContain('date=2026-10-07')
  })

  it.each([
    { date: '2026-10-06', records: [record('08:30')] },
    { date: '2026-10-07', records: [record('25:00')] },
    { date: '2026-10-07', records: null }
  ])('rejects invalid upstream data instead of reporting zero attendance', async (payload) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload))
    await expect(readTcgAttendance('https://tcg.example.test', '2026-10-07', '2026-10-07', request)).rejects.toThrow()
  })

  it('propagates an upstream outage and rejects excessive or invalid date ranges', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }))
    await expect(readTcgAttendance('https://tcg.example.test', '2026-10-07', '2026-10-07', request)).rejects.toThrow('HTTP 503')
    await expect(readTcgAttendance('https://tcg.example.test', '2026-01-01', '2026-10-07', request)).rejects.toThrow('period')
    await expect(readTcgAttendance('https://tcg.example.test', '2026-02-30', '2026-10-07', request)).rejects.toThrow('date')
    expect(request).toHaveBeenCalledTimes(1)
  })
})

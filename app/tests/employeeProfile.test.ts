import { describe, expect, it, vi } from 'vitest'
import { fetchTcgLeaveBalance, fetchTcgProfileAttendance, normalizeLeaveBalance } from '../src/main/api/tcg-workspace'

describe('TCG Workspace profile leave balances', () => {
  it('keeps visible leave types and preserves missing amounts as unavailable', () => {
    expect(normalizeLeaveBalance({
      AL: { name: 'Annual leave', quota: 10, used: 2.5, remaining: 7.5 },
      SL: { name: 'Sick leave', quota: null, used: 0, remaining: null },
      PRIVATE: { name: 'Restricted', restricted: true, quota: 5 }
    })).toEqual([
      { code: 'AL', name: 'Annual leave', quota: 10, used: 2.5, remaining: 7.5 },
      { code: 'SL', name: 'Sick leave', quota: null, used: 0, remaining: null }
    ])
  })

  it('requests one employee using the signed-in token and rejects denied access', async () => {
    const request = vi.fn(async (_url: URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ AL: { name: 'Annual leave', quota: 10, used: 3, remaining: 7 } }), { status: 200 }))
    const balances = await fetchTcgLeaveBalance('test-token', 'employee 1', 'https://tcgworkspace.com', request as typeof fetch)
    expect(balances[0]?.remaining).toBe(7)
    expect(String(request.mock.calls[0]?.[0])).toBe('https://tcgworkspace.com/api/leaves/balance/employee%201')
    expect(request.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer test-token' })

    const denied = vi.fn(async () => new Response('', { status: 403 }))
    await expect(fetchTcgLeaveBalance('test-token', 'employee-1', 'https://tcgworkspace.com', denied as typeof fetch))
      .rejects.toThrow('does not allow')
  })

  it.each(['deviceUserId', 'device_user_id'])('resolves %s for the attendance filter and normalizes the month', async (deviceField) => {
    const request = vi.fn(async (url: URL) => new Response(JSON.stringify(url.pathname === '/api/items/employees'
      ? [{ id: 'employee-1', eid: 'TH1065', [deviceField]: 1065 }]
      : { employees: [{
      user_id: 1065, id: 'employee-1', eid: 'TH1065', user_name: 'Piyatida Kalaboot',
      daily: { '1': { clock_in: '08:40:00', clock_out: '17:30:00', total_hours: 8,
        status: 'present', flags: { is_late: false } } },
      summary: { days_worked: 1, days_late: 0, days_absent: 0, total_hours: 8 }
    }] }), { status: 200 }))
    const attendance = await fetchTcgProfileAttendance('test-token', 'employee-1', 'TH1065', '2026-10', 'https://tcgworkspace.com', request as typeof fetch)
    expect(attendance?.daily['2026-10-01']?.clockIn).toBe('08:40:00')
    expect(String(request.mock.calls[1]?.[0])).toContain('month=2026-10&employee_id=1065')
    await expect(fetchTcgProfileAttendance('test-token', 'employee-1', 'TH1065', '2026-10',
      'https://tcgworkspace.com', vi.fn(async (url: URL) => url.pathname === '/api/items/employees'
        ? new Response(JSON.stringify([{ id: 'employee-1', deviceUserId: 1065 }]))
        : new Response('', { status: 403 })) as typeof fetch))
      .rejects.toThrow('does not allow')
  })

  it('does not guess a scanner ID from the employee code when no mapping exists', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify([{ id: 'employee-1', eid: 'TH1065' }])))
    await expect(fetchTcgProfileAttendance('test-token', 'employee-1', 'TH1065', '2026-10', 'https://tcgworkspace.com', request))
      .rejects.toThrow('has not linked')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not return an unrelated employee even if the source ignores its filter', async () => {
    const request = vi.fn(async (url: URL) => new Response(JSON.stringify(url.pathname === '/api/items/employees'
      ? [{ id: 'employee-1', deviceUserId: 1065 }]
      : { employees: [{ user_id: 999, eid: 'OTHER', user_name: 'Another employee', daily: {} }] })))
    expect(await fetchTcgProfileAttendance('test-token', 'employee-1', 'TH1065', '2026-10', 'https://tcgworkspace.com', request as typeof fetch)).toBeNull()
  })
})

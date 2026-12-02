import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchTcgLeaveRecords, fetchTcgPhoto, normalizeLeaveRecords } from '../src/main/api/tcg-profile'

afterEach(() => vi.unstubAllGlobals())
describe('own profile details', () => {
  it('places mixed requests under each actual leave type and preserves per-day status', () => {
    const records = normalizeLeaveRecords([{ id: 'mixed', leaveType: 'MULTI', reason: 'Family', status: 'approved', transactions: [
      { id: 1, leave_type: 'AL', date: '2026-10-01', mode: 'full' },
      { id: 2, leave_type: 'SL', date: '2026-10-02', mode: 'half', status: 'pending', reason: 'Appointment' }
    ] }])
    expect(records[0]).toMatchObject({ type: 'SL', days: 0.5, reason: 'Appointment', status: 'pending' })
    expect(records[1]).toMatchObject({ type: 'AL', days: 1, reason: 'Family', startDate: '2026-10-01' })
  })
  it('preserves fractional leave, reasons, statuses, and unknown day counts', () => {
    expect(normalizeLeaveRecords([
      { id: 1, leaveType: 'SL', startDate: '2026-09-01', endDate: '2026-09-01', days: '0.5', reason: 'Medical visit', status: 'pending' },
      { id: 2, type: 'AL', startDate: '2026-10-01', days: null }
    ])).toEqual([
      { id: '2', type: 'AL', startDate: '2026-10-01', endDate: '', days: null, reason: '', status: '' },
      { id: '1', type: 'SL', startDate: '2026-09-01', endDate: '2026-09-01', days: 0.5, reason: 'Medical visit', status: 'pending' }
    ])
  })
  it('encodes the owner id, supplies auth, and surfaces denied leave access', async () => {
    const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('[]'))
    await fetchTcgLeaveRecords('fixture-token', 'owner & 1', 'https://tcgworkspace.com', request)
    expect(String(request.mock.calls[0]?.[0])).toContain('userId=owner+%26+1')
    expect(request.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer fixture-token' })
    await expect(fetchTcgLeaveRecords('fixture-token', 'owner', 'https://tcgworkspace.com', async () => new Response('', { status: 403 }))).rejects.toThrow('does not allow')
  })
  it('loads Workspace photos once, keeps the token in main, and blocks external URLs', async () => {
    const request = vi.fn(async (url: string | URL | Request) => String(url).endsWith('/api/items/employees')
      ? new Response(JSON.stringify([
        { id: 'one', eid: 'TH1', photoUrl: '/uploads/one.png' },
        { id: 'two', photoUrl: 'https://untrusted.example/picture.png' },
        { id: 'three' }
      ]))
      : new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': 'image/png' } }))
    vi.stubGlobal('fetch', request)
    const first = await fetchTcgPhoto('photo-test-token', 'one')
    expect(first).toMatch(/^data:image\/png;base64,/)
    expect(await fetchTcgPhoto('photo-test-token', 'one')).toBe(first)
    expect(await fetchTcgPhoto('photo-test-token', 'two')).toBeNull()
    expect(await fetchTcgPhoto('photo-test-token', 'three')).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls.every(([url]) => String(url).startsWith('https://tcgworkspace.com/'))).toBe(true)
  })
})

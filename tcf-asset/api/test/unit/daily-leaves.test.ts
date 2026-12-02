import { describe, expect, it, vi } from 'vitest'
import { readTcgDailyLeaves } from '../../src/modules/workforce/daily-leaves.ts'

const row = { id: 'leave-1', employee_id: 'employee-1', name: 'Example Employee', nickname: null,
  leave_type: 'Annual leave', start_date: '2026-10-08', end_date: '2026-10-10', days: 2.5, status: 'approved' }
const requestFor = (leaves: unknown[]) => vi.fn<typeof fetch>().mockResolvedValue(Response.json({ date: '2026-10-09', leaves }))

describe('daily leave details', () => {
  it('separates approvals from pending requests covering today and retains fractional days', async () => {
    const request = requestFor([
      { ...row, reason: 'Private reason', photo_url: 'https://example.test/photo' },
      { ...row, id: 'pending', status: 'pending', days: 0.5, waiting_on: 'Manager', approved_steps: 1, total_steps: 2 },
      { ...row, id: 'cancelled', status: 'cancelled' }, { ...row, id: 'rejected', status: 'rejected' },
      { ...row, id: 'future', start_date: '2026-10-10', end_date: '2026-10-10' },
      { ...row, id: 'past', start_date: '2026-10-08', end_date: '2026-10-08' }
    ])
    const result = await readTcgDailyLeaves('https://example.test', '2026-10-09', request)
    expect(result.approved).toHaveLength(1)
    expect(result.approved[0]).toMatchObject({ id: 'leave-1', days: 2.5 })
    expect(result.pending).toHaveLength(1)
    expect(result.pending[0]).toMatchObject({ days: 0.5, waitingOn: 'Manager', approvedSteps: 1, totalSteps: 2 })
    expect(JSON.stringify(result)).not.toContain('Private reason')
    expect(JSON.stringify(result)).not.toContain('photo_url')
    expect(String(request.mock.calls[0]![0])).toBe('https://example.test/api/public/todays-attendance?date=2026-10-09')
  })

  it('keeps missing days unknown and rereads changes in approval status', async () => {
    const request = requestFor([{ ...row, status: 'pending', days: null }])
    expect((await readTcgDailyLeaves('https://example.test', '2026-10-09', request)).pending[0]!.days).toBeNull()
    request.mockResolvedValue(Response.json({ date: '2026-10-09', leaves: [row] }))
    const result = await readTcgDailyLeaves('https://example.test', '2026-10-09', request)
    expect(result.approved).toHaveLength(1)
    expect(result.pending).toHaveLength(0)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('distinguishes empty results from unavailable or mismatched data', async () => {
    const request = requestFor([])
    expect(await readTcgDailyLeaves('https://example.test', '2026-10-09', request)).toMatchObject({ approved: [], pending: [] })
    for (const payload of [{ date: '2026-10-08', leaves: [] }, { date: '2026-10-09' },
      { date: '2026-10-09', leaves: [{ ...row, start_date: '2026-10-11' }] }]) {
      request.mockResolvedValue(Response.json(payload))
      await expect(readTcgDailyLeaves('https://example.test', '2026-10-09', request)).rejects.toThrow()
    }
    request.mockResolvedValue(new Response(null, { status: 503 }))
    await expect(readTcgDailyLeaves('https://example.test', '2026-10-09', request)).rejects.toThrow('HTTP 503')
  })
})

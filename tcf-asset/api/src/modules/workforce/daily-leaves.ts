import { z } from 'zod'

const dateSchema = z.string().date()
const payloadSchema = z.object({
  date: dateSchema,
  leaves: z.array(z.object({
    id: z.string().min(1), employee_id: z.string().min(1), name: z.string(),
    nickname: z.string().nullish(), leave_type: z.string(),
    start_date: dateSchema, end_date: dateSchema,
    days: z.number().nonnegative().nullish(), status: z.string(),
    waiting_on: z.string().nullish(),
    approved_steps: z.number().int().nonnegative().nullish(),
    total_steps: z.number().int().nonnegative().nullish()
  }))
})

export interface DailyLeaveRequest {
  id: string
  employeeId: string
  name: string
  nickname: string | null
  leaveType: string
  startDate: string
  endDate: string
  days: number | null
  waitingOn: string | null
  approvedSteps: number | null
  totalSteps: number | null
}
export interface DailyLeaves {
  date: string
  updatedAt: string
  approved: DailyLeaveRequest[]
  pending: DailyLeaveRequest[]
}

/** Only the leave fields shared on TCG's attendance wall; private reasons stay private. */
export async function readTcgDailyLeaves(baseUrl: string, date: string, request: typeof fetch = fetch): Promise<DailyLeaves> {
  dateSchema.parse(date)
  const url = new URL('/api/public/todays-attendance', baseUrl)
  url.searchParams.set('date', date)
  const response = await request(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`TCG Workspace leave details returned HTTP ${response.status}.`)
  const payload = payloadSchema.parse(await response.json())
  if (payload.date !== date) throw new Error('TCG Workspace returned a different leave date.')
  const result: DailyLeaves = { date, updatedAt: new Date().toISOString(), approved: [], pending: [] }
  for (const row of payload.leaves) {
    if (row.end_date < row.start_date) throw new Error('TCG Workspace returned an invalid leave period.')
    if (row.start_date > date || row.end_date < date) continue
    const status = row.status.trim().toLowerCase()
    if (status !== 'approved' && status !== 'pending') continue
    result[status].push({
      id: row.id, employeeId: row.employee_id, name: row.name, nickname: row.nickname || null,
      leaveType: row.leave_type, startDate: row.start_date, endDate: row.end_date,
      days: row.days ?? null, waitingOn: row.waiting_on || null,
      approvedSteps: row.approved_steps ?? null, totalSteps: row.total_steps ?? null
    })
  }
  for (const rows of [result.approved, result.pending]) rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return result
}

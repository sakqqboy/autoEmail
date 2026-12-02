import { z } from 'zod'

// This is the read-only endpoint used by TCG Workspace's attendance wall.
// It includes the roster even for employees without a clock-in. Do not copy
// photos, leave details or other fields that the presence summary does not need.
const daySchema = z.object({
  date: z.string(),
  records: z.array(z.object({
    id: z.string().min(1),
    eid: z.string(),
    entity_id: z.string().nullable(),
    clock_in: z.string().nullable()
  }))
})

export interface TcgAttendanceRecord {
  employeeId: string
  deviceUserId: string
  entityId: string | null
  recordTime: string
}

type Day = { records: TcgAttendanceRecord[]; employeeIds: string[] }
export type MemberAttendance = 'at-office' | 'leave' | 'no-record'
export interface TcgMemberAttendance {
  date: string
  updatedAt: string
  members: Array<{ employeeId: string; attendanceStatus: MemberAttendance }>
}
const memberDaySchema = daySchema.extend({
  records: z.array(daySchema.shape.records.element.extend({ status: z.string() }))
})
const memberDays = new Map<string, { at: number; value: TcgMemberAttendance }>()
const pendingMemberDays = new Map<string, Promise<TcgMemberAttendance>>()

/** Today's public summary applies TCG's leave approvals; pending leave is not leave. */
export async function readTcgMemberAttendance(
  baseUrl: string, day: string, request: typeof fetch = fetch
): Promise<TcgMemberAttendance> {
  dateRange(day, day)
  const url = new URL('/api/public/todays-attendance', baseUrl)
  url.searchParams.set('date', day)
  const key = url.toString()
  const cached = memberDays.get(key)
  if (cached && Date.now() - cached.at < 60_000) return cached.value
  const pending = pendingMemberDays.get(key)
  if (pending) return pending
  const read = (async (): Promise<TcgMemberAttendance> => {
    const response = await request(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error(`TCG Workspace attendance returned HTTP ${response.status}.`)
    const payload = memberDaySchema.parse(await response.json())
    if (payload.date !== day) throw new Error('TCG Workspace returned a different attendance date.')
    const members = payload.records.map((row) => {
      if (row.clock_in && !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(row.clock_in)) {
        throw new Error('TCG Workspace returned an invalid clock-in time.')
      }
      const attendanceStatus: MemberAttendance = row.clock_in ? 'at-office'
        : /^(on leave|leave)$/i.test(row.status.trim()) ? 'leave' : 'no-record'
      return { employeeId: row.id, attendanceStatus }
    })
    const value = { date: day, updatedAt: new Date().toISOString(), members }
    memberDays.set(key, { at: Date.now(), value })
    while (memberDays.size > 4) memberDays.delete(memberDays.keys().next().value!)
    return value
  })().finally(() => { pendingMemberDays.delete(key) })
  pendingMemberDays.set(key, read)
  return read
}

const history = new Map<string, { at: number; value: Day }>()
const HISTORY_TTL = 6 * 60 * 60_000

export async function readTcgAttendance(
  baseUrl: string, from: string, to: string, request: typeof fetch = fetch
): Promise<{ records: TcgAttendanceRecord[]; employeeIds: string[] }> {
  const days = dateRange(from, to)
  const results = new Map<string, Day>()
  // A single deadline bounds the entire period, including queued daily reads.
  const signal = AbortSignal.timeout(15_000)
  let index = 0
  await Promise.all(Array.from({ length: Math.min(3, days.length) }, async () => {
    while (index < days.length) {
      const day = days[index++]!
      const url = new URL('/api/public/todays-attendance', baseUrl)
      url.searchParams.set('date', day)
      const key = url.toString()
      const cached = history.get(key)
      if (day !== to && cached && Date.now() - cached.at < HISTORY_TTL) {
        results.set(day, cached.value)
        continue
      }
      const response = await request(url, { headers: { Accept: 'application/json' }, signal })
      if (!response.ok) throw new Error(`TCG Workspace attendance returned HTTP ${response.status}.`)
      const payload = daySchema.parse(await response.json())
      if (payload.date !== day) throw new Error('TCG Workspace returned a different attendance date.')
      const records: TcgAttendanceRecord[] = []
      for (const row of payload.records) {
        if (!row.clock_in) continue
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(row.clock_in)) {
          throw new Error('TCG Workspace returned an invalid clock-in time.')
        }
        const clock = row.clock_in.length === 5 ? `${row.clock_in}:00` : row.clock_in
        records.push({
          employeeId: row.id, deviceUserId: row.eid, entityId: row.entity_id,
          recordTime: `${day}T${clock}+07:00`
        })
      }
      const value = { records, employeeIds: payload.records.map((row) => row.id) }
      results.set(day, value)
      if (day !== to) {
        history.set(key, { at: Date.now(), value })
        while (history.size > 128) history.delete(history.keys().next().value!)
      }
    }
  }))
  return { records: days.flatMap((day) => results.get(day)!.records), employeeIds: results.get(to)!.employeeIds }
}

function dateRange(from: string, to: string): string[] {
  const parse = (value: string): number => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid attendance date.')
    const date = new Date(`${value}T00:00:00Z`)
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('Invalid attendance date.')
    return date.getTime()
  }
  const start = parse(from), end = parse(to)
  if (start > end || (end - start) / 86_400_000 > 62) throw new Error('Invalid attendance period.')
  return Array.from({ length: (end - start) / 86_400_000 + 1 }, (_, i) =>
    new Date(start + i * 86_400_000).toISOString().slice(0, 10))
}

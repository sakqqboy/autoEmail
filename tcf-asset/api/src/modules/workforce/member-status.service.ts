import type { WorkforceConfig } from '../../config.ts'
import type { Database } from '../../db/pool.ts'
import type { PresenceStatus } from '../chat/chat.repository.ts'
import { presence } from './workforce.service.ts'
import { readTcgDailyLeaves } from './daily-leaves.ts'
import { inboundCollectors } from './collector-store.ts'
import { effectivePresenceSql } from '../chat/live-presence.ts'
import type { LocalPresenceReader } from './local-presence.ts'
type MemberAttendance = 'at-office' | 'checked-out' | 'pending-review' | 'leave' | 'no-record'

export interface DepartmentMemberStatuses {
  date: string
  updatedAt: string | null
  attendanceAvailable: boolean
  leaveAvailable:boolean
  members: Array<{
    employeeId: string
    presenceStatus: PresenceStatus
    attendanceStatus: MemberAttendance | null
  }>
}

export async function memberStatuses(db: Database, config: WorkforceConfig,localPresence?:LocalPresenceReader): Promise<DepartmentMemberStatuses> {
  // A profile light requires a live app session, independently of finger scans.
  const people = await db.query<{ employeeId: string; presenceStatus: PresenceStatus }>(
    `SELECT u.tcg_user_id AS "employeeId", ${effectivePresenceSql()} AS "presenceStatus"
     FROM users u LEFT JOIN chat_presence p ON p.user_id = u.id WHERE u.is_active`
  )
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date())
  let updatedAt: string | null = null
  let attendanceAvailable = false
  let leaveAvailable=false
  const attendance = new Map<string, MemberAttendance>()
  if (localPresence||config.enabled || (await inboundCollectors(db)).length) {
    try {
      const result = localPresence?await localPresence(false):await presence(db, config)
      for (const row of result.arrivals) attendance.set(row.employeeId, 'at-office')
      for (const row of result.departures??[]) attendance.set(row.employeeId,'checked-out')
      for (const row of result.pendingReviews??[]) if(!attendance.has(row.employeeId))attendance.set(row.employeeId,'pending-review')
      updatedAt = result.updatedAt
      attendanceAvailable = result.status === 'live'
    } catch {
      // null means unavailable, not proof of absence or of an empty leave record.
    }
    // Leave approvals remain a separate Workspace feature; clock-ins only come
    // from the scanners. A leave-service outage cannot hide a verified scan.
    if(config.enabled)try {
      const leaves = await readTcgDailyLeaves(config.tcgBaseUrl, date)
      leaveAvailable=true
      for (const leave of leaves.approved) if (!attendance.has(leave.employeeId)) attendance.set(leave.employeeId, 'leave')
    } catch { /* Leave details are independently unavailable. */ }
  }
  return {
    date, updatedAt, attendanceAvailable,leaveAvailable,
    members: people.map((person) => ({ ...person, attendanceStatus: attendance.get(person.employeeId) ?? (attendanceAvailable ? 'no-record' : null) }))
  }
}

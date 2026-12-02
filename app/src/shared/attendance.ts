import type { AuthUser } from './auth'
import type { Employee } from './types'
import type { StoredEmployee } from './organization'

export interface AttendanceFlags {
  pendingReview?:boolean
  missingClockIn?: boolean
  isLate: boolean
  isEarlyOut: boolean
  missingClockOut: boolean
}

export interface AttendanceDay {
  clockOutDate?:string|null
  overnight?:boolean
  earlyScans?:Array<{scannedAt:string;decision:AttendanceReviewDecision;revision:number;classification:'clock_in'|'previous_day_out'|'pending_review'}>
  overtimeSeconds?:number
  firstScan?:string|null
  lastScan?:string|null
  date: string
  clockIn: string | null
  clockOut: string | null
  totalHours: number
  status: string
  leaveType: string | null
  flags: AttendanceFlags
}

export interface AttendanceSummary {
  overtimeSeconds?:number
  daysWorked: number
  daysLate: number
  daysAbsent: number
  totalHours: number
}

export interface AttendanceEmployee {
  canEditAttendance?:boolean
  overnightOptions?:Record<string,{enabled:boolean;revision:number}>
  scanPolicy?:'tcf-1730-1800'
  source?: 'finger-scan'
  sourceMessage?: string | null
  id: string
  employeeCode: string | null
  name: string
  department: string | null
  team: string | null
  daily: Record<string, AttendanceDay>
  summary: AttendanceSummary
}

export type AttendanceReviewDecision='auto'|'clock_in'|'previous_day_out'
export function attendanceClockOut(day?:AttendanceDay):string{
  if(!day?.clockOut)return '—'
  return day.clockOut.slice(0,5)+(day.clockOutDate&&day.clockOutDate>day.date?' (+1 day)':'')
}

export function overtimeDuration(seconds:number):string{
 if(seconds<=0)return '0m'
 if(seconds<60)return '<1m'
 const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60)
 return hours?`${hours}h${minutes%60?` ${minutes%60}m`:''}`:`${minutes}m`
}

export interface AttendanceRecordSet {
  source?: 'finger-scan'
  message?: string | null
  sources?: Array<{ id: string; name: string; status: 'live' | 'unavailable'; message: string | null }>
  startDate: string
  endDate: string
  employees: AttendanceEmployee[]
}

export interface AttendancePeriod {
  startDate: string
  endDate: string
  key: string
}

/** One employee report requested by Attendance Mail Sender. */
export interface AttendancePdfEmployee {
  employee: Employee
  attendance: AttendanceEmployee
}

export interface AttendancePdfBatch {
  folder: string
  files: Array<{
    employeeKey: string
    fileName: string
    size: number
  }>
}

export type AttendanceDirectoryEmployee = Pick<StoredEmployee,
  'id' | 'externalId' | 'employeeCode' | 'externalDepartment' | 'externalTeamId' |
  'externalPosition' | 'organizationUnitId' | 'organizationUnitType'>

const OPEN_ROLES = new Set(['Management', 'Assistant Manager', 'Super Admin', 'HR', 'Assistant HR'])
const ROLE_ALIASES: Record<string, string> = { Staff: 'Junior', 'Team Leader': 'Senior', Admin: 'Management' }
const ROLE_RANK: Record<string, number> = {
  Junior: 1,
  'Admin Junior': 1,
  'Assistant Senior': 2,
  Senior: 3,
  'Assistant Manager': 4,
  'Assistant HR': 5,
  HR: 6,
  Management: 7,
  'Super Admin': 99
}

/** The attendance month containing `now`: the 21st through the following 20th. */
export function currentAttendancePeriod(now = new Date()): AttendancePeriod {
  const reportMonth = now.getDate() >= 21
    ? new Date(now.getFullYear(), now.getMonth() + 1, 1)
    : new Date(now.getFullYear(), now.getMonth(), 1)
  return attendancePeriodForMonth(reportMonth.getFullYear(), reportMonth.getMonth())
}

/**
 * The mail sender opens on the most recently completed payroll window, even
 * after the 21st. This intentionally differs from `currentAttendancePeriod`,
 * which is used by the live Attendance Record screen.
 */
export function defaultAttendanceMailPeriod(now = new Date()): AttendancePeriod {
  return attendancePeriodForMonth(now.getFullYear(), now.getMonth())
}

/** `month` is zero based and names the month in which the period ends. */
export function attendancePeriodForMonth(year: number, month: number): AttendancePeriod {
  const endMonth = new Date(year, month, 1)
  const startMonth = new Date(endMonth.getFullYear(), endMonth.getMonth() - 1, 1)
  return {
    startDate: isoDate(startMonth.getFullYear(), startMonth.getMonth(), 21),
    endDate: isoDate(endMonth.getFullYear(), endMonth.getMonth(), 20),
    key: `${endMonth.getFullYear()}-${String(endMonth.getMonth() + 1).padStart(2, '0')}`
  }
}

export function attendancePeriods(count: number, now = new Date()): AttendancePeriod[] {
  const current = currentAttendancePeriod(now)
  const [year, month] = current.key.split('-').map(Number)
  return Array.from({ length: Math.max(1, count) }, (_, offset) =>
    attendancePeriodForMonth(year!, month! - 1 - offset))
}

/**
 * Defense in depth for the employee selector. The server remains authoritative,
 * but the desktop app never offers rows above the signed-in person's scope.
 */
export function attendanceEmployeesFor(
  user: AuthUser,
  employees: readonly AttendanceEmployee[],
  directory: readonly AttendanceDirectoryEmployee[]
): AttendanceEmployee[] {
  const role = ROLE_ALIASES[user.role] ?? user.role
  if (OPEN_ROLES.has(role)) return [...employees]

  const ownDirectoryRow = directory.find((person) =>
    same(person.employeeCode, user.employeeId) || person.externalId === user.id)
  const ownAliases = new Set([
    user.id,
    user.employeeId,
    ownDirectoryRow?.id,
    ownDirectoryRow?.externalId,
    ownDirectoryRow?.employeeCode
  ].filter((value): value is string => !!value).map(normalized))

  const ownOnly = (): AttendanceEmployee[] =>
    employees.filter((employee) => employeeAliases(employee).some((id) => ownAliases.has(id)))
  if (role !== 'Senior' && role !== 'Assistant Senior') return ownOnly()
  if (!ownDirectoryRow || !departmentKey(ownDirectoryRow) || !teamKey(ownDirectoryRow)) return ownOnly()

  const currentRank = ROLE_RANK[role] ?? 0
  const allowedAliases = new Set(ownAliases)
  for (const person of directory) {
    const candidateRole = ROLE_ALIASES[person.externalPosition ?? ''] ?? person.externalPosition ?? ''
    const candidateRank = ROLE_RANK[candidateRole] ?? 0
    if (candidateRank <= 0 || candidateRank >= currentRank || !sameTeam(ownDirectoryRow, person)) continue
    for (const id of [person.id, person.externalId, person.employeeCode]) {
      if (id) allowedAliases.add(normalized(id))
    }
  }
  return employees.filter((employee) => employeeAliases(employee).some((id) => allowedAliases.has(id)))
}

function sameTeam(left: AttendanceDirectoryEmployee, right: AttendanceDirectoryEmployee): boolean {
  return departmentKey(left) === departmentKey(right) && teamKey(left) === teamKey(right)
}

function departmentKey(person: AttendanceDirectoryEmployee): string | null {
  const value = person.externalDepartment ??
    (person.organizationUnitType === 'DEPARTMENT' ? person.organizationUnitId : null)
  return value ? normalized(value) : null
}

function teamKey(person: AttendanceDirectoryEmployee): string | null {
  const value = person.externalTeamId ??
    (person.organizationUnitType === 'TEAM' ? person.organizationUnitId : null)
  return value ? normalized(value) : null
}

function employeeAliases(employee: AttendanceEmployee): string[] {
  return [employee.id, employee.employeeCode].filter((value): value is string => !!value).map(normalized)
}

function same(left: string | null, right: string): boolean {
  return !!left && normalized(left) === normalized(right)
}

function normalized(value: string): string {
  return value.trim().toLocaleLowerCase()
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

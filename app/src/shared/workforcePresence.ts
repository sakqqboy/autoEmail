import type { StoredEmployee } from './organization'

export type WorkforcePresenceStatus = 'live' | 'stale' | 'unavailable'

export interface WorkforceArrival {
  employeeId: string
  employeeCode: string
  fullName: string
  firstScanAt: string
  rank: number
  points: number
  /** Present when attendance is combined from more than one office scanner. */
  sourceId?: string
  sourceName?: string
}

export interface WorkforceArrivalScore extends WorkforceArrival {
  workDate: string
}

export interface WorkforceLeaderboardEntry {
  employeeId: string
  employeeCode: string
  fullName: string
  points: number
  firstPlaceDays: number
  secondPlaceDays: number
  thirdPlaceDays: number
}

export interface WorkforceRecognition {
  periodStart: string
  periodEnd: string
  announcedOn: string
  createdAt: string
  leaders: WorkforceLeaderboardEntry[]
}

export interface WorkforceScoringPeriod {
  startDate: string
  endDate: string
  announcedOn: string
}

export interface WorkforcePresenceSummary {
  pendingReviews?:Array<{employeeId:string;employeeCode:string;fullName:string;scannedAt:string}>
  workDate?:string
  departures?:Array<{employeeId:string;employeeCode:string;fullName:string;clockOutAt:string;overtimeSeconds:number;sourceName:string}>
  present: number | null
  total: number
  unmatchedScans: number
  arrivals: WorkforceArrival[]
  recognition: WorkforceRecognition | null
  status: WorkforcePresenceStatus
  updatedAt: string | null
  message: string | null
  sources: WorkforceScannerStatus[]
  coverage?: {includedEmployees:number;excludedEmployees:number;excludedSources:string[]}
}

export interface WorkforceScannerStatus {
  id: string
  name: string
  enabled?: boolean
  status: 'live' | 'unavailable'
  message: string | null
}

export interface FingerScanRecord {
  deviceUserId: string | number
  recordTime: Date | string
}

/** One scanner's records and the employees assigned to that office. */
export interface WorkforceScanGroup {
  sourceId: string
  sourceName: string
  records: readonly FingerScanRecord[]
  employees: readonly StoredEmployee[]
}

/** Active employee scan IDs, with and without the scanner's company prefix. */
export function activeEmployeeScanIds(employees: readonly StoredEmployee[]): Set<string> {
  const ids = new Set<string>()
  for (const employee of employees) {
    if (!employee.isActive || !employee.employeeCode) continue
    for (const id of scanIdAliases(employee.employeeCode)) ids.add(id)
  }
  return ids
}

export function countPresentEmployees(
  records: readonly FingerScanRecord[],
  employees: readonly StoredEmployee[],
  now = new Date()
): { present: number; total: number; unmatchedScans: number; arrivals: WorkforceArrival[] } {
  return countPresentEmployeeGroups([
    { sourceId: '', sourceName: '', records, employees }
  ], employees, now)
}

/**
 * Combines scanners without letting equal device IDs at different offices
 * match the wrong employee. Each record is matched only inside its own office
 * directory, then the earliest arrivals are ranked together.
 */
export function countPresentEmployeeGroups(
  groups: readonly WorkforceScanGroup[],
  allEmployees: readonly StoredEmployee[],
  now = new Date()
): { present: number; total: number; unmatchedScans: number; arrivals: WorkforceArrival[] } {
  const activeEmployees = allEmployees.filter((employee) => employee.isActive)
  const firstScanByEmployee = new Map<string, { employee: StoredEmployee; scannedAt: Date }>()
  const unmatched = new Set<string>()

  const sourceByEmployee = new Map<string, Pick<WorkforceScanGroup, 'sourceId' | 'sourceName'>>()
  for (const group of groups) {
    const employeeByScanId = activeEmployeesByScanId(group.employees.filter((employee) => employee.isActive))
    for (const record of group.records) {
      const scannedAt = asValidDate(record.recordTime)
      if (!scannedAt || !isSameLocalDay(scannedAt, now)) continue
      const scanIds = scanIdAliases(record.deviceUserId)
      const employee = matchingEmployee(scanIds, employeeByScanId)
      if (!employee) {
        if (scanIds[0]) unmatched.add(`${group.sourceId}\u0000${scanIds[0]}`)
        continue
      }
      const existing = firstScanByEmployee.get(employee.id)
      if (!existing || scannedAt.getTime() < existing.scannedAt.getTime()) {
        firstScanByEmployee.set(employee.id, { employee, scannedAt })
        sourceByEmployee.set(employee.id, group)
      }
    }
  }

  const arrivals = rankArrivals([...firstScanByEmployee.values()].map(({ employee, scannedAt }) => ({
    employeeId: employee.id,
    employeeCode: employee.employeeCode ?? '',
    fullName: employee.fullName,
    firstScanAt: scannedAt.toISOString(),
    ...(sourceByEmployee.get(employee.id)?.sourceId
      ? {
          sourceId: sourceByEmployee.get(employee.id)!.sourceId,
          sourceName: sourceByEmployee.get(employee.id)!.sourceName
        }
      : {})
  })))
  return {
    present: arrivals.length,
    total: activeEmployees.length,
    unmatchedScans: unmatched.size,
    arrivals
  }
}

/** Builds the persisted daily leaderboard for an inclusive local-date range. */
export function scoreWorkforceArrivals(
  records: readonly FingerScanRecord[],
  employees: readonly StoredEmployee[],
  startDate: string,
  endDate: string
): WorkforceArrivalScore[] {
  return scoreWorkforceArrivalGroups([
    { sourceId: '', sourceName: '', records, employees }
  ], startDate, endDate)
}

/** Builds one company-wide leaderboard from office-scoped scanner records. */
export function scoreWorkforceArrivalGroups(
  groups: readonly WorkforceScanGroup[],
  startDate: string,
  endDate: string
): WorkforceArrivalScore[] {
  const firstScan = new Map<string, { workDate: string; employee: StoredEmployee; scannedAt: Date }>()
  const sourceByKey = new Map<string, Pick<WorkforceScanGroup, 'sourceId' | 'sourceName'>>()

  for (const group of groups) {
    const employeeByScanId = activeEmployeesByScanId(group.employees.filter((employee) => employee.isActive))
    for (const record of group.records) {
      const scannedAt = asValidDate(record.recordTime)
      if (!scannedAt) continue
      const workDate = localDateKey(scannedAt)
      if (workDate < startDate || workDate > endDate) continue
      const employee = matchingEmployee(scanIdAliases(record.deviceUserId), employeeByScanId)
      if (!employee) continue
      const key = `${workDate}\u0000${employee.id}`
      const existing = firstScan.get(key)
      if (!existing || scannedAt.getTime() < existing.scannedAt.getTime()) {
        firstScan.set(key, { workDate, employee, scannedAt })
        sourceByKey.set(key, group)
      }
    }
  }

  const byDate = new Map<string, Array<Omit<WorkforceArrival, 'rank' | 'points'>>>()
  for (const [key, { workDate, employee, scannedAt }] of firstScan.entries()) {
    const day = byDate.get(workDate) ?? []
    day.push({
      employeeId: employee.id,
      employeeCode: employee.employeeCode ?? '',
      fullName: employee.fullName,
      firstScanAt: scannedAt.toISOString(),
      ...(sourceByKey.get(key)?.sourceId
        ? {
            sourceId: sourceByKey.get(key)!.sourceId,
            sourceName: sourceByKey.get(key)!.sourceName
          }
        : {})
    })
    byDate.set(workDate, day)
  }

  return [...byDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([workDate, arrivals]) => rankArrivals(arrivals).map((arrival) => ({ workDate, ...arrival })))
}

/** The recognition published on the 21st covers the preceding 21st-20th cycle. */
export function latestClosedWorkforcePeriod(now = new Date()): WorkforceScoringPeriod {
  const announced = now.getDate() >= 21
    ? new Date(now.getFullYear(), now.getMonth(), 21, 12)
    : new Date(now.getFullYear(), now.getMonth() - 1, 21, 12)
  return {
    startDate: localDateKey(new Date(announced.getFullYear(), announced.getMonth() - 1, 21, 12)),
    endDate: localDateKey(new Date(announced.getFullYear(), announced.getMonth(), 20, 12)),
    announcedOn: localDateKey(announced)
  }
}

export function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function activeEmployeesByScanId(employees: readonly StoredEmployee[]): Map<string, StoredEmployee | null> {
  const result = new Map<string, StoredEmployee | null>()
  for (const employee of employees) {
    if (!employee.employeeCode) continue
    for (const alias of scanIdAliases(employee.employeeCode)) {
      const existing = result.get(alias)
      result.set(alias, existing === undefined || existing?.id === employee.id ? employee : null)
    }
  }
  return result
}

function matchingEmployee(
  scanIds: readonly string[],
  employeeByScanId: ReadonlyMap<string, StoredEmployee | null>
): StoredEmployee | null {
  for (const scanId of scanIds) {
    const employee = employeeByScanId.get(scanId)
    if (employee) return employee
  }
  return null
}

function rankArrivals(
  arrivals: Array<Omit<WorkforceArrival, 'rank' | 'points'>>
): WorkforceArrival[] {
  return arrivals
    .sort((left, right) => new Date(left.firstScanAt).getTime() - new Date(right.firstScanAt).getTime() ||
      left.employeeCode.localeCompare(right.employeeCode) || left.fullName.localeCompare(right.fullName))
    .map((arrival, index) => ({ ...arrival, rank: index + 1, points: [5, 3, 1][index] ?? 0 }))
}

function asValidDate(value: Date | string): Date | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function scanIdAliases(value: string | number): string[] {
  const compact = String(value).trim().toLocaleUpperCase('en-US').replace(/[\s_-]+/g, '')
  if (!compact) return []
  const withoutCompanyPrefix = compact.replace(/^(?:TCF|TH)/, '')
  return withoutCompanyPrefix && withoutCompanyPrefix !== compact
    ? [compact, withoutCompanyPrefix]
    : [compact]
}

function isSameLocalDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
}

import type { WorkforceConfig, WorkforceScannerConfig } from '../../config.ts'
import { ApiError } from '../../common/errors.ts'
import type { Database } from '../../db/pool.ts'
import type { WorkspaceEmployee } from '../workspace/workspace.repository.ts'
import { employees as readEmployees } from '../workspace/workspace.repository.ts'
import { readScanner, type ScanRecord } from './scanner-reader.ts'
import { inboundCollectors } from './collector-store.ts'
import { summarizeTcfDay } from './scan-day.ts'
import {classifyTcfDays,readAttendanceOptions,shiftDate,type AttendanceOptions} from './overnight.ts'

interface AttendanceSource { id: string; name: string }
export interface SourceResult {
  scanner: AttendanceSource
  records: ScanRecord[]
  people: WorkspaceEmployee[]
}

export interface WorkforceSummary {
  workDate?:string
  present: number | null
  total: number
  coverage?: { includedEmployees:number; excludedEmployees:number; excludedSources:string[] }
  unmatchedScans: number
  departures?: Array<{employeeId:string;employeeCode:string;fullName:string;clockOutAt:string;overtimeSeconds:number;sourceName:string}>
  pendingReviews?:Array<{employeeId:string;employeeCode:string;fullName:string;scannedAt:string}>
  arrivals: Array<{
    employeeId: string; employeeCode: string; fullName: string; firstScanAt: string
    rank: number; points: number; sourceId: string; sourceName: string
  }>
  recognition: {
    periodStart: string; periodEnd: string; announcedOn: string; createdAt: string
    leaders: Array<{
      employeeId: string; employeeCode: string; fullName: string; points: number
      firstPlaceDays: number; secondPlaceDays: number; thirdPlaceDays: number
    }>
  } | null
  status: 'live' | 'stale' | 'unavailable'
  updatedAt: string | null
  message: string | null
  sources: Array<{ id: string; name: string; status: 'live' | 'unavailable'; message: string | null; enabled?:boolean }>
}

interface PresenceState {cache?: {at:number; day:string; value:WorkforceSummary}; pending?: Promise<WorkforceSummary>}
const databaseStates = new WeakMap<Database, WeakMap<WorkforceConfig, PresenceState>>()

export function sourceNames(config: WorkforceConfig): AttendanceSource[] {
  return config.scanners.map(({ id, name }) => ({ id, name }))
}

export async function presence(db: Database, config: WorkforceConfig, force = false, quick = false): Promise<WorkforceSummary> {
  if (!config.enabled && !(await inboundCollectors(db)).length) throw new ApiError('DIRECTORY_UNAVAILABLE', 'The central workforce collector is not enabled yet.')
  const states = databaseStates.get(db) ?? new WeakMap<WorkforceConfig, PresenceState>()
  databaseStates.set(db, states)
  const state = states.get(config) ?? {}
  states.set(config, state)
  const day = bangkokDateKey(new Date())
  if (!force && state.cache && Date.now() - state.cache.at < 60_000 && state.cache.day === day) return state.cache.value
  if (!state.pending) state.pending = collect(db, config, force).then(value => {
    state.cache = value.present !== null ? {at:Date.now(),day,value} : undefined
    return value
  }).finally(() => { state.pending = undefined })
  const refresh = state.pending
  if (quick && !force) {
    // The collector can take tens of seconds. Never withhold today's confirmed ledger while it runs.
    void refresh.catch(() => undefined)
    const ledger = await collect(db,config,false,true)
    if (ledger.present !== null) return ledger
  }
  return refresh
}

/** Fresh ledger-only view for Local Home events; bypasses the minute cache. */
export function storedPresence(db:Database,config:WorkforceConfig,policyDb:Database=db):Promise<WorkforceSummary>{
  return collect(db,config,false,true,policyDb)
}

async function collect(db: Database, config: WorkforceConfig, force: boolean, ledgerOnly=false,policyDb:Database=db): Promise<WorkforceSummary> {
  const inbound=await inboundCollectors(db)
  const enabled=(id:string,flag?:boolean)=>inbound.some(row=>row.id===id)||config.enabled&&flag!==false
  const people = await readEmployees(db)
  const active = people.filter((employee) => employee.isActive)
  const included=new Set(config.scanners.filter(scanner=>enabled(scanner.id,scanner.enabled)).flatMap(scanner=>employeesForScanner(active,scanner,config)).map(person=>person.externalId))
  const coverage={includedEmployees:included.size,excludedEmployees:active.length-included.size,excludedSources:config.scanners.filter(scanner=>!enabled(scanner.id,scanner.enabled)).map(scanner=>scanner.id)}
  const ledgerTimes = ledgerOnly ? await db.query<{id:string; at:Date|null; fresh:boolean}>(
    `SELECT terminal_id AS id,last_sync_at AS at,COALESCE(status='READY' AND last_sync_at >= now()-interval '2 minutes',false) AS fresh FROM terminal_scan_sync`) : []
  const { groups, sources } = ledgerOnly ? {
    groups: [] as SourceResult[],
    sources: config.scanners.map(scanner => {
      const collector=inbound.find(row=>row.id===scanner.id)
      const fresh = collector?collector.fresh:enabled(scanner.id,scanner.enabled) && ledgerTimes.some(row=>row.id===scanner.id && row.fresh)
      return {id:scanner.id,name:scanner.name,enabled:enabled(scanner.id,scanner.enabled),status:fresh?'live' as const:'unavailable' as const,
        message:fresh?null:collector?'Office collector is offline or catching up. Showing stored scans.':scanner.enabled===false?'Scanner collection is paused in this environment.':scanner.name+' has no recent confirmed read. Showing recorded scans while the collector checks again.'}
    })
  } : await scannerGroups(db, config, force)
  const recognitionPeriod = latestClosedPeriod(new Date())
  const today = bangkokDateKey(new Date())

  // Inbound coverage starts at the collector's chosen date. Preserve historical awards.
  const allFresh = !inbound.length && !ledgerOnly && groups.length === sourceNames(config).length
  // A failed reader can still have genuine scans collected earlier today.
  // Keep its unavailable status and reserve score writes for complete live reads.
  for (const scanner of config.scanners) {
    if (!enabled(scanner.id,scanner.enabled) || groups.some(group => group.scanner.id === scanner.id)) continue
    const records = await db.query<ScanRecord>(
      `SELECT device_user_id AS "deviceUserId", scanned_at::text AS "recordTime"
       FROM terminal_scans WHERE terminal_id = $1 AND scanned_at >= $2::timestamptz
       AND scanned_at < $2::timestamptz + interval '48 hours'`,
      [scanner.id, shiftDate(today,-1) + 'T00:00:00+07:00'])
    if (ledgerOnly || records.some(row=>bangkokDateKey(new Date(row.recordTime))===today)) groups.push({scanner, records, people: employeesForScanner(active, scanner, config)})
  }
  if (groups.length === 0) {
    return {
      workDate:today,present: null, total: included.size, coverage, unmatchedScans: 0, arrivals: [],
      recognition: await recognition(db, recognitionPeriod.announcedOn),
      status: 'unavailable', updatedAt: null,
      message: sources.map((source) => source.message).filter(Boolean).join(' '), sources
    }
  }

  const options=await readAttendanceOptions(policyDb,shiftDate(recognitionPeriod.startDate,-1),shiftDate(today,1))
  const classified=classifyPresenceGroups(groups,today,options)
  const scoredToday = scores(classified.groups, today, today)
  const unmatched = unmatchedToday(groups, today)
  if (allFresh) {
    const periodScores = scores(classified.groups, recognitionPeriod.startDate, today)
    await storeScores(db, recognitionPeriod.startDate, today, periodScores)
    await ensureRecognition(db, recognitionPeriod)
  }
  const departures=classified.departures
  const departed=new Set(departures.map(row=>row.employeeId))
  const arrivals = scoredToday.filter(row=>!departed.has(row.employeeId)).map(({ workDate: _workDate, ...arrival }) => arrival)
  const unavailable = sources.filter((source) => source.status === 'unavailable')
  const notes = unavailable.map((source) => source.message).filter((value): value is string => Boolean(value))
  if (unmatched > 0) notes.push(`${unmatched} attendance users were not found in the shared employee directory.`)
  return {
    workDate:today,present: arrivals.length,
    total: included.size,
    coverage,
    unmatchedScans: unmatched,
    arrivals,
    departures,
    pendingReviews:classified.pendingReviews,
    recognition: await recognition(db, recognitionPeriod.announcedOn),
    status: unavailable.length === 0 ? 'live' : 'stale',
    updatedAt: inbound.length ? inbound.map(row=>new Date(row.at).toISOString()).sort().at(-1) ?? null : ledgerOnly ? ledgerTimes.filter(row=>row.at).map(row=>new Date(row.at!).toISOString()).sort().at(-1) ?? null : new Date().toISOString(),
    message: notes.join(' ') || null,
    sources
  }
}

function classifyPresenceGroups(groups:SourceResult[],day:string,options:AttendanceOptions){
 const result:SourceResult[]=[],departures:NonNullable<WorkforceSummary['departures']>=[],pendingReviews:NonNullable<WorkforceSummary['pendingReviews']>=[]
 for(const group of groups){
  if(group.scanner.id!=='tcf'){result.push(group);continue}
  const people=new Map<string,{employee:WorkspaceEmployee;stamps:number[]}>(),records:ScanRecord[]=[]
  const ids=employeesByScanId(group.people)
  for(const row of group.records){
   const employee=matchEmployee(row.deviceUserId,ids),at=Date.parse(row.recordTime)
   if(!employee||!Number.isFinite(at))continue
   const entry=people.get(employee.externalId)??{employee,stamps:[]}
   entry.stamps.push(at);people.set(employee.externalId,entry)
  }
  for(const {employee,stamps} of people.values()){
   const timeline=classifyTcfDays(employee.externalId,stamps,options)
   for(const row of timeline.values())if(row.clockIn!==null)records.push({deviceUserId:employee.deviceUserId||employee.employeeCode||'',recordTime:new Date(row.clockIn).toISOString()})
   const current=timeline.get(day)
   if(current?.clockOut!==null&&current?.clockOut!==undefined)departures.push({employeeId:employee.externalId,employeeCode:employee.employeeCode??'',fullName:employee.fullName,sourceName:group.scanner.name,clockOutAt:new Date(current.clockOut).toISOString(),overtimeSeconds:current.overtimeSeconds})
   for(const scan of current?.earlyScans??[])if(scan.classification==='pending_review')pendingReviews.push({employeeId:employee.externalId,employeeCode:employee.employeeCode??'',fullName:employee.fullName,scannedAt:scan.scannedAt})
  }
  result.push({...group,records})
 }
 return {groups:result,departures:departures.sort((a,b)=>a.clockOutAt.localeCompare(b.clockOutAt)),pendingReviews}
}

export async function scannerGroups(db: Database, config: WorkforceConfig, force = false, includeInactive = false): Promise<{ groups: SourceResult[]; sources: WorkforceSummary['sources'] }> {
  const inbound=await inboundCollectors(db)
  if (!config.enabled && !inbound.length) throw new ApiError('DIRECTORY_UNAVAILABLE', 'Finger scan collection is not enabled.')
  const active = (await readEmployees(db)).filter(employee => includeInactive || employee.isActive)
  const results = await Promise.all(config.scanners.map(async scanner => {
    const people = employeesForScanner(active, scanner, config)
    const collector=inbound.find(row=>row.id===scanner.id)
    if(collector){
      const records=await db.query<ScanRecord>(`SELECT device_user_id AS "deviceUserId",scanned_at::text AS "recordTime",verification AS status,punch FROM terminal_scans WHERE terminal_id=$1 ORDER BY scanned_at DESC LIMIT 250001`,[scanner.id])
      if(records.length>250000)throw ApiError.validation('Terminal history exceeds the report limit. Use the raw history date filter.')
      return {group:{scanner,records,people},source:{id:scanner.id,name:scanner.name,enabled:true,status:collector.fresh?'live' as const:'unavailable' as const,message:collector.fresh?null:'Office collector is offline or catching up. Showing stored scans.'}}
    }
    if(!config.enabled||scanner.enabled===false)return {group:null,source:{id:scanner.id,name:scanner.name,status:'unavailable' as const,enabled:false,
      message:'Scanner collection is paused in this environment.'}}
    try {
      await config.connectionReady?.(scanner)
      return { group: { scanner, records: await (config.readScanner??readScanner)(scanner, force), people },
        source: { id: scanner.id, name: scanner.name, status: 'live' as const, message: null } }
    } catch (error) {
      return { group: null, source: { id: scanner.id, name: scanner.name, status: 'unavailable' as const, message: scannerError(scanner, error) } }
    }
  }))
  return { groups: results.flatMap(result => result.group ? [result.group] : []), sources: results.map(result => result.source) }
}

function scores(groups: SourceResult[], startDate: string, endDate: string): Array<{
  workDate: string; employeeId: string; employeeCode: string; fullName: string; firstScanAt: string
  rank: number; points: number; sourceId: string; sourceName: string
}> {
  const first = new Map<string, {
    workDate: string; employee: WorkspaceEmployee; scannedAt: Date; scanner: AttendanceSource
  }>()
  for (const group of groups) {
    const byId = employeesByScanId(group.people)
    for (const record of group.records) {
      const date = new Date(record.recordTime)
      if (Number.isNaN(date.getTime())) continue
      const workDate = bangkokDateKey(date)
      if (workDate < startDate || workDate > endDate) continue
      if(group.scanner.id==='tcf'&&summarizeTcfDay(workDate,[date.getTime()]).clockIn===null)continue
      const employee = matchEmployee(record.deviceUserId, byId)
      if (!employee) continue
      const key = `${workDate}\u0000${employee.externalId}`
      const previous = first.get(key)
      if (!previous || date < previous.scannedAt) first.set(key, { workDate, employee, scannedAt: date, scanner: group.scanner })
    }
  }
  const byDay = new Map<string, Array<typeof first extends Map<string, infer V> ? V : never>>()
  for (const value of first.values()) byDay.set(value.workDate, [...(byDay.get(value.workDate) ?? []), value])
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([workDate, rows]) =>
    rows.sort((a, b) => a.scannedAt.getTime() - b.scannedAt.getTime() ||
      (a.employee.employeeCode ?? '').localeCompare(b.employee.employeeCode ?? ''))
      .map((row, index) => ({
        workDate, employeeId: row.employee.externalId,
        employeeCode: row.employee.employeeCode ?? '', fullName: row.employee.fullName,
        firstScanAt: row.scannedAt.toISOString(), rank: index + 1, points: [5, 3, 1][index] ?? 0,
        sourceId: row.scanner.id, sourceName: row.scanner.name
      }))
  )
}

function unmatchedToday(groups: SourceResult[], day: string): number {
  const unmatched = new Set<string>()
  for (const group of groups) {
    const byId = employeesByScanId(group.people)
    for (const record of group.records) {
      const date = new Date(record.recordTime)
      if (Number.isNaN(date.getTime()) || bangkokDateKey(date) !== day) continue
      const matched = Boolean(matchEmployee(record.deviceUserId, byId))
      if (!matched) unmatched.add(`${group.scanner.id}:${scanAliases(record.deviceUserId)[0] ?? ''}`)
    }
  }
  return unmatched.size
}

export function employeesByScanId(people: WorkspaceEmployee[]): Map<string, WorkspaceEmployee | null> {
  const map = new Map<string, WorkspaceEmployee | null>()
  for (const person of people) {
    const identifier = person.deviceUserId || person.employeeCode
    if (!identifier) continue
    const aliases = person.deviceUserId ? [`device:${String(identifier).normalize('NFKC').trim()}`] : scanAliases(identifier).map(alias => `legacy:${alias}`)
    for (const alias of aliases) {
      const previous = map.get(alias)
      map.set(alias, previous === undefined || previous?.externalId === person.externalId ? person : null)
    }
  }
  return map
}

export function matchEmployee(value: string | number, map: Map<string, WorkspaceEmployee | null>): WorkspaceEmployee | null {
  const exact = `device:${String(value).normalize('NFKC').trim()}`
  if (map.has(exact)) return map.get(exact) ?? null
  const matches = new Map<string, WorkspaceEmployee>()
  for (const alias of scanAliases(value)) {
    const person = map.get(`legacy:${alias}`)
    if (person === null) return null
    if (person) matches.set(person.externalId, person)
  }
  return matches.size === 1 ? [...matches.values()][0]! : null
}

export function employeesForScanner(people: WorkspaceEmployee[], scanner: WorkforceScannerConfig, config: WorkforceConfig): WorkspaceEmployee[] {
  const assignedElsewhere = new Set(config.scanners.filter(other => other.id !== scanner.id && other.entityId).map(other => other.entityId))
  return people.filter(person => scanner.entityId ? person.externalEntityId === scanner.entityId : !assignedElsewhere.has(person.externalEntityId ?? ''))
}

function scanAliases(value: string | number): string[] {
  const exact = String(value).normalize('NFKC').trim()
  return exact ? [exact] : []
}

async function storeScores(db: Database, from: string, to: string, rows: ReturnType<typeof scores>): Promise<void> {
  await db.transaction({ userId: null }, async (client) => {
    await client.query('DELETE FROM workforce_arrival_scores WHERE work_date BETWEEN $1 AND $2', [from, to])
    await client.query(
      `INSERT INTO workforce_arrival_scores
         (work_date, user_id, source_id, source_name, first_scan_at, arrival_rank, points)
       SELECT r."workDate", u.id, r."sourceId", r."sourceName", r."firstScanAt", r.rank, r.points
       FROM jsonb_to_recordset($1::jsonb) AS r("workDate" date, "employeeId" text,
         "sourceId" text, "sourceName" text, "firstScanAt" timestamptz, rank integer, points integer)
       JOIN users u ON u.tcg_user_id = r."employeeId"`,
      [JSON.stringify(rows)]
    )
  })
}

interface Period { startDate: string; endDate: string; announcedOn: string }

function latestClosedPeriod(now: Date): Period {
  const bangkok = bangkokParts(now)
  const announced = new Date(Date.UTC(bangkok.year, bangkok.month - (bangkok.day >= 21 ? 1 : 2), 21, 5))
  const announcedParts = bangkokParts(announced)
  const start = new Date(Date.UTC(announcedParts.year, announcedParts.month - 2, 21, 5))
  const end = new Date(Date.UTC(announcedParts.year, announcedParts.month - 1, 20, 5))
  return { startDate: bangkokDateKey(start), endDate: bangkokDateKey(end), announcedOn: bangkokDateKey(announced) }
}

async function ensureRecognition(db: Database, period: Period): Promise<void> {
  await db.transaction({ userId: null }, async (client) => {
    await client.query(
      `INSERT INTO workforce_monthly_recognitions (announced_on, period_start, period_end, leaders)
       SELECT $3::date, $1::date, $2::date, coalesce(jsonb_agg(to_jsonb(r) ORDER BY r."points" DESC), '[]'::jsonb)
       FROM (
         SELECT u.tcg_user_id AS "employeeId", coalesce(u.employee_code, '') AS "employeeCode",
                u.display_name AS "fullName", sum(s.points)::int AS points,
                count(*) FILTER (WHERE s.arrival_rank = 1)::int AS "firstPlaceDays",
                count(*) FILTER (WHERE s.arrival_rank = 2)::int AS "secondPlaceDays",
                count(*) FILTER (WHERE s.arrival_rank = 3)::int AS "thirdPlaceDays"
         FROM workforce_arrival_scores s JOIN users u ON u.id = s.user_id
         WHERE s.work_date BETWEEN $1 AND $2 GROUP BY u.id
         HAVING sum(s.points) > 0
         ORDER BY points DESC, "firstPlaceDays" DESC, "secondPlaceDays" DESC, "thirdPlaceDays" DESC, u.display_name
         LIMIT 3
       ) r
       ON CONFLICT (announced_on) DO NOTHING`,
      [period.startDate, period.endDate, period.announcedOn]
    )
  })
}

async function recognition(db: Database, announcedOn: string): Promise<WorkforceSummary['recognition']> {
  return (await db.one(
    `SELECT period_start::text AS "periodStart", period_end::text AS "periodEnd",
            announced_on::text AS "announcedOn",
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
            leaders FROM workforce_monthly_recognitions WHERE announced_on = $1`,
    [announcedOn]
  )) as WorkforceSummary['recognition']
}

const bangkokCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
})
function bangkokDateKey(date: Date): string {
  return bangkokCalendar.format(date)
}

function bangkokParts(date: Date): { year: number; month: number; day: number } {
  const parts = bangkokCalendar.formatToParts(date)
  const number = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((part) => part.type === type)?.value)
  return { year: number('year'), month: number('month'), day: number('day') }
}

function scannerError(scanner: WorkforceScannerConfig, error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  if (/timeout|time out/i.test(detail)) return `${scanner.name} did not respond.`
  if (/comm(?:unication)?\s*key|unauth|password/i.test(detail)) return `${scanner.name} rejected its communication key.`
  return `${scanner.name} could not be reached.`
}


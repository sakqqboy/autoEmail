import { requireProgram,programAllowed } from '../app-control/program-access.ts'
import type { WorkforceConfig } from '../../config.ts'
import type { RequestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import type { WorkspaceEmployee } from '../workspace/workspace.repository.ts'
import { employees as readEmployees, catalog as readCatalog } from '../workspace/workspace.repository.ts'
import { organizationAttendanceScope } from '../workspace/organization-access.ts'
import { employeesByScanId, matchEmployee, scannerGroups, employeesForScanner } from './workforce.service.ts'
import type { Database } from '../../db/pool.ts'
import { classifyTcfDays,readAttendanceOptions,shiftDate,scanDate,dayStart,type EarlyScan,type ReviewDecision } from './overnight.ts'

interface Day {
  date: string; clockIn: string | null; clockOut: string | null; totalHours: number
  status: string; leaveType: null; overtimeSeconds?:number; firstScan?:string|null; lastScan?:string|null
  clockOutDate?:string|null;earlyScans?:EarlyScan[];overnight?:boolean
  flags: { isLate: false; isEarlyOut: false; missingClockOut: boolean; missingClockIn?:boolean;pendingReview?:boolean }
}
interface Employee {
  source: 'finger-scan'; sourceMessage: string | null
  scanPolicy?:'tcf-1730-1800'
  canEditAttendance?:boolean
  overnightOptions?:Record<string,{enabled:boolean;revision:number}>
  id: string; employeeCode: string | null; name: string; department: string | null; team: string | null
  daily: Record<string, Day>
  summary: { daysWorked: number; daysLate: number; daysAbsent: number; totalHours: number; overtimeSeconds?:number }
}
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' })
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })

export function validatePeriod(start: unknown, end: unknown): { startDate: string; endDate: string } {
  const valid = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v
  if (!valid(start) || !valid(end) || start > end || Date.parse(end) - Date.parse(start) > 62 * 86400000) {
    throw ApiError.validation('Choose a valid attendance period of at most 63 days.')
  }
  return { startDate: start, endDate: end }
}

/** Keep the existing self/team/HR visibility on the server as well as the client. */
export function attendanceScope(context: RequestContext, people: WorkspaceEmployee[], ownExternalId?: string, units: import('../workspace/workspace.repository.ts').WorkspaceUnit[] = []): WorkspaceEmployee[] {
  if (context.caller.roleCodes.includes('SYS_ADMIN')) return people
  if (context.caller.organizationAccess) {
    const own = people.find(person => ownExternalId ? person.externalId === ownExternalId : person.employeeCode?.toUpperCase() === context.caller.user.employeeCode?.toUpperCase())
    return organizationAttendanceScope(context.caller.organizationAccess, people, own, units)
  }
  const role = ({ Staff: 'Junior', 'Team Leader': 'Senior', Admin: 'Management' } as Record<string, string>)[context.caller.user.tcgRole ?? ''] ?? context.caller.user.tcgRole
  if (context.caller.roleCodes.includes('SYS_ADMIN') || context.caller.department?.portalDepartment === 'hr' ||
      ['Management', 'Assistant Manager', 'Super Admin', 'HR', 'Assistant HR'].includes(role ?? '')) return people
  const own = people.find(person => ownExternalId ? person.externalId === ownExternalId : person.employeeCode && person.employeeCode.toUpperCase() === context.caller.user.employeeCode?.toUpperCase())
  if (!own) return []
  if (!['Senior', 'Assistant Senior'].includes(role ?? '') || !own.externalDepartment || !own.externalTeamId) return [own]
  const ranks: Record<string, number> = { Junior: 1, Staff: 1, 'Admin Junior': 1, 'Assistant Senior': 2, Senior: 3, 'Team Leader': 3 }
  return people.filter(person => person.externalId === own.externalId ||
    person.externalDepartment === own.externalDepartment && person.externalTeamId === own.externalTeamId &&
    (ranks[person.externalRole ?? person.externalPosition ?? ''] ?? 0) > 0 && (ranks[person.externalRole ?? person.externalPosition ?? ''] ?? 0) < ranks[role!]!)
}

export async function attendanceRecords(context: RequestContext, config: WorkforceConfig, input: { startDate?: unknown; endDate?: unknown; employeeId?: unknown; scope?: unknown }, dataDb:Database=context.db) {
  const period = validatePeriod(input.startDate, input.endDate)
  if (input.scope === 'mail' && context.caller.programAccess) requireProgram(context.caller,'attendance-mail-sender')
  else if (input.scope === 'mail' && !context.caller.roleCodes.includes('SYS_ADMIN') && !(context.caller.organizationAccess ? context.caller.organizationAccess.grants.attendanceMail : context.caller.department?.portalDepartment === 'hr')) {
    throw ApiError.forbidden('Only HR can load the complete attendance mail run.')
  }
  const { groups, sources } = await scannerGroups(dataDb, config, false, true)
  if (!groups.length) throw new ApiError('DIRECTORY_UNAVAILABLE', 'Finger scanners could not be reached. Check the office LAN or VPN.')
  const all = await readEmployees(dataDb)
  const own = await context.db.one<{ id: string }>('SELECT tcg_user_id AS id FROM users WHERE id=$1', [context.caller.user.id])
  const visible = attendanceScope(context, all, own?.id, (await readCatalog(dataDb)).units).filter(person => !input.employeeId || person.externalId === input.employeeId)
  if (input.employeeId && !visible.length) throw ApiError.forbidden('This attendance record is outside your access.')
  const start=shiftDate(period.startDate,-1),end=shiftDate(period.endDate,1)
  const options=await readAttendanceOptions(context.db,start,end)
  const result = new Map<string, Employee>(visible.map(person => [person.externalId, {
    canEditAttendance:programAllowed(context.caller,'time-attendance',true),
    overnightOptions:Object.fromEntries([...options.overnight].filter(([key])=>key.startsWith(person.externalId+'\u0000')).map(([key,value])=>[key.split('\u0000')[1]!,{enabled:value.enabled,revision:value.revision}])),
    ...(config.scanners.some(scanner=>scanner.id==='tcf'&&employeesForScanner([person],scanner,config).length)?{scanPolicy:'tcf-1730-1800' as const}:{}),
    source: 'finger-scan', sourceMessage: sources.filter(source => source.status === 'unavailable' && config.scanners.some(scanner =>
      scanner.id === source.id && employeesForScanner([person], scanner, config).length > 0))
      .map(source => source.message).join(' ') || null,
    id: person.externalId, employeeCode: person.employeeCode, name: person.fullName,
    department: person.externalDepartment, team: person.externalTeamId, daily: {},
    summary: { daysWorked: 0, daysLate: 0, daysAbsent: 0, totalHours: 0 }
  }]))
  const stamps = new Map<string, Map<string, Set<number>>>()
  for (const group of groups) {
    const ids = employeesByScanId(group.people)
    for (const row of group.records) {
      const person = matchEmployee(row.deviceUserId, ids)
      if (!person || !result.has(person.externalId)) continue
      const stamp = Date.parse(row.recordTime)
      if (!Number.isFinite(stamp)) continue
      const day = dayFormat.format(new Date(stamp))
      if (day < start || day > end) continue
      if (!stamps.has(person.externalId)) stamps.set(person.externalId, new Map())
      const days = stamps.get(person.externalId)!
      if (!days.has(day)) days.set(day, new Set())
      days.get(day)!.add(stamp)
    }
  }
  for (const [id, days] of stamps) {
    const person = result.get(id)!
    if(person.scanPolicy){
      const classified=classifyTcfDays(id,[...days.values()].flatMap(scans=>[...scans]),options)
      for(const [date,row] of classified){
        if(date<period.startDate||date>period.endDate)continue
        const format=(at:number|null)=>at===null?null:timeFormat.format(new Date(at))
        const assigned=row.clockIn!==null||row.clockOut!==null
        const totalHours=row.clockIn!==null&&row.clockOut!==null?(row.clockOut-row.clockIn)/3600000:0
        person.daily[date]={date,clockIn:format(row.clockIn),clockOut:format(row.clockOut),clockOutDate:row.clockOut===null?null:scanDate(row.clockOut),
          totalHours,overtimeSeconds:row.overtimeSeconds,firstScan:format(row.first),lastScan:format(row.last),earlyScans:row.earlyScans,overnight:row.overnight,
          status:row.pending?'pending_review':row.clockOut!==null?'checked_out':row.clockIn!==null?'present':'overnight_checkout',leaveType:null,
          flags:{isLate:false,isEarlyOut:false,missingClockIn:assigned&&row.clockIn===null,missingClockOut:assigned&&row.clockOut===null,pendingReview:row.pending}}
        if(assigned)person.summary.daysWorked++
        person.summary.totalHours+=totalHours
        person.summary.overtimeSeconds=(person.summary.overtimeSeconds??0)+row.overtimeSeconds
      }
      continue
    }
    for (const [date, scans] of days) {
      if(date<period.startDate||date>period.endDate)continue
      const ordered = [...scans].sort((a, b) => a - b)
      const first = ordered[0]!, last = ordered.length > 1 ? ordered[ordered.length - 1]! : null
      const totalHours = last === null||first===null ? 0 : (last - first) / 3600000
      person.daily[date] = { date, clockIn: first===null?null:timeFormat.format(new Date(first)), clockOut: last === null ? null : timeFormat.format(new Date(last)),
        totalHours, status:'present', leaveType: null,
        flags: { isLate: false, isEarlyOut: false, missingClockOut: last === null } }
      person.summary.daysWorked++
      person.summary.totalHours += totalHours
    }
  }
  return { ...period, employees: [...result.values()], source: 'finger-scan' as const, sources,
    message: sources.filter(source => source.status === 'unavailable').map(source => source.message).join(' ') || null }
}

export type AttendanceChoice={employeeId:string;workDate?:string;enabled?:boolean;scannedAt?:string;decision?:ReviewDecision;revision:number}
export async function saveAttendanceChoice(context:RequestContext,config:WorkforceConfig,kind:'overnight'|'review',input:AttendanceChoice,dataDb:Database=context.db){
  requireProgram(context.caller,'time-attendance',true)
  const all=await readEmployees(dataDb),own=await context.db.one<{id:string}>('SELECT tcg_user_id AS id FROM users WHERE id=$1',[context.caller.user.id])
  const target=attendanceScope(context,all,own?.id,(await readCatalog(dataDb)).units).find(row=>row.externalId===input.employeeId)
  const scanner=config.scanners.find(row=>row.id==='tcf')
  if(!target||!scanner||!employeesForScanner([target],scanner,config).length)throw ApiError.forbidden('This TCF attendance record is outside your access.')
  let key:string
  if(kind==='overnight'){validatePeriod(input.workDate,input.workDate);key=input.workDate!}
  else{
    const at=Date.parse(input.scannedAt??'');key=Number.isFinite(at)?new Date(at).toISOString():''
    if(!key||at-dayStart(scanDate(at))>=6*3600000)throw ApiError.validation('Only scans before 06:00 can be reviewed here.')
    const groups=await scannerGroups(dataDb,config,false,true)
    if(!groups.groups.some(group=>group.scanner.id==='tcf'&&group.records.some(row=>Date.parse(row.recordTime)===at&&matchEmployee(row.deviceUserId,employeesByScanId([target]))?.externalId===target.externalId)))throw ApiError.validation('The original scan was not found for this employee.')
  }
  const table=kind==='overnight'?'attendance_overnight_options':'attendance_scan_reviews'
  const column=kind==='overnight'?'work_date':'scanned_at',valueColumn=kind==='overnight'?'enabled':'decision'
  return context.db.transaction({userId:context.caller.user.id,...context.audit},async client=>{
    const values=[input.employeeId,key,kind==='overnight'?input.enabled:input.decision,context.caller.user.id]
    const result=input.revision===0?await client.query(`INSERT INTO ${table}(employee_external_id,${column},${valueColumn},updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(employee_external_id,${column}) DO NOTHING RETURNING revision`,values)
      :await client.query(`UPDATE ${table} SET ${valueColumn}=$3,updated_by=$4,updated_at=now(),revision=revision+1 WHERE employee_external_id=$1 AND ${column}=$2 AND revision=$5 RETURNING revision`,[...values,input.revision])
    if(!result.rowCount)throw new ApiError('CONFLICT','This attendance choice changed. Refresh and try again.')
    return {revision:result.rows[0].revision as number}
  })
}

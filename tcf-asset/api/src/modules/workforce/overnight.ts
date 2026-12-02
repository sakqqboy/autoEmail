import type {Database} from '../../db/pool.ts'

const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'})
export const scanDate=(at:number)=>dayFormat.format(new Date(at))
export const shiftDate=(day:string,days:number)=>scanDate(Date.parse(day+'T12:00:00+07:00')+days*86400000)
export const dayStart=(day:string)=>Date.parse(day+'T00:00:00+07:00')
export type ReviewDecision='clock_in'|'previous_day_out'|'auto'
export interface EarlyScan {scannedAt:string;decision:ReviewDecision;revision:number;classification:'clock_in'|'previous_day_out'|'pending_review'}
export interface ScanDay {
 date:string;clockIn:number|null;clockOut:number|null;first:number|null;last:number|null
 overtimeSeconds:number;earlyScans:EarlyScan[];pending:boolean;overnight:boolean
}
export interface AttendanceOptions {
 overnight:Map<string,{enabled:boolean;revision:number}>
 reviews:Map<string,{decision:ReviewDecision;revision:number}>
}
export const optionKey=(employeeId:string,key:string)=>employeeId+'\u0000'+key
export async function readAttendanceOptions(db:Database,start:string,end:string):Promise<AttendanceOptions>{
 const [overnight,reviews]=await Promise.all([
  db.query<{employeeId:string;date:string;enabled:boolean;revision:number}>(`SELECT employee_external_id AS "employeeId",work_date::text AS date,enabled,revision FROM attendance_overnight_options WHERE work_date BETWEEN $1::date AND $2::date`,[start,end]),
  db.query<{employeeId:string;at:Date;decision:ReviewDecision;revision:number}>(`SELECT employee_external_id AS "employeeId",scanned_at AS at,decision,revision FROM attendance_scan_reviews WHERE scanned_at >= $1::timestamptz AND scanned_at < $2::timestamptz+interval '24 hours'`,[start+'T00:00:00+07:00',end+'T00:00:00+07:00'])
 ])
 return {overnight:new Map(overnight.map(row=>[optionKey(row.employeeId,row.date),row])),reviews:new Map(reviews.map(row=>[optionKey(row.employeeId,row.at.toISOString()),row]))}
}

/** The 00:00 Home reset is independent of an explicitly linked overnight checkout. */
export function classifyTcfDays(employeeId:string,stamps:Iterable<number>,options:AttendanceOptions):Map<string,ScanDay>{
 const result=new Map<string,ScanDay>()
 const get=(date:string)=>{
  let value=result.get(date)
  if(!value){value={date,clockIn:null,clockOut:null,first:null,last:null,overtimeSeconds:0,earlyScans:[],pending:false,overnight:options.overnight.get(optionKey(employeeId,date))?.enabled??false};result.set(date,value)}
  return value
 }
 const assign=(day:ScanDay,at:number,out:boolean)=>{
  day.first=day.first===null?at:Math.min(day.first,at);day.last=day.last===null?at:Math.max(day.last,at)
  if(out)day.clockOut=day.clockOut===null?at:Math.max(day.clockOut,at)
  else day.clockIn=day.clockIn===null?at:Math.min(day.clockIn,at)
 }
 const ordered=[...new Set(stamps)].filter(Number.isFinite).sort((a,b)=>a-b)
 // Seed ordinary scans first, so an early arrival can see yesterday's known checkout.
 for(const at of ordered){const date=scanDate(at),offset=at-dayStart(date);if(offset<6*3600000)continue;assign(get(date),at,offset>=(17*60+30)*60000)}
 const closedDays=new Set([...result.values()].filter(day=>day.clockOut!==null).map(day=>day.date))
 for(const at of ordered){
  const date=scanDate(at);if(at-dayStart(date)>=6*3600000)continue
  const current=get(date),previousDate=shiftDate(date,-1)
  const saved=options.reviews.get(optionKey(employeeId,new Date(at).toISOString()))
  const decision=saved?.decision??'auto'
  const classification=decision!=='auto'?decision:options.overnight.get(optionKey(employeeId,previousDate))?.enabled?'previous_day_out':closedDays.has(previousDate)?'clock_in':'pending_review'
  current.earlyScans.push({scannedAt:new Date(at).toISOString(),decision,revision:saved?.revision??0,classification})
  if(classification==='previous_day_out')assign(get(previousDate),at,true)
  else if(classification==='clock_in')assign(current,at,false)
  else current.pending=true
 }
 for(const day of result.values()){
  day.overtimeSeconds=day.clockOut===null?0:Math.max(0,Math.floor((day.clockOut-dayStart(day.date)-18*3600000)/1000))
  if(day.clockIn!==null&&day.clockOut===null&&result.get(shiftDate(day.date,1))?.earlyScans.some(scan=>scan.classification==='pending_review'))day.pending=true
 }
 return result
}

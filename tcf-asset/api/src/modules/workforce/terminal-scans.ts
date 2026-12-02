import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { createHash } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import type { WorkforceConfig, WorkforceScannerConfig } from '../../config.ts'
import type { RequestContext } from '../../common/context.ts'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database, AuditContext } from '../../db/pool.ts'
import { readScanner, type ScanRecord } from './scanner-reader.ts'
import { employees as readEmployees } from '../workspace/workspace.repository.ts'
import { employeesByScanId, employeesForScanner, matchEmployee } from './workforce.service.ts'
import { inboundCollectors } from './collector-store.ts'

const paused='Scanner collection is paused in this environment.'
const columns=`id::int AS id,device_user_id AS "userId",''::text AS uid,
 to_char(scanned_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD"T"HH24:MI:SS')||'+07:00' AS "scannedAt",
 verification AS status,punch,host(device_ip) AS "deviceIp",device_port AS "devicePort"`
const day=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value
const querySchema=z.object({from:z.string().refine(day).optional(),to:z.string().refine(day).optional(),search:z.string().trim().max(100).default(''),
 limit:z.coerce.number().int().min(1).max(200).default(100),offset:z.coerce.number().int().min(0).max(1_000_000).default(0)}).strict()
 .refine(q=>!q.from||!q.to||q.from<=q.to,'Choose a valid date range.')
interface StoredScan {id:number;userId:string;uid:string;scannedAt:string;status:number|null;punch:number|null;deviceIp:string;devicePort:number}

export function normalizedTerminalRecords(rows:ScanRecord[],allowMissingId=false) {
 if(rows.length>250_000)throw ApiError.validation('The terminal returned too many records for one read.')
 return rows.map(row=>{
  const userId=String(row.deviceUserId).normalize('NFKC').trim(),at=Date.parse(row.recordTime)
  if((!userId&&!allowMissingId)||userId.length>128||!Number.isFinite(at)||[row.status,row.punch].some(value=>value!==undefined&&(!Number.isInteger(value)||value< -2147483648||value>2147483647)))throw ApiError.validation('The terminal returned an invalid raw record.')
  const status=row.status??null,punch=row.punch??null,scannedAt=new Date(at).toISOString()
  return {userId,scannedAt,status,punch,fingerprint:createHash('sha256').update(JSON.stringify([userId,scannedAt,status,punch])).digest('hex')}
 })
}

/** Shared append-only persistence for request-driven reads and authorized maintenance imports. */
export async function persistTerminalRead(db:Database,scanner:WorkforceScannerConfig,records:ScanRecord[],audit:AuditContext){
 const id=scanner.id,rows=normalizedTerminalRecords(records,scanner.id==='iapf')
 return db.transaction(audit,async client=>{
     await client.query('SELECT pg_advisory_xact_lock(9060042)')
     const result=await client.query(`INSERT INTO terminal_scans(terminal_id,device_user_id,scanned_at,verification,punch,fingerprint,device_ip,device_port)
      SELECT $1,r."userId",r."scannedAt"::timestamptz,r.status,r.punch,r.fingerprint,$3,$4
      FROM jsonb_to_recordset($2::jsonb) AS r("userId" text,"scannedAt" text,status integer,punch integer,fingerprint text)
      WHERE NOT EXISTS (SELECT 1 FROM terminal_scans old WHERE old.terminal_id=$1 AND old.fingerprint=r.fingerprint)
      ON CONFLICT(terminal_id,fingerprint) DO NOTHING`,[id,JSON.stringify(rows),scanner.privateIp,scanner.port])
     await client.query(`INSERT INTO terminal_scan_sync(terminal_id,last_sync_at,last_attempt_at,status,downloaded,added,message)
      VALUES($1,now(),now(),'READY',$2,$3,NULL) ON CONFLICT(terminal_id) DO UPDATE SET last_sync_at=now(),last_attempt_at=now(),status='READY',downloaded=$2,added=$3,message=NULL`,[id,rows.length,result.rowCount])
     return result.rowCount??0
    })
}
export function createTerminalScans(db:Database,config:WorkforceConfig,reader:typeof readScanner=readScanner){
 const pending=new Map<string,Promise<unknown>>()
 const configured=(id:string)=>{
  const scanner=config.scanners.find(row=>row.id===id)
  if(!scanner)throw ApiError.notFound('Terminal not found.')
  if(!config.enabled||scanner.enabled===false)throw ApiError.validation('Central scanner collection is not enabled.')
  return scanner
 }
 async function state(id:string){
  const scanner=config.scanners.find(row=>row.id===id)
  if(!scanner)throw ApiError.notFound('Terminal not found.')
  const inbound=(await inboundCollectors(db)).find(row=>row.id===id)
  if(inbound)return {terminalId:id,supported:true,busy:false,lastSyncAt:inbound.at,lastAttemptAt:inbound.at,status:inbound.fresh?'READY':'ERROR',downloaded:0,added:0,message:inbound.fresh?null:'Office collector is offline or catching up.',device:null,automatic:true,phase:inbound.fresh?'ready':'error',errorCode:inbound.fresh?null:'network'}
  const row=await db.one(`SELECT last_sync_at AS "lastSyncAt",last_attempt_at AS "lastAttemptAt",status,downloaded,added,message FROM terminal_scan_sync WHERE terminal_id=$1`,[id])
  return {terminalId:id,supported:true,busy:pending.has(id),lastSyncAt:null,lastAttemptAt:null,status:'IDLE',downloaded:0,added:0,message:scanner.enabled===false?paused:null,...row,
   device:null,automatic:config.enabled && scanner.enabled!==false,phase:pending.has(id)?'reading':row?.status==='READY'?'ready':row?.status==='ERROR'?'error':'idle',errorCode:row?.status==='ERROR'?'network':null}
 }
 async function collect(id:string,audit:AuditContext,routeVerified=false){
  if((await inboundCollectors(db)).some(row=>row.id===id))return state(id)
  const scanner=configured(id)
  if(pending.has(id))return pending.get(id)!
  const job=(async()=>{
   const previous=await db.one<{at:Date;status:string}>('SELECT last_attempt_at AS at,status FROM terminal_scan_sync WHERE terminal_id=$1',[id])
   if(previous&&Date.now()-previous.at.getTime()<60_000)return {...await state(id),busy:false,phase:previous.status==='READY'?'ready':'error'}
   try{
    if(!routeVerified) await config.connectionReady?.(scanner)
    const rows=await reader(scanner,false)
    const added=await persistTerminalRead(db,scanner,rows,audit)
    return {...await state(id),added,busy:false,phase:'ready'}
   }catch{
    await db.transaction(audit,client=>client.query(`INSERT INTO terminal_scan_sync(terminal_id,status,message)
     VALUES($1,'ERROR','The configured scanner could not be read. Check its reader, credentials and office connection.')
     ON CONFLICT(terminal_id) DO UPDATE SET last_attempt_at=now(),status='ERROR',message=excluded.message`,[id]))
    return {...await state(id),busy:false,phase:'error'}
   }
  })().finally(()=>pending.delete(id))
  pending.set(id,job);return job
 }
 async function records(id:string,input:unknown,exportAll=false){
  const scanner=config.scanners.find(row=>row.id===id)
  if(!scanner)throw ApiError.notFound('Terminal not found.')
  const query=parse(querySchema,input)
  const people=employeesByScanId(employeesForScanner(await readEmployees(db),scanner,config))
  const candidates=await db.query<StoredScan>(`SELECT ${columns} FROM terminal_scans WHERE terminal_id=$1
   AND($2::date IS NULL OR scanned_at>=($2::date::timestamp AT TIME ZONE 'Asia/Bangkok'))
   AND($3::date IS NULL OR scanned_at<(($3::date+1)::timestamp AT TIME ZONE 'Asia/Bangkok')) ORDER BY scanned_at DESC,id DESC LIMIT 250001`,[id,query.from??null,query.to??null])
  if(candidates.length>250_000)throw ApiError.validation('Choose a smaller date range for the terminal history.')
  const search=query.search.toLocaleLowerCase(),all=candidates.map(row=>({...row,employeeName:matchEmployee(row.userId,people)?.fullName??null})).filter(row=>!search||[row.userId,row.employeeName??''].some(value=>value.toLocaleLowerCase().includes(search)))
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
  const start=today+'T00:00:00+07:00',end=new Date(Date.parse(start)+86400000).toISOString()
  // The overview describes the whole terminal, independently of table filters.
  // Aggregate in PostgreSQL so an overview never loads the full raw history.
  const [summary,hours]=await Promise.all([
   db.one<{total:number;today:number;peopleToday:number;latestScanAt:string|null}>(`SELECT
    (SELECT count(*)::int FROM terminal_scans WHERE terminal_id=$1) AS total,
    (SELECT to_char(max(scanned_at) AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD"T"HH24:MI:SS')||'+07:00' FROM terminal_scans WHERE terminal_id=$1) AS "latestScanAt",
    count(*)::int AS today,count(DISTINCT device_user_id)::int AS "peopleToday"
    FROM terminal_scans WHERE terminal_id=$1 AND scanned_at>=$2::timestamptz AND scanned_at<$3::timestamptz`,[id,start,end]),
   db.query<{hour:number;count:number}>(`SELECT extract(hour FROM scanned_at AT TIME ZONE 'Asia/Bangkok')::int AS hour,count(*)::int AS count
    FROM terminal_scans WHERE terminal_id=$1 AND scanned_at>=$2::timestamptz AND scanned_at<$3::timestamptz GROUP BY hour`,[id,start,end])
  ])
  const hourly=Array.from({length:24},()=>0)
  for(const row of hours)hourly[row.hour]=row.count
  return {records:exportAll?all:all.slice(query.offset,query.offset+query.limit),total:all.length,summary:{total:summary?.total??0,today:summary?.today??0,peopleToday:summary?.peopleToday??0,latestScanAt:summary?.latestScanAt??null,hourly}}
 }
 const sync = async (context:RequestContext,id:string) => {
  if((await inboundCollectors(db)).some(row=>row.id===id))return state(id)
  await config.connectionReady?.(configured(id))
  return collect(id,{...context.audit,userId:context.caller.user.id},true)
 }
 return {state,sync,collect,records,settings:async()=>{
  const inbound=await inboundCollectors(db)
  return {enabled:config.enabled||inbound.length>0,source:'central-scanner',terminals:config.scanners.map(scanner=>{
   const office=inbound.some(row=>row.id===scanner.id)
   return {id:scanner.id,label:scanner.name,ip:scanner.privateIp,port:scanner.port,timeoutMs:10000,intervalSeconds:60,driver:scanner.id==='iapf'?'hip':'zk',supported:true,enabled:office||config.enabled&&scanner.enabled!==false,message:office?'Received from office collector over HTTPS.':scanner.enabled===false?paused:null}
  })}
 }}
}
export function terminalScanRoutes(db:Database,config:WorkforceConfig,reader?:typeof readScanner,service=createTerminalScans(db,config,reader)):Router{
 const routes=Router()
 routes.use('/scanner-attendance',async(request,response,next)=>{
  const {caller}=requestContext(db,request)
  if(caller.programAccess)requireProgram(caller,'time-attendance')
  else if(!caller.roleCodes.includes('SYS_ADMIN')&&!(caller.organizationAccess?caller.organizationAccess.grants.readTerminalScans:caller.department?.portalDepartment==='hr'))throw ApiError.forbidden('Time Attendance access is not permitted.')
  if((await db.one<{enabled:boolean}>(`SELECT enabled FROM app_controls WHERE module_id='time-attendance'`))?.enabled===false)throw ApiError.forbidden('Time Attendance is disabled by IT.')
  response.setHeader('Cache-Control','no-store');next()
 })
 routes.get('/scanner-attendance/settings',async(_request,response)=>sendData(response,await service.settings()))
 routes.get('/scanner-attendance/terminals/:id/state',async(request,response)=>sendData(response,await service.state(request.params.id!)))
 routes.post('/scanner-attendance/terminals/:id/sync',async(request,response)=>{parse(z.object({}).strict(),request.body);sendData(response,await service.sync(requestContext(db,request),request.params.id!))})
 routes.get('/scanner-attendance/terminals/:id/scans',async(request,response)=>sendData(response,await service.records(request.params.id!,request.query)))
 routes.get('/scanner-attendance/terminals/:id/export',async(request,response)=>{
  const page=await service.records(request.params.id!,request.query,true)
  if(page.total>100_000)throw ApiError.validation('Export at most 100,000 records at a time; choose a smaller date range.')
  const cell=(value:unknown)=>{let text=String(value??'');if(/^[\s]*[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}
  const rows=[['Scan time (device local)','Employee name','Device user ID','Device UID','Verification code','Punch code','Device IP','Device port'],...page.records.map(row=>[row.scannedAt,row.employeeName,row.userId,row.uid,row.status,row.punch,row.deviceIp,row.devicePort])]
  const csv='\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n'
  if(Buffer.byteLength(csv)>8*1024*1024)throw ApiError.validation('Choose a smaller date range for an export under 8 MB.')
  sendData(response,{csv,records:page.total})
 })
 return routes
}

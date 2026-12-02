import type { MachineContext } from '../network-monitor/data-service.routes.ts'
import { createHash } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import type { Database } from '../../db/pool.ts'
import type { WorkforceConfig } from '../../config.ts'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import { requireProgram } from '../app-control/program-access.ts'
import type { ScannerIdentityResolver } from '../workspace/scanner-identities.ts'
import { normalizedTerminalRecords } from './terminal-scans.ts'

const instant=z.string().datetime({offset:true})
const identity={collectorId:z.string().uuid()}
const batch=z.object({...identity,batchId:z.string().uuid(),records:z.array(z.object({
 deviceUserId:z.string().trim().min(1).max(128),recordTime:instant,
 status:z.number().int().min(0).max(255).nullable(),punch:z.number().int().min(0).max(255).nullable()
}).strict()).min(1).max(500)}).strict()
const heartbeat=z.object({...identity,observedAt:instant,caughtUpAt:instant.nullable(),pending:z.number().int().min(0).max(10000000),ready:z.boolean()}).strict()

export function collectorRoutes(db:Database,config:WorkforceConfig,resolve:ScannerIdentityResolver,machine?:MachineContext):Router {
 const routes=Router(),base='/scanner-attendance/collector'
 routes.use(base,async(req,_res,next)=>{
  if(machine){machine(req);next();return}
  const {caller}=requestContext(db,req)
  if(caller.department?.portalDepartment!=='it')throw ApiError.forbidden('Only IT may operate an office attendance collector.')
  requireProgram(caller,'time-attendance',true)
  if(!config.scanners.some(s=>s.id==='tcf'&&s.privateIp==='192.168.1.163'&&s.port===4370))throw ApiError.validation('The TCF terminal is not configured.')
  next()
 })
 routes.get(base,(_req,res)=>sendData(res,{protocol:1,terminalId:'tcf',deviceIp:'192.168.1.163',port:4370,maxBatch:500}))
 routes.post(base+'/batches',async(req,res)=>{
  const input=parse(batch,req.body),context=machine?machine(req):requestContext(db,req)
  const rows=normalizedTerminalRecords(input.records.map(r=>({...r,status:r.status??undefined,punch:r.punch??undefined})))
  if(rows.some(r=>Date.parse(r.scannedAt)>Date.now()+300000||Date.parse(r.scannedAt)<Date.parse('2000-01-01T00:00:00Z')))throw ApiError.validation('A scan timestamp is outside the supported range. Check the terminal clock.')
  const hash=createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  const receipt=await db.transaction({...context.audit,userId:context.caller.user.id},async client=>{
   await client.query('SELECT pg_advisory_xact_lock(9060042)')
   const previous=(await client.query<{payload_hash:string;received:number;added:number}>(`SELECT payload_hash,received,added FROM attendance_ingest_receipts WHERE collector_id=$1 AND batch_id=$2`,[input.collectorId,input.batchId])).rows[0]
   if(previous){if(previous.payload_hash!==hash)throw ApiError.validation('This batch ID was already used for different records.');return {received:previous.received,added:previous.added}}
   const added=await client.query(`INSERT INTO terminal_scans(terminal_id,device_user_id,scanned_at,verification,punch,fingerprint,device_ip,device_port)
    SELECT 'tcf',r."userId",r."scannedAt"::timestamptz,r.status,r.punch,r.fingerprint,'192.168.1.163',4370
    FROM jsonb_to_recordset($1::jsonb) AS r("userId" text,"scannedAt" text,status integer,punch integer,fingerprint text)
    ON CONFLICT(terminal_id,fingerprint) DO NOTHING`,[JSON.stringify(rows)])
   await client.query(`INSERT INTO attendance_ingest_receipts(collector_id,batch_id,terminal_id,payload_hash,received,added) VALUES($1,$2,'tcf',$3,$4,$5)`,[input.collectorId,input.batchId,hash,rows.length,added.rowCount])
   return {received:rows.length,added:added.rowCount??0}
  })
  // Metadata failure cannot roll back or suppress a committed raw receipt.
  if(!machine) await resolve(requestContext(db,req),req.bearerToken??'',{terminalId:'tcf',deviceUserIds:rows.map(r=>r.userId)}).catch(()=>undefined)
  res.setHeader('Cache-Control','no-store')
  sendData(res,{protocol:1,terminalId:'tcf',collectorId:input.collectorId,batchId:input.batchId,...receipt})
 })
 routes.post(base+'/heartbeat',async(req,res)=>{
  const input=parse(heartbeat,req.body),context=machine?machine(req):requestContext(db,req)
  if(Math.abs(Date.parse(input.observedAt)-Date.now())>120000||input.caughtUpAt&&Date.parse(input.caughtUpAt)>Date.now()+30000)throw ApiError.validation('Collector clock differs from the server. Check Windows time.')
  await db.transaction({...context.audit,userId:context.caller.user.id},client=>client.query(`INSERT INTO attendance_collectors(terminal_id,collector_id,actor_id,observed_at,caught_up_at,pending,ready)
   VALUES('tcf',$1,$2,$3,$4,$5,$6) ON CONFLICT(terminal_id) DO UPDATE SET collector_id=excluded.collector_id,actor_id=excluded.actor_id,
   received_at=now(),observed_at=excluded.observed_at,caught_up_at=excluded.caught_up_at,pending=excluded.pending,ready=excluded.ready
   WHERE attendance_collectors.observed_at<=excluded.observed_at`,[input.collectorId,context.caller.user.id,input.observedAt,input.caughtUpAt,input.pending,input.ready]))
  // Retry pending metadata even when the terminal has no new scans.
  const pending=await db.query<{id:string}>(`SELECT device_user_id AS id FROM workspace_scanner_lookups WHERE terminal_id='tcf' AND state<>'RESOLVED' AND retry_after<=now() ORDER BY retry_after LIMIT 500`)
  if(pending.length)if(!machine) await resolve(requestContext(db,req),req.bearerToken??'',{terminalId:'tcf',deviceUserIds:pending.map(r=>r.id)}).catch(()=>undefined)
  sendData(res,{protocol:1,terminalId:'tcf',collectorId:input.collectorId})
 })
 return routes
}

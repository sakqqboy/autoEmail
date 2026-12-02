import type { MachineContext } from './data-service.routes.ts'
import { createHash } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import { ApiError } from '../../common/errors.ts'
import type { Database } from '../../db/pool.ts'
import { requireProgram } from '../app-control/program-access.ts'
import { privateIPv4 } from './telemetry.ts'
import { officeInternetUpload } from './office-internet.ts'
import { recordOfficeRadioHistory } from './office-radio-history.ts'
import { officeServerReading, saveOfficeServerReading } from './office-server-telemetry.ts'

const text=z.string().max(200), nullable=text.nullable(), count=z.number().int().nonnegative().max(1000000)
const time=z.iso.datetime({offset:true}).refine(v=>Date.parse(v)>=946684800000&&Date.parse(v)<=Date.now()+30000,'Invalid observation time.')
const ip=z.string().refine(privateIPv4), percent=z.number().min(0).max(100).nullable()
const printer=z.object({ip,checkedAt:time,model:nullable,status:nullable,alerts:z.array(text).max(100),error:nullable,
 toner:z.array(z.object({colour:text,percent,state:text}).strict()).max(20),trays:z.array(z.object({name:text,size:text,percent,state:text}).strict()).max(30)}).strict()
const hpeDevice=z.object({siteId:z.uuid(),siteName:text,id:text,name:text,kind:z.enum(['ACCESS_POINT','SWITCH','ROUTER']),ip:ip.nullable(),
 model:text,mac:text,serial:text,firmware:text,status:text,health:text,alerts:z.array(text).max(100),uptimeSeconds:z.number().nonnegative().nullable(),clients:count,canRestart:z.boolean(),
 configuration:z.array(z.object({label:text,value:z.string().max(2000)}).strict()).max(100),
 wirelessUplink:z.object({quality:z.enum(['good','fair','poor']).nullable(),snrDb:z.number().nullable()}).strict().optional(),
 radios:z.array(z.object({band:text,channel:z.number().nullable(),clients:count,utilization:percent}).strict()).max(20),
 ports:z.array(z.object({name:text,linkUp:z.boolean(),speed:text,downMbps:z.number().nonnegative().nullable(),upMbps:z.number().nonnegative().nullable()}).strict()).max(100)}).strict()
const hpe=z.object({connected:z.boolean(),email:z.email().nullable(),lastSyncAt:time.nullable(),syncing:z.literal(false),error:nullable,
 devices:z.array(hpeDevice).max(100),uplinks:z.array(z.object({ip,name:text,mac:text}).strict()).max(100)}).strict()
const observation=z.object({id:z.number().int().positive(),rowVersion:z.number().int().positive(),ip,checkedAt:time,
 state:z.enum(['UP','DOWN','WARNING','UNKNOWN']),latencyMs:z.number().int().min(0).max(10000).nullable(),error:nullable,printer:printer.optional()}).strict()
const discovery=z.object({requestId:z.uuid(),scannedAt:time,ips:z.array(ip).max(254),error:nullable}).strict()
const snapshot=z.object({id:z.uuid(),observedAt:time,devices:z.array(observation).max(500),hpe:hpe.optional(),discovery:discovery.optional(),
 internet:officeInternetUpload.optional(),servers:z.array(officeServerReading).min(1).max(3).optional()}).strict()
const batch=z.object({protocol:z.literal(1),collectorId:z.uuid(),batchId:z.uuid(),snapshots:z.array(snapshot).min(1).max(10)}).strict()
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')

/** Authenticated uploads never execute a device operation on this server. */
export function officeCollectorRoutes(db:Database,_legacyDevServerReadings=false,machine?:MachineContext):Router{
 const routes=Router(),base='/network-monitor/office-collector'
 routes.use(base,(req,_res,next)=>{if(machine){machine(req);next();return}const caller=callerOf(req);if(caller.department?.portalDepartment!=='it')throw ApiError.forbidden('An IT collector account is required.');requireProgram(caller,'network-monitor',true);next()})
 routes.get(base,async(_req,res)=>sendData(res,{protocol:1,maxBatch:10,readSeconds:60,uploadSeconds:30,internetMeasurement:'office-lan',
  devices:await db.query(`SELECT d.id::int,d.name,d.kind,host(d.ip) AS ip,d.method,d.port,d.enabled,d.row_version AS "rowVersion",d.interval_seconds AS "intervalSeconds",b.site_id AS "hpeSiteId",b.remote_id AS "hpeRemoteId" FROM network_devices d LEFT JOIN network_hpe_bindings b ON b.device_id=d.id ORDER BY d.id`),
  discovery:await db.one(`SELECT id FROM network_office_requests WHERE completed_at IS NULL AND requested_at>now()-interval '10 minutes' ORDER BY requested_at LIMIT 1`)}))
 routes.post(base+'/heartbeat',async(req,res)=>{
  const input=parse(z.object({collectorId:z.uuid(),observedAt:time,pending:count,error:nullable}).strict(),req.body)
  if(Math.abs(Date.now()-Date.parse(input.observedAt))>120000)throw ApiError.validation('Heartbeat clock differs from the server.')
  const {caller,audit}=(machine?machine(req):requestContext(db,req))
  await db.transaction({...audit,userId:caller.user.id},c=>c.query(`INSERT INTO network_office_collectors(id,actor_id,observed_at,pending,error) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(id) DO UPDATE SET actor_id=excluded.actor_id,received_at=now(),observed_at=excluded.observed_at,pending=excluded.pending,error=excluded.error WHERE excluded.observed_at>=network_office_collectors.observed_at`,[input.collectorId,caller.user.id,input.observedAt,input.pending,input.error]))
  sendData(res,{accepted:true})
 })
 routes.post(base+'/batches',async(req,res)=>{
  const input=parse(batch,req.body),digest=hash(input),{caller,audit}=(machine?machine(req):requestContext(db,req))
  const receipt=await db.transaction({...audit,userId:caller.user.id},async c=>{
   // Serialize snapshot/import updates, including concurrent and lost-ACK replays.
   await c.query('SELECT pg_advisory_xact_lock(9060054)')
   const old=(await c.query(`SELECT payload_hash,received FROM network_office_batches WHERE collector_id=$1 AND batch_id=$2`,[input.collectorId,input.batchId])).rows[0]
   if(old){if(old.payload_hash!==digest)throw ApiError.conflict('Batch identity has a different payload.');return old.received as number}
   for(const s of input.snapshots){
    const sh=hash(s),prior=(await c.query(`SELECT payload_hash FROM network_office_snapshots WHERE collector_id=$1 AND id=$2`,[input.collectorId,s.id])).rows[0]
    if(prior){if(prior.payload_hash!==sh)throw ApiError.conflict('Snapshot identity has a different payload.');continue}
    if(new Set(s.devices.map(d=>d.id)).size!==s.devices.length)throw ApiError.validation('Duplicate device in a snapshot.')
    if(s.hpe?.lastSyncAt&&Date.parse(s.hpe.lastSyncAt)>Date.parse(s.observedAt)+30000)throw ApiError.validation('HPE time exceeds snapshot time.')
    if(s.servers){
     if(new Set(s.servers.map(reading=>reading.id)).size!==s.servers.length||
        s.servers.some(reading=>Date.parse(reading.checkedAt)<Date.parse(s.observedAt)-90_000||
         Date.parse(reading.checkedAt)>Math.min(Date.parse(s.observedAt)+5_000,Date.now()+5_000)))
      throw ApiError.validation('Duplicate server or invalid observation time.')
     for(const reading of s.servers)await saveOfficeServerReading(c,reading)
    }
    await c.query(`INSERT INTO network_office_snapshots(collector_id,id,observed_at,payload_hash,payload) VALUES($1,$2,$3,$4,$5)`,[input.collectorId,s.id,s.observedAt,sh,JSON.stringify({deviceCount:s.devices.length,internetSamples:s.internet?.samples.length??0,hpe:!!s.hpe,discovery:!!s.discovery})])
    if(s.internet){
     const internet=s.internet
     if(internet.samples.some(row=>Date.parse(row.at)>Math.min(Date.parse(s.observedAt)+5000,Date.now()+5000)))
      throw ApiError.validation('Invalid Internet measurement source or time.')
     await c.query(`INSERT INTO network_office_internet_readings(source_ip,measured_at,collector_id,hostname,reachable,latency_ms,download_mbps)
      SELECT $1::inet, x.at, $2, $3, x.reachable, x."latencyMs", x."downloadMbps"
      FROM jsonb_to_recordset($4::jsonb) x(at timestamptz,reachable boolean,"latencyMs" integer,"downloadMbps" double precision)
      ON CONFLICT (collector_id,source_ip,measured_at) DO NOTHING`,[internet.ip,input.collectorId,internet.hostname,JSON.stringify(internet.samples)])
    }
    for(const d of s.devices){
     if(Date.parse(d.checkedAt)>Date.parse(s.observedAt)+30000)throw ApiError.validation('Device time exceeds snapshot time.')
     if(d.printer&&(d.printer.ip!==d.ip||Date.parse(d.printer.checkedAt)>Date.parse(s.observedAt)+30000))throw ApiError.validation('Printer identity or time differs from its observation.')
     const changed=await c.query(`UPDATE network_devices SET state=$4,last_checked_at=$5,latency_ms=$6,last_error=$7,last_agent='Office collector',lease_token=NULL,lease_until=NULL
      WHERE id=$1 AND row_version=$2 AND ip=$3::inet AND enabled AND (kind NOT IN ('ACCESS_POINT','SWITCH','ROUTER') OR NOT EXISTS(SELECT 1 FROM network_hpe_bindings WHERE device_id=network_devices.id)) AND (last_checked_at IS NULL OR last_checked_at<$5::timestamptz) RETURNING id,kind`,[d.id,d.rowVersion,d.ip,d.state,d.checkedAt,d.latencyMs,d.error])
     if(!changed.rowCount)continue // Edited/deleted inventory: retain history, never apply an obsolete observation.
     if(d.printer&&changed.rows[0].kind==='PRINTER')await c.query(`INSERT INTO network_printer_readings(device_id,checked_at,reading) VALUES($1,$2,$3) ON CONFLICT(device_id) DO UPDATE SET checked_at=excluded.checked_at,reading=excluded.reading WHERE excluded.checked_at>network_printer_readings.checked_at`,[d.id,d.printer.checkedAt,JSON.stringify(d.printer)])
     if(d.state==='DOWN'&&Date.now()-Date.parse(d.checkedAt)<180000)await c.query(`INSERT INTO network_incidents(device_id,opened_at) VALUES($1,$2) ON CONFLICT(device_id) WHERE closed_at IS NULL DO NOTHING`,[d.id,d.checkedAt])
     if(d.state==='UP')await c.query(`UPDATE network_incidents SET closed_at=$2,close_reason='Collector reported recovery' WHERE device_id=$1 AND closed_at IS NULL AND opened_at<=$2::timestamptz`,[d.id,d.checkedAt])
    }
    if(s.hpe){
     await recordOfficeRadioHistory(c,input.collectorId,s.hpe)
     const updated=await c.query(`INSERT INTO network_office_sources(source,observed_at,collector_id,payload) VALUES('hpe',$1,$2,$3) ON CONFLICT(source) DO UPDATE SET observed_at=excluded.observed_at,collector_id=excluded.collector_id,payload=excluded.payload WHERE excluded.observed_at>network_office_sources.observed_at RETURNING source`,[s.observedAt,input.collectorId,JSON.stringify(s.hpe)])
     if(updated.rowCount&&s.hpe.connected&&!s.hpe.error&&s.hpe.lastSyncAt&&Date.now()-Date.parse(s.hpe.lastSyncAt)<180000)for(const d of s.hpe.devices){
      if(!d.ip)continue
      if((await c.query('SELECT 1 FROM network_hpe_bindings WHERE site_id=$1 AND remote_id=$2',[d.siteId,d.id])).rowCount)continue
      let row=(await c.query(`SELECT id,kind FROM network_devices WHERE ip=$1::inet ORDER BY (kind=$2) DESC,id LIMIT 1`,[d.ip,d.kind])).rows[0]
      if(row&&row.kind!==d.kind)continue
      row??=(await c.query(`INSERT INTO network_devices(name,kind,ip,method,created_by,updated_by) VALUES($1,$2,$3,'PING',$4,$4) RETURNING id`,[d.name.slice(0,120)||d.id,d.kind,d.ip,caller.user.id])).rows[0]
      await c.query(`INSERT INTO network_hpe_bindings(device_id,site_id,remote_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[row.id,d.siteId,d.id])
     }
    }
    if(s.discovery){
     const updated=await c.query(`UPDATE network_office_requests SET completed_at=now() WHERE id=$1 AND completed_at IS NULL RETURNING id`,[s.discovery.requestId])
     if(updated.rowCount)await c.query(`INSERT INTO network_office_sources(source,observed_at,collector_id,payload) VALUES('discovery',$1,$2,$3) ON CONFLICT(source) DO UPDATE SET observed_at=excluded.observed_at,collector_id=excluded.collector_id,payload=excluded.payload WHERE excluded.observed_at>network_office_sources.observed_at`,[s.discovery.scannedAt,input.collectorId,JSON.stringify(s.discovery)])
    }
   }
   await c.query(`INSERT INTO network_office_batches(collector_id,batch_id,payload_hash,received) VALUES($1,$2,$3,$4)`,[input.collectorId,input.batchId,digest,input.snapshots.length])
   return input.snapshots.length
  })
  sendData(res,{protocol:1,collectorId:input.collectorId,batchId:input.batchId,received:receipt})
 })
 return routes
}

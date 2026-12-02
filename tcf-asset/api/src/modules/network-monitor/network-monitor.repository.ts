import { randomUUID } from 'node:crypto'
import { ApiError } from '../../common/errors.ts'
import type { AuditContext, Database } from '../../db/pool.ts'
import type { HpeDevice, ProbeJob, ProbeResult } from './network-monitor.types.ts'
import { monitoredTargetSql } from './network-monitor.types.ts'

export async function importHpeInventory(db:Database,devices:HpeDevice[],actor:AuditContext&{userId:number}):Promise<void>{
 await db.transaction(actor,async client=>{
  for(const item of [...devices].filter(d=>d.ip).sort((a,b)=>`${a.siteId}/${a.id}`.localeCompare(`${b.siteId}/${b.id}`))){
   await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`network-hpe:${item.siteId}:${item.id}`])
   if((await client.query('SELECT device_id FROM network_hpe_bindings WHERE site_id=$1 AND remote_id=$2',[item.siteId,item.id])).rows.length)continue
   const found=(await client.query<{id:string}>(`SELECT id FROM network_devices WHERE ip=$1 AND kind IN ($2,'OTHER') ORDER BY(kind=$2) DESC,id LIMIT 1 FOR UPDATE`,[item.ip,item.kind])).rows[0]
   let id=found?.id
   if(id){
    if((await client.query('SELECT 1 FROM network_hpe_bindings WHERE device_id=$1',[id])).rows.length)throw ApiError.conflict('An IP address is already bound to another HPE device. Review the register.')
   }else{
    id=(await client.query<{id:string}>(`INSERT INTO network_devices(name,kind,ip,method,port,configuration,created_by,updated_by)
     VALUES($1,$2,$3,'PING',NULL,$4,$5,$5) RETURNING id`,[item.name.slice(0,120),item.kind,item.ip,
      `HPE Instant On · ${item.siteName}\n${item.model} · ${item.serial}\n${item.configuration.map(c=>`${c.label}: ${c.value}`).join('\n')}`.slice(0,6000),actor.userId])).rows[0]!.id
   }
   await client.query('INSERT INTO network_hpe_bindings(device_id,site_id,remote_id) VALUES($1,$2,$3)',[id,item.siteId,item.id])
  }
 })
}

export async function claimOfficeJobs(db:Database,agentId:string,scope:'office'|'iapf'|'all'='all'):Promise<ProbeJob[]>{
 return db.transaction({userId:null,traceId:'network-monitor:server-vpn'},async client=>{
  const rows=await client.query<{id:string}>(`SELECT id FROM network_devices d WHERE enabled AND ${monitoredTargetSql('d')}
   AND ($1='all' OR ($1='iapf')=(d.ip='192.168.10.10'::inet)) AND next_check_at<=now() AND(lease_until IS NULL OR lease_until<now())
   ORDER BY next_check_at,id FOR UPDATE SKIP LOCKED LIMIT 32`,[scope])
  const jobs:ProbeJob[]=[]
  for(const row of rows.rows){
   const job=(await client.query<ProbeJob>(`UPDATE network_devices SET lease_token=$2,lease_owner=NULL,lease_agent=$3,lease_until=now()+interval '60 seconds'
    WHERE id=$1 RETURNING id::int AS id,host(ip) AS ip,method,port,lease_token AS "leaseToken",row_version AS "rowVersion"`,[row.id,randomUUID(),agentId])).rows[0]!
   jobs.push(job)
  }
  return jobs
 })
}
/** A manual check shares the worker's lease and optimistic configuration guard. */
export async function claimDeviceJob(db:Database,agentId:string,id:number,actor:AuditContext):Promise<ProbeJob|null>{
 return db.transaction(actor,async client=>{
  const row=(await client.query<{enabled:boolean;supported:boolean;leased:boolean}>(`SELECT enabled,${monitoredTargetSql('d')} AS supported,
   lease_until>now() AS leased FROM network_devices d WHERE id=$1 FOR UPDATE`,[id])).rows[0]
  if(!row?.enabled)throw ApiError.validation('The device is missing or paused.')
  if(!row.supported)throw ApiError.validation('This address is outside the monitored office network. IAPF requires Finger scanner, TCP, 192.168.10.10:5005.')
  if(row.leased)return null
  return(await client.query<ProbeJob>(`UPDATE network_devices SET lease_token=$2,lease_owner=NULL,lease_agent=$3,lease_until=now()+interval '60 seconds'
   WHERE id=$1 RETURNING id::int AS id,host(ip) AS ip,method,port,lease_token AS "leaseToken",row_version AS "rowVersion"`,[id,randomUUID(),agentId])).rows[0]!
 })
}
export async function recordOfficeResult(db:Database,agentId:string,job:ProbeJob,result:ProbeResult):Promise<boolean>{
 return db.transaction({userId:null,traceId:'network-monitor:server-vpn',clientVersion:'central-monitor'},async client=>{
  const previous=(await client.query<{state:string;failures:number}>(`SELECT state,failures FROM network_devices WHERE id=$1 AND enabled
   AND row_version=$2 AND lease_token=$3 AND lease_agent=$4 AND lease_owner IS NULL AND lease_until>now() FOR UPDATE`,[job.id,job.rowVersion,job.leaseToken,agentId])).rows[0]
  if(!previous)return false
  if(result.error==='PROBE_ERROR'){
   await client.query(`UPDATE network_devices SET last_error='PROBE_ERROR',next_check_at=now()+make_interval(secs=>interval_seconds),lease_token=NULL,lease_until=NULL WHERE id=$1`,[job.id])
   return false
  }
  const failures=result.reachable?0:previous.failures+1
  const state=result.reachable?'UP':failures>=2||previous.state==='DOWN'?'DOWN':'WARNING'
  await client.query(`UPDATE network_devices SET state=$2,failures=$3,last_checked_at=now(),latency_ms=$4,last_error=$5,
   last_agent=CASE WHEN ip='192.168.10.10'::inet THEN 'Central API / IAPF' ELSE 'Central API / office VPN' END,
   next_check_at=now()+make_interval(secs=>interval_seconds),lease_token=NULL,lease_until=NULL WHERE id=$1`,
   [job.id,state,failures,result.latencyMs,result.error])
  if(state==='DOWN')await client.query(`INSERT INTO network_incidents(device_id) VALUES($1) ON CONFLICT(device_id) WHERE closed_at IS NULL DO NOTHING`,[job.id])
  if(state==='UP')await client.query(`UPDATE network_incidents SET closed_at=now(),close_reason='Connection restored' WHERE device_id=$1 AND closed_at IS NULL`,[job.id])
  return true
 })
}
export async function releaseOfficeJobs(db:Database,agentId:string):Promise<void>{
 await db.transaction({userId:null,traceId:'network-monitor:server-vpn'},client=>client.query(`UPDATE network_devices SET lease_token=NULL,lease_until=NULL,lease_agent=NULL
  WHERE lease_owner IS NULL AND lease_agent=$1`,[agentId]))
}

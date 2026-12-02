import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { Router, json, type Request } from 'express'
import { z } from 'zod'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { AuditContext, Database } from '../../db/pool.ts'
import type { NetworkLiveState } from './network-monitor.types.ts'

const hash=(value:string):string=>createHash('sha256').update(value).digest('hex')
const secret=():string=>randomBytes(32).toString('base64url')
const tokenSchema=z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const collectorEnrollmentInput=z.object({enrollmentToken:tokenSchema,deviceIp:z.string().refine(ip=>isIP(ip)===4),hostname:z.string().trim().min(1).max(120).regex(/^[\w .-]+$/)}).strict()
export const collectorSampleInput=z.object({sequence:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),deviceIp:z.string().refine(ip=>isIP(ip)===4),
 sample:z.object({reachable:z.boolean(),latencyMs:z.number().int().min(0).max(10000).nullable(),downloadMbps:z.number().finite().min(0).max(100000).nullable()}).strict()
}).strict().refine(v=>v.sample.reachable?v.sample.latencyMs!==null:v.sample.latencyMs===null&&v.sample.downloadMbps===null,
 'A failed reading has no latency or download estimate.')
export type CollectorSampleInput=z.infer<typeof collectorSampleInput>

export class NetworkCollectors {
 private readonly db:Database
 private readonly expectedIp:string
 constructor(db:Database,expectedIp:string){this.db=db;this.expectedIp=expectedIp}
 async issue(actor:AuditContext&{userId:number}):Promise<{enrollmentToken:string;expiresAt:string;expectedIp:string}>{
  const expectedIp=this.expectedIp
  const token=secret(),id=randomUUID()
  const result=await this.db.transaction(actor,async client=>{
   const row=(await client.query<{expiresAt:Date}>(`INSERT INTO network_collector_enrollments(id,token_hash,created_by,expected_ip,expires_at)
    VALUES($1,$2,$3,$4,now()+interval '10 minutes') RETURNING expires_at AS "expiresAt"`,[id,hash(token),actor.userId,expectedIp])).rows[0]!
   await client.query(`SELECT record_audit('network-collector',$1,'ENROLLMENT_ISSUED',$2::jsonb)`,[id,JSON.stringify({expectedIp})])
   return row
  })
  return {enrollmentToken:token,expiresAt:result.expiresAt.toISOString(),expectedIp}
 }
 async enroll(input:z.infer<typeof collectorEnrollmentInput>,sourceIp:string|null){
  const expectedIp=this.expectedIp
  if(input.deviceIp!==expectedIp)throw ApiError.validation('This enrollment belongs to the configured office Internet collector.')
  const token=secret(),id=randomUUID()
  await this.db.transaction({userId:null,ip:sourceIp??undefined,clientVersion:'office-internet-collector/1'},async client=>{
   // One enrolled office collector at a time, including concurrent redemptions.
   await client.query('SELECT pg_advisory_xact_lock(9060039)')
   const row=(await client.query<{created_by:number}>(`UPDATE network_collector_enrollments SET used_at=now()
    WHERE token_hash=$1 AND expected_ip=$2::inet AND used_at IS NULL AND expires_at>now() RETURNING created_by`,[hash(input.enrollmentToken),expectedIp])).rows[0]
   if(!row)throw ApiError.unauthorized('The enrollment is expired or was already used. Ask IT for a new enrollment.')
   await client.query('SELECT set_config(\'tcf.user_id\',$1,true)',[String(row.created_by)])
   await client.query(`UPDATE network_collectors SET revoked_at=now() WHERE revoked_at IS NULL`)
   await client.query(`INSERT INTO network_collectors(id,expected_ip,hostname,token_hash,enrolled_by,last_source_ip)
    VALUES($1,$2,$3,$4,$5,$6)`,[id,expectedIp,input.hostname,hash(token),row.created_by,sourceIp])
   await client.query(`SELECT record_audit('network-collector',$1,'ENROLLED',$2::jsonb)`,[id,JSON.stringify({expectedIp,hostname:input.hostname})])
  })
  return {collectorId:id,token,expectedIp,intervalSeconds:5,speedIntervalSeconds:60,nextSequence:1}
 }
 async receive(token:string,input:CollectorSampleInput,sourceIp:string|null){
  if(input.deviceIp!==this.expectedIp)throw ApiError.forbidden('This credential is scoped to the configured office Internet collector.')
  if(!tokenSchema.safeParse(token).success)throw ApiError.unauthorized('Invalid collector credential.')
  return this.db.transaction({userId:null,ip:sourceIp??undefined,clientVersion:'office-internet-collector/1'},async client=>{
   const row=(await client.query<{id:string;last_sequence:string;tooSoon:boolean}>(`SELECT id,last_sequence,
    last_seen_at>now()-interval '2 seconds' AS "tooSoon" FROM network_collectors
    WHERE token_hash=$1 AND expected_ip=$2::inet AND revoked_at IS NULL FOR UPDATE`,[hash(token),this.expectedIp])).rows[0]
   if(!row)throw ApiError.unauthorized('Collector enrollment is missing or revoked.')
   const nextSequence=Number(row.last_sequence)+1
   if(input.sequence<nextSequence)throw new ApiError('CONFLICT','This reading was already received or is out of order.',{details:[{field:'nextSequence',message:String(nextSequence)}]})
   if(row.tooSoon)throw new ApiError('RATE_LIMITED','Send one current reading every five seconds.')
   const sample=(await client.query<{at:Date}>(`INSERT INTO network_internet_samples(collector_id,sequence,reachable,latency_ms,download_mbps)
    VALUES($1,$2,$3,$4,$5) RETURNING at`,[row.id,input.sequence,input.sample.reachable,input.sample.latencyMs,input.sample.downloadMbps])).rows[0]!
   await client.query(`UPDATE network_collectors SET last_sequence=$2,last_seen_at=now(),last_source_ip=$3 WHERE id=$1`,[row.id,input.sequence,sourceIp])
   return {accepted:true,at:sample.at.toISOString(),sequence:input.sequence,nextSequence:input.sequence+1}
  })
 }
 async snapshot():Promise<Pick<NetworkLiveState,'samples'|'internetSource'>>{
  const expectedIp=this.expectedIp
  const row=await this.db.one<{id:string;hostname:string;lastSeenAt:Date|null;lastSampleAt:Date|null;online:boolean}>(`SELECT c.id,c.hostname,c.last_seen_at AS "lastSeenAt",
   (SELECT max(at) FROM network_internet_samples WHERE collector_id=c.id) AS "lastSampleAt",
   coalesce(c.last_seen_at>now()-interval '30 seconds',false) AS online FROM network_collectors c WHERE revoked_at IS NULL AND expected_ip=$1::inet`,[expectedIp])
  const rows=row?await this.db.query<{at:Date;reachable:boolean;latencyMs:number|null;downloadMbps:string|null}>(`SELECT at,reachable,latency_ms AS "latencyMs",download_mbps AS "downloadMbps"
   FROM network_internet_samples WHERE collector_id=$1 AND at>now()-interval '7 minutes' ORDER BY at LIMIT 1000`,[row.id]):[]
  return {samples:rows.map(r=>({...r,at:r.at.toISOString(),downloadMbps:r.downloadMbps===null?null:Number(r.downloadMbps)})),
   internetSource:{expectedIp,hostname:row?.hostname??null,status:!row?'not-enrolled':!row.lastSeenAt?'waiting':row.online?'online':'stale',
    lastSeenAt:row?.lastSeenAt?.toISOString()??null,lastSampleAt:row?.lastSampleAt?.toISOString()??null,
    error:!row?`Enroll the Internet collector on ${expectedIp}.`:row.online?null:`No current reading from ${expectedIp}. Check its service and office Internet connection.`}}
 }
}

function sourceIp(request:Request):string|null {
 // This is transport metadata, never proof of the collector's private address.
 const value=request.socket.remoteAddress?.replace(/^::ffff:/,'')??''
 return isIP(value)?value:null
}
export function networkCollectorRoutes(collectors:NetworkCollectors,production:boolean):Router {
 const routes=Router()
 const checkTransport=(request:Request):void=>{
  const peer=sourceIp(request),loopback=peer==='127.0.0.1'||peer==='::1'
  if(production&&!request.secure&&!(loopback&&request.get('x-forwarded-proto')==='https'))throw ApiError.forbidden('Collector enrollment and readings require HTTPS.')
 }
 routes.post('/network-monitor/collectors/enroll',json({limit:'8kb'}),async(request,response)=>{
  checkTransport(request)
  sendData(response,await collectors.enroll(parse(collectorEnrollmentInput,request.body),sourceIp(request)))
 })
 routes.post('/network-monitor/collectors/samples',json({limit:'8kb'}),async(request,response)=>{
  checkTransport(request)
  const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.get('authorization')??'')
  if(!match)throw ApiError.unauthorized('A collector credential is required.')
  sendData(response,await collectors.receive(match[1]!,parse(collectorSampleInput,request.body),sourceIp(request)))
 })
 return routes
}

import { createHash, createPublicKey, timingSafeEqual } from 'node:crypto'
import { Router, type Request } from 'express'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import { ApiError } from '../../common/errors.ts'
import type { Client, Database } from '../../db/pool.ts'
import { accessFor, requireProgram } from '../app-control/program-access.ts'

const base='/network-monitor-control'
const credential=z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const uuid=z.uuid()
const encoded=z.string().min(1).max(8192).regex(/^[A-Za-z0-9+/]+={0,2}$/)
const sealed=z.object({key:encoded,nonce:encoded,tag:encoded,data:encoded}).strict()
const hash=(key:string)=>createHash('sha256').update(key).digest('hex')
type Agent={id:string;actor_id:string;credential_hash:string;generation:string;ready:boolean;online:boolean}
const publicCommand=`id,collector_id AS "collectorId",kind,state,requested_at AS "requestedAt",expires_at AS "expiresAt",accepted_at AS "acceptedAt",completed_at AS "completedAt",expected_generation AS "expectedGeneration",completed_generation AS "completedGeneration"`
const supportsCredentials=(version:string):boolean=>{
  const [major=0,minor=0]=version.split('.').map(Number)
  return major>1 || (major===1 && minor>=8)
}
async function expire(c: Client, identity: { collectorId: string } | { commandId: string }) {
  const byCollector = 'collectorId' in identity
  await c.query(`UPDATE network_collector_commands
    SET state=CASE WHEN state='queued' THEN 'expired' ELSE 'failed' END,sealed_password=NULL
    WHERE ${byCollector ? 'collector_id' : 'id'}=$1 AND state IN ('queued','accepted') AND expires_at<=now()`,
  [byCollector ? identity.collectorId : identity.commandId])
}

/** Separate explicit control boundary. Stored viewer routes remain GET-only. */
export function collectorControlRoutes(db:Database,production=false):Router {
 const routes=Router()
 const requireIt=async(req:Request)=>{
  const caller=callerOf(req)
  if(caller.department?.portalDepartment!=='it'||!caller.user.isActive)throw ApiError.forbidden('IT Full Network Monitor access is required.')
  requireProgram({...caller,programAccess:await accessFor(db,'it')},'network-monitor',true)
  return caller
 }
 routes.use(base,async(req,res,next)=>{
  res.setHeader('Cache-Control','no-store')
  const peer=req.socket.remoteAddress?.replace(/^::ffff:/,'')
  if(production&&!req.secure&&!((peer==='127.0.0.1'||peer==='::1')&&req.get('X-Forwarded-Proto')==='https'))throw ApiError.forbidden('Data Service control requires HTTPS.')
  await requireIt(req);next()
 })
 const withAgent=async<T>(req:Request,id:string,work:(c:Client,agent:Agent)=>Promise<T>)=>{
  const key=parse(credential,req.get('X-Collector-Control-Key'))
  const {caller,audit}=requestContext(db,req)
  return db.transaction({...audit,userId:caller.user.id},async c=>{
   const agent=(await c.query<Agent>('SELECT * FROM network_collector_control WHERE id=$1 FOR UPDATE',[id])).rows[0]
   if(!agent||String(agent.actor_id)!==String(caller.user.id)||!timingSafeEqual(Buffer.from(hash(key)),Buffer.from(agent.credential_hash)))throw ApiError.forbidden('Collector identity could not be verified.')
   await expire(c, { collectorId: id })
   return work(c,agent)
  })
 }
 routes.post(base+'/enroll',async(req,res)=>{
  const input=parse(z.object({collectorId:uuid,hostname:z.string().trim().min(1).max(120).regex(/^[\w .-]+$/),version:z.string().regex(/^\d+\.\d+\.\d+$/),generation:uuid,restartPublicKey:z.string().min(100).max(1000)}).strict(),req.body)
  try{const publicKey=createPublicKey(input.restartPublicKey);if(publicKey.asymmetricKeyType!=='rsa'||publicKey.asymmetricKeyDetails?.modulusLength!==2048||input.restartPublicKey.includes('PRIVATE'))throw Error()}catch{throw ApiError.validation('A 2048-bit RSA public encryption key is required.')}
  const key=parse(credential,req.get('X-Collector-Control-Key')), {caller,audit}=requestContext(db,req)
  await db.transaction({...audit,userId:caller.user.id},async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,9060059))',[input.collectorId])
   const old=(await c.query<Agent>('SELECT * FROM network_collector_control WHERE id=$1',[input.collectorId])).rows[0]
   if(old){if(String(old.actor_id)!==String(caller.user.id)||!timingSafeEqual(Buffer.from(hash(key)),Buffer.from(old.credential_hash)))throw ApiError.forbidden('This collector identity is already bound to another credential.');await c.query('UPDATE network_collector_control SET restart_public_key=$2 WHERE id=$1',[input.collectorId,input.restartPublicKey]);return}
   await c.query('INSERT INTO network_collector_control(id,actor_id,credential_hash,hostname,version,generation,restart_public_key) VALUES($1,$2,$3,$4,$5,$6,$7)',[input.collectorId,caller.user.id,hash(key),input.hostname,input.version,input.generation,input.restartPublicKey])
   await c.query("SELECT record_audit('collector-control',$1,'ENROLLED',$2::jsonb)",[input.collectorId,JSON.stringify({hostname:input.hostname})])
  })
  sendData(res,{enrolled:true,protocol:1,pollSeconds:10})
 })
 routes.get(base, async (_req, res) => {
  const collectors = await db.query(`SELECT agent.id,agent.hostname,agent.version,agent.generation,
    agent.restart_public_key AS "restartPublicKey",agent.last_seen_at AS "lastSeenAt",agent.ready,
    (agent.last_seen_at>now()-interval '35 seconds') AS online,
    (SELECT to_jsonb(command) FROM (
      SELECT ${publicCommand} FROM network_collector_commands
      WHERE collector_id=agent.id AND state IN ('queued','accepted') AND expires_at>now()
      LIMIT 1
    ) command) AS "activeCommand"
    FROM network_collector_control agent ORDER BY agent.hostname,agent.id`)
  sendData(res, { protocol: 1, credentialRotation: true, collectors })
 })
 routes.get(base+'/commands/:id',async(req,res)=>{
  const id=parse(uuid,req.params.id),{caller,audit}=requestContext(db,req)
  const result=await db.transaction({...audit,userId:caller.user.id},async c=>{await expire(c, { commandId: id });return (await c.query(`SELECT ${publicCommand} FROM network_collector_commands WHERE id=$1`,[id])).rows[0]})
  if(!result)throw ApiError.notFound('Restart request not found.')
  sendData(res,result)
 })
 routes.post([base+'/restart',base+'/credentials'],async(req,res)=>{
  const kind=req.path.endsWith('/credentials')?'credentials':'restart'
  const input=parse(z.object({collectorId:uuid,commandId:uuid,expectedGeneration:uuid,expiresAt:z.iso.datetime({offset:true}),sealedPassword:sealed}).strict(),req.body)
  if(Date.parse(input.expiresAt)<=Date.now()+5000||Date.parse(input.expiresAt)>Date.now()+60000)throw ApiError.validation('Restart requests must expire within 60 seconds.')
  const {caller,audit}=requestContext(db,req)
  const attempt=await db.transaction({...audit,userId:caller.user.id},async c=>{
   await c.query('SELECT pg_advisory_xact_lock(9060059,$1::int)',[caller.user.id])
   const limits=(await c.query<{count:string;recent:boolean}>(`SELECT count(*) AS count,coalesce(bool_or(attempted_at>now()-interval '10 seconds'),false) AS recent FROM network_collector_command_attempts WHERE actor_id=$1 AND attempted_at>now()-interval '15 minutes'`,[caller.user.id])).rows[0]!
   if(Number(limits.count)>=5||limits.recent)throw new ApiError('RATE_LIMITED','Wait before requesting another Data Service action.')
   return (await c.query('INSERT INTO network_collector_command_attempts(actor_id) VALUES($1) RETURNING id',[caller.user.id])).rows[0]!.id
  })
  await requireIt(req)
  const command=await db.transaction({...audit,userId:caller.user.id},async c=>{
   const agent=(await c.query<Agent & {version:string}>(`SELECT *,last_seen_at>clock_timestamp()-interval '35 seconds' AS online
     FROM network_collector_control WHERE id=$1 FOR UPDATE`,[input.collectorId])).rows[0]
   if(!agent)throw ApiError.notFound('Install and enroll the console Data Service on this office PC first.')
   await expire(c, { collectorId: input.collectorId })
   const duplicate=(await c.query(`SELECT ${publicCommand},requested_by FROM network_collector_commands WHERE id=$1`,[input.commandId])).rows[0]
   if(duplicate){if(duplicate.collectorId!==input.collectorId||duplicate.kind!==kind||String(duplicate.requested_by)!==String(caller.user.id))throw ApiError.conflict('Command identity differs.');return duplicate}
   if(kind==='credentials'&&!supportsCredentials(agent.version))throw ApiError.conflict('Install Data Service Console 1.8.0 or later before changing its sign-in.')
   if (!agent.online || !agent.ready || agent.generation !== input.expectedGeneration) {
    throw ApiError.conflict('The Data Service status changed. Check the current status before requesting a restart.')
   }
   if((await c.query("SELECT 1 FROM network_collector_commands WHERE collector_id=$1 AND state IN ('queued','accepted')",[input.collectorId])).rowCount)throw ApiError.conflict('This collector already has a pending command.')
   const row=(await c.query(`INSERT INTO network_collector_commands(id,collector_id,requested_by,expected_generation,state,expires_at,sealed_password,kind) VALUES($1,$2,$3,$4,'queued',$5,$6,$7) RETURNING ${publicCommand}`,[input.commandId,input.collectorId,caller.user.id,agent.generation,input.expiresAt,JSON.stringify(input.sealedPassword),kind])).rows[0]
   await c.query('UPDATE network_collector_command_attempts SET accepted=true WHERE id=$1',[attempt])
   await c.query("SELECT record_audit('collector-control',$1,$2,$3::jsonb)",[input.collectorId,kind==='credentials'?'CREDENTIAL_CHANGE_REQUESTED':'RESTART_REQUESTED',JSON.stringify({commandId:input.commandId})])
   return row
  })
  sendData(res,command)
 })
 routes.post(base+'/heartbeat',async(req,res)=>{
  const input=parse(z.object({collectorId:uuid,generation:uuid,version:z.string().regex(/^\d+\.\d+\.\d+$/),ready:z.boolean(),completedCommandId:uuid.nullable()}).strict(),req.body)
  const result=await withAgent(req,input.collectorId,async(c,agent)=>{
   // Only the restarted process with a different generation can complete an accepted command.
   if(input.completedCommandId&&input.ready){
    const completed=await c.query(`UPDATE network_collector_commands SET state='completed',completed_at=now(),completed_generation=$3 WHERE id=$1 AND collector_id=$2 AND kind='restart' AND state='accepted' AND expected_generation<>$3::uuid AND expires_at>now() RETURNING id`,[input.completedCommandId,input.collectorId,input.generation])
    if(completed.rowCount)await c.query("SELECT record_audit('collector-control',$1,'RESTART_CONFIRMED',$2::jsonb)",[input.collectorId,JSON.stringify({commandId:input.completedCommandId,generation:input.generation})])
   }
   if(agent.generation!==input.generation)await c.query("UPDATE network_collector_commands SET state='expired',sealed_password=NULL WHERE collector_id=$1 AND state='queued' AND expected_generation<>$2::uuid",[input.collectorId,input.generation])
   await c.query('UPDATE network_collector_control SET generation=$2,version=$3,last_seen_at=now(),ready=$4 WHERE id=$1',[input.collectorId,input.generation,input.version,input.ready])
   const command=input.ready?(await c.query(`SELECT ${publicCommand},sealed_password AS "sealedPassword" FROM network_collector_commands WHERE collector_id=$1 AND expected_generation=$2 AND (kind='restart' OR $3::boolean) AND state IN ('queued','accepted') AND expires_at>now() ORDER BY requested_at LIMIT 1`,[input.collectorId,input.generation,supportsCredentials(input.version)])).rows[0]??null:null
   return {protocol:1,command}
  })
  sendData(res,result)
 })
 routes.post(base+'/accept',async(req,res)=>{
  const input=parse(z.object({collectorId:uuid,commandId:uuid,generation:uuid}).strict(),req.body)
  const result=await withAgent(req,input.collectorId,async(c,agent)=>{
   if(agent.generation!==input.generation||!agent.ready)throw ApiError.conflict('Collector generation is not ready.')
   const row=(await c.query(`UPDATE network_collector_commands SET state='accepted',accepted_at=coalesce(accepted_at,now()),sealed_password=NULL WHERE id=$1 AND collector_id=$2 AND expected_generation=$3 AND state IN ('queued','accepted') AND expires_at>now() RETURNING ${publicCommand}`,[input.commandId,input.collectorId,input.generation])).rows[0]
   if(!row)throw ApiError.conflict('Restart request expired or already ended.')
   return row
  })
  sendData(res,result)
 })
 routes.post(base+'/reject',async(req,res)=>{
  const input=parse(z.object({collectorId:uuid,commandId:uuid,generation:uuid}).strict(),req.body)
  await withAgent(req,input.collectorId,async(c,agent)=>{
   if(agent.generation!==input.generation)throw ApiError.conflict('Collector generation changed.')
   const changed=await c.query("UPDATE network_collector_commands SET state='failed',sealed_password=NULL WHERE id=$1 AND collector_id=$2 AND expected_generation=$3 AND state='queued'",[input.commandId,input.collectorId,input.generation])
   if(changed.rowCount)await c.query("SELECT record_audit('collector-control',$1,'CONTROL_REJECTED',$2::jsonb)",[input.collectorId,JSON.stringify({commandId:input.commandId})])
  })
  sendData(res,{rejected:true})
 })
 // The accepted command is bound to the old worker generation and its key.
 // A new active IT identity can take over only that accepted change. A replay
 // after a lost acknowledgement returns the same result without another write.
 routes.post(base+'/credential-complete',async(req,res)=>{
  const input=parse(z.object({collectorId:uuid,commandId:uuid,generation:uuid}).strict(),req.body)
  const key=parse(credential,req.get('X-Collector-Control-Key'))
  const {caller,audit}=requestContext(db,req)
  const command=await db.transaction({...audit,userId:caller.user.id},async c=>{
   const agent=(await c.query<Agent>('SELECT * FROM network_collector_control WHERE id=$1 FOR UPDATE',[input.collectorId])).rows[0]
   if(!agent||!timingSafeEqual(Buffer.from(hash(key)),Buffer.from(agent.credential_hash)))throw ApiError.forbidden('Collector identity could not be verified.')
   const existing=(await c.query(`SELECT ${publicCommand} FROM network_collector_commands WHERE id=$1 AND collector_id=$2 AND kind='credentials' AND expected_generation=$3`,[input.commandId,input.collectorId,input.generation])).rows[0]
   if(existing?.state==='completed'&&String(agent.actor_id)===String(caller.user.id))return existing
   if(existing?.state!=='accepted'||agent.generation!==input.generation)throw ApiError.conflict('No accepted credential change for this worker.')
   const changed=(await c.query(`UPDATE network_collector_commands SET state='completed',completed_at=now(),completed_generation=$3,sealed_password=NULL
     WHERE id=$1 AND collector_id=$2 AND kind='credentials' AND expires_at>now() RETURNING ${publicCommand}`,[input.commandId,input.collectorId,input.generation])).rows[0]
   if(!changed)throw ApiError.conflict('The credential change expired.')
   await c.query('UPDATE network_collector_control SET actor_id=$2 WHERE id=$1',[input.collectorId,caller.user.id])
   await c.query("SELECT record_audit('collector-control',$1,'CREDENTIAL_CHANGE_CONFIRMED',$2::jsonb)",[input.collectorId,JSON.stringify({commandId:input.commandId})])
   return changed
  })
  sendData(res,command)
 })
 return routes
}

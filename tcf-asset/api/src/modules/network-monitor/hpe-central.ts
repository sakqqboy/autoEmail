import { randomUUID } from 'node:crypto'
import type { SecretVault } from '../../common/secret-vault.ts'
import { ApiError } from '../../common/errors.ts'
import type { AuditContext, Database } from '../../db/pool.ts'
import { HpeError, hpeObject, hpePath, hpeRequest, loginHpe, refreshHpe, type HpeFetch, type HpeTokens } from './hpe-client.ts'
import { hpeDevice } from './hpe-inventory.ts'
import { privateIPv4 } from './telemetry.ts'
import { importHpeInventory } from './network-monitor.repository.ts'
import type { HpeState } from './network-monitor.types.ts'

const disconnected=():HpeState=>({connected:false,email:null,lastSyncAt:null,syncing:false,error:null,devices:[],uplinks:[]})
interface Connection {email:string;encrypted_tokens:string;connected_by:number;snapshot:HpeState}
type Remembered = HpeTokens & {password?:string}
interface Session {row:Connection;tokens:Remembered;cipher:string}
/** One shared cloud account, encrypted with the API's existing configuration vault. */
export class CentralHpe {
 private readonly db:Database
 private readonly vault:SecretVault
 private readonly fetcher:HpeFetch
 private busy=false
 private automaticFlight:Promise<HpeState>|undefined
 private nextAutomaticAt=0
 constructor(db:Database,vault:SecretVault,fetcher:HpeFetch=fetch){this.db=db;this.vault=vault;this.fetcher=fetcher}
 async snapshot():Promise<HpeState>{
  const row=await this.db.one<{encrypted_tokens:string|null;snapshot:HpeState}>('SELECT encrypted_tokens,snapshot FROM network_hpe_connection WHERE id=1')
  return row?.encrypted_tokens?{...row.snapshot,connected:true,syncing:this.busy}:disconnected()
 }
 /** Cloud reads are independent of the suspended office VPN/SSH worker.
  * Share a single refresh across viewers, with a cooldown even after failure. */
 async refreshIfDue(now=Date.now()):Promise<HpeState>{
  if(this.automaticFlight)return this.automaticFlight
  if(now<this.nextAutomaticAt)return this.snapshot()
  this.nextAutomaticAt=now+60_000
  const work=(async()=>{
   const saved=await this.snapshot()
   const age=now-Date.parse(saved.lastSyncAt??'')
   if(!saved.connected)return saved
   if(!saved.error&&age>=-5_000&&age<60_000){this.nextAutomaticAt=now+60_000-Math.max(0,age);return saved}
   return this.sync()
  })()
  this.automaticFlight=work
  try{return await work}finally{this.automaticFlight=undefined}
 }
 private async session():Promise<Session>{
  const row=await this.db.one<Connection>('SELECT email,encrypted_tokens,connected_by,snapshot FROM network_hpe_connection WHERE id=1 AND encrypted_tokens IS NOT NULL')
  if(!row)throw new HpeError('Connect the shared HPE account first.')
  try{
   const tokens=JSON.parse(await this.vault.open(row.encrypted_tokens)) as Remembered
   if(typeof tokens.accessToken!=='string'||typeof tokens.refreshToken!=='string')throw new Error()
   return {row,tokens,cipher:row.encrypted_tokens}
  }catch{throw new HpeError('The shared HPE session could not be restored. Connect HPE again.')}
 }
 private async read(session:Session,path:string):Promise<Record<string,unknown>>{
  try{return await hpeRequest(session.tokens,path,'READ',this.fetcher)}
  catch(error){
   if(!(error instanceof HpeError)||error.status!==401)throw error
   let tokens:HpeTokens
   try{tokens=await refreshHpe(session.tokens,this.fetcher)}catch(failure){
    if(!(failure instanceof HpeError)||failure.status!==401||!session.tokens.password)throw failure
    try{tokens=await loginHpe(session.row.email,session.tokens.password,'',this.fetcher)}catch(denial){
     if(denial instanceof HpeError&&[400,401,403].includes(denial.status)){
      // After a confirmed rejection, do not repeatedly submit the same password or an empty MFA code.
      await this.save(session,{accessToken:session.tokens.accessToken,refreshToken:session.tokens.refreshToken})
      throw new HpeError('Sign in with the shared HPE password and an MFA code if required.',401)
     }
     throw denial
    }
   }
   await this.save(session,{...tokens,password:session.tokens.password})
   return hpeRequest(tokens,path,'READ',this.fetcher)
  }
 }
 private async save(session:Session,value:Remembered):Promise<void>{
  const cipher=await this.vault.seal(JSON.stringify(value))
  const changed=await this.db.transaction({userId:null,traceId:'network-monitor:hpe-refresh'},client=>client.query(`UPDATE network_hpe_connection SET encrypted_tokens=$1,updated_at=now()
   WHERE id=1 AND encrypted_tokens=$2`,[cipher,session.cipher]))
  if(!changed.rowCount)throw new HpeError('The shared HPE account changed. Refresh before continuing.')
  session.cipher=cipher;session.tokens=value
 }
 private list(body:Record<string,unknown>):Record<string,unknown>[] {
  if(!Array.isArray(body.elements)||body.elements.length>100||typeof body.totalCount==='number'&&body.totalCount>body.elements.length)
   throw new HpeError('HPE returned a partial or oversized inventory. Use the portal to review it.')
  return body.elements.map(hpeObject)
 }
 async connect(email:string,password:string,mfaCode:string,actor:AuditContext&{userId:number}):Promise<HpeState>{
  if(this.busy)throw ApiError.conflict('Wait for the current HPE operation to finish.')
  this.busy=true
  try{
   const tokens=await loginHpe(email,password,mfaCode,this.fetcher),cipher=await this.vault.seal(JSON.stringify({...tokens,password}))
   const initial={...disconnected(),connected:true,email:email.trim()}
   await this.db.transaction(actor,async client=>{
    await client.query(`UPDATE network_hpe_connection SET email=$1,encrypted_tokens=$2,connected_by=$3,snapshot=$4::jsonb,updated_at=now() WHERE id=1`,
     [email.trim(),cipher,actor.userId,JSON.stringify(initial)])
    await client.query(`SELECT record_audit('network-hpe','shared','CONNECTED',$1::jsonb)`,[JSON.stringify({email:email.trim()})])
   })
  }finally{this.busy=false}
  return this.sync()
 }
 async disconnect(actor:AuditContext&{userId:number}):Promise<HpeState>{
  if(this.busy)throw ApiError.conflict('Wait for the current HPE operation to finish.')
  this.busy=true
  try{
   await this.db.transaction(actor,async client=>{
    await client.query(`UPDATE network_hpe_connection SET email=NULL,encrypted_tokens=NULL,connected_by=NULL,snapshot=$1::jsonb,updated_at=now() WHERE id=1`,[JSON.stringify(disconnected())])
    await client.query(`SELECT record_audit('network-hpe','shared','DISCONNECTED','{}'::jsonb)`)
   })
   return disconnected()
  }finally{this.busy=false}
 }
 async sync():Promise<HpeState>{
  if(this.busy)return this.snapshot()
  this.busy=true;let session:Session|undefined,saved:HpeState=disconnected()
  try{
   saved=await this.snapshot()
   if(!saved.connected)return saved
   session=await this.session()
   const sites=this.list(await this.read(session,'/api/sites')),devices:HpeState['devices']=[],uplinks:HpeState['uplinks']=[]
   for(const site of sites){
    if(typeof site.id!=='string')continue
    for(const item of this.list(await this.read(session,hpePath(site.id)))){
     if(typeof item.id!=='string')continue
     if(devices.length>=100)throw new HpeError('The managed inventory exceeds 100 devices. Use the HPE portal.')
     const raw=await this.read(session,hpePath(site.id,item.id)),device=hpeDevice(site,raw)
     if(device)devices.push(device)
     if(privateIPv4(raw.uplinkDeviceIpAddress)&&!raw.uplinkDeviceDeviceId&&!uplinks.some(u=>u.ip===raw.uplinkDeviceIpAddress))
      uplinks.push({ip:raw.uplinkDeviceIpAddress,name:typeof raw.uplinkDeviceName==='string'?raw.uplinkDeviceName:'Reported uplink',mac:typeof raw.uplinkDeviceMacAddress==='string'?raw.uplinkDeviceMacAddress:''})
    }
   }
   if(!await this.db.one('SELECT id FROM network_hpe_connection WHERE id=1 AND encrypted_tokens=$1',[session.cipher]))throw new HpeError('The shared HPE account changed. Refresh before importing.')
   await importHpeInventory(this.db,devices,{userId:session.row.connected_by,traceId:'network-monitor:central-hpe-import',clientVersion:'central-hpe'})
   const value:HpeState={connected:true,email:session.row.email,lastSyncAt:new Date().toISOString(),syncing:false,error:null,devices,uplinks}
   await this.db.transaction({userId:null,traceId:'network-monitor:hpe-sync'},client=>client.query(`UPDATE network_hpe_connection SET snapshot=$1::jsonb,updated_at=now()
    WHERE id=1 AND encrypted_tokens=$2`,[JSON.stringify(value),session!.cipher]))
  }catch(error){
   const value={...saved,syncing:false,error:error instanceof HpeError?error.message:'HPE could not refresh the shared inventory. Check the connection and sign in again if needed.'}
   await this.db.transaction({userId:null,traceId:'network-monitor:hpe-sync'},client=>session?
    client.query(`UPDATE network_hpe_connection SET snapshot=$1::jsonb WHERE id=1 AND encrypted_tokens=$2`,[JSON.stringify(value),session.cipher]):
    client.query(`UPDATE network_hpe_connection SET snapshot=$1::jsonb WHERE id=1 AND email=$2 AND encrypted_tokens IS NOT NULL`,[JSON.stringify(value),saved.email]))
  }finally{this.busy=false}
  return this.snapshot()
 }
 async restart(id:number,rowVersion:number,actor:AuditContext&{userId:number}):Promise<{message:string}>{
  if(this.busy)throw ApiError.conflict('Wait for the current HPE operation to finish.')
  this.busy=true
  try{
   const row=await this.db.one<{name:string;ip:string;kind:string;siteId:string;remoteId:string}>(`SELECT d.name,host(d.ip) AS ip,d.kind,h.site_id::text AS "siteId",h.remote_id AS "remoteId"
    FROM network_devices d JOIN network_hpe_bindings h ON h.device_id=d.id WHERE d.id=$1 AND d.row_version=$2 AND d.enabled`,[id,rowVersion])
   if(!row)throw ApiError.conflict('This device changed, is paused or has no HPE binding. Refresh before restarting.')
   const session=await this.session(),site=this.list(await this.read(session,'/api/sites')).find(site=>site.id===row.siteId)
   if(!site)throw new HpeError('The shared HPE account cannot access the device site.')
   const path=hpePath(row.siteId,row.remoteId),device=hpeDevice(site,await this.read(session,path))
   if(!device?.canRestart)throw new HpeError('The shared HPE account does not have restart permission for this device.')
   if(device.ip!==row.ip||device.kind!==row.kind)throw new HpeError('HPE IP or device type differs from the register. Review the device before restarting.')
   if(device.status!=='up')throw new HpeError('HPE reports the device offline. Remote restart requires an online managed device.')
   const requestId=randomUUID()
   await this.db.transaction(actor,async client=>{
    if(!(await client.query('SELECT id FROM network_hpe_connection WHERE id=1 AND encrypted_tokens=$1',[session.cipher])).rows.length)
     throw ApiError.conflict('The shared HPE account changed. Refresh before restarting.')
    const current=await client.query(`SELECT id FROM network_devices WHERE id=$1 AND row_version=$2 AND enabled FOR UPDATE`,[id,rowVersion])
    if(!current.rows.length)throw ApiError.conflict('This device changed. Refresh before restarting.')
    if((await client.query(`SELECT id FROM network_device_actions WHERE device_id=$1 AND requested_at>now()-interval '5 minutes'`,[id])).rows.length)
     throw ApiError.conflict('A restart was requested within the last five minutes. Check the device before trying again.')
    await client.query('INSERT INTO network_device_actions(id,device_id,requested_by) VALUES($1,$2,$3)',[requestId,id,actor.userId])
   })
   let status:'ACCEPTED'|'FAILED'|'UNKNOWN'='UNKNOWN'
   // One mutation only. An ambiguous response is never retried automatically.
   try{await hpeRequest(session.tokens,path,'REBOOT',this.fetcher);status='ACCEPTED'}
   catch(error){if(error instanceof HpeError&&error.status>=400&&error.status<500)status='FAILED'}
   await this.db.transaction(actor,client=>client.query(`UPDATE network_device_actions SET status=$2,completed_at=now() WHERE id=$1 AND status='PENDING'`,[requestId,status]))
   if(status!=='ACCEPTED')throw new HpeError(status==='FAILED'?'HPE rejected the restart request. Check its permissions and device state.':'The restart outcome is unknown. Check HPE and connectivity before trying again. No retry was sent.')
   return {message:`HPE accepted the restart request for ${row.name}. Connectivity checks will show when it returns; acceptance does not confirm completion.`}
  }finally{this.busy=false}
 }
}

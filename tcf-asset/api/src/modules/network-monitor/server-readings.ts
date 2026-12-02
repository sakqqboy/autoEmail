import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { windowsOfficeConnectionsSuspended, windowsOfficeLockdownMessage } from '../../common/windows-office-lockdown.ts'
import type { StorageTrend } from './storage-history.ts'

export const OFFICE_SERVERS = [
 {id:'tcf-server',name:'TCF SERVER',ips:['192.168.1.10'],role:'server'},
 {id:'tcf-nas',name:'TCF-NAS',ips:['192.168.1.128','192.168.1.129'],role:'nas'},
 {id:'vpn',name:'VPN',ips:['192.168.1.253'],role:'vpn'}
] as const
const volume=z.object({name:z.string().min(1).max(160),totalBytes:z.number().int().positive().safe(),freeBytes:z.number().int().nonnegative().safe(),usedBytes:z.number().int().nonnegative().safe()})
 .refine(v=>v.freeBytes<=v.totalBytes&&v.usedBytes+v.freeBytes===v.totalBytes)
export const serverReadingsPayload=z.object({hostname:z.string().trim().min(1).max(120),volumes:z.array(volume).max(100),
 vpn:z.object({ready:z.boolean(),activeConnections:z.number().int().nonnegative().max(1_000_000).nullable(),protocols:z.array(z.enum(['L2TP/IPsec','OpenVPN','PPTP'])).max(3)}).nullable()})
const reader=z.object({username:z.string().regex(/^[a-zA-Z0-9_.\\@-]{1,100}$/),port:z.number().int().min(1).max(65535),
 keyFile:z.string().refine(isAbsolute),knownHostsFile:z.string().refine(isAbsolute)})
const settings=z.object({'tcf-server':reader.optional(),'tcf-nas':reader.optional(),vpn:reader.optional()}).strict()
export type ReaderConfig=z.infer<typeof reader>
export interface ServerTelemetry extends z.infer<typeof serverReadingsPayload> {
 id:string;checkedAt:string|null;status:'ready'|'unavailable'|'not-configured';error:string|null
 storageTrend?:StorageTrend
}
export type ServerReaderTransport=(ip:string,config:ReaderConfig)=>Promise<string>
export class ServerAuthenticationError extends Error{constructor(){super('SERVER_AUTHENTICATION_REJECTED')}}
const sshRead=(ip:string,config:ReaderConfig,command:'tcf-server-readings-v1'|'tcf-internet-samples-v1'='tcf-server-readings-v1',localAddress?:string):Promise<string>=>new Promise((resolve,reject)=>{
 if(windowsOfficeConnectionsSuspended()){reject(new Error(windowsOfficeLockdownMessage));return}
 execFile('ssh',['-F',process.platform==='win32'?'NUL':'/dev/null','-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes',
  '-o','PreferredAuthentications=publickey','-o','PasswordAuthentication=no','-o','KbdInteractiveAuthentication=no','-o','NumberOfPasswordPrompts=0',
  '-o','StrictHostKeyChecking=yes','-o',`UserKnownHostsFile=${config.knownHostsFile}`,'-o','ConnectTimeout=5',
  '-o','ConnectionAttempts=1','-o','ServerAliveInterval=5','-o','ServerAliveCountMax=1',
  ...(localAddress?['-b',localAddress]:[]),'-p',String(config.port),'-i',config.keyFile,'-l',config.username,ip,command],
  {timeout:18_000,maxBuffer:64*1024,windowsHide:true,encoding:'utf8'},(error,stdout,stderr)=>error?reject(/permission denied|authentication failed|too many authentication failures/i.test(stderr)?new ServerAuthenticationError():new Error('READ_UNAVAILABLE')):resolve(stdout))
})
/** A pinned, fixed read from the original office measurement NAS. No user-supplied command or host. */
export async function readInternetNas(file:string,localAddress?:string):Promise<string>{
 const target=settings.parse(JSON.parse(await readFile(file,'utf8'))).vpn
 if(!target)throw new Error('No configured NAS reader')
 return sshRead('192.168.1.253',target,'tcf-internet-samples-v1',localAddress)
}
export function parseServerReading(raw:string,role:string):z.infer<typeof serverReadingsPayload> {
 const value=serverReadingsPayload.parse(JSON.parse(raw.replace(/^\uFEFF/,'')))
 if(role==='vpn'&&!value.vpn||role!=='vpn'&&(!value.volumes.length||value.vpn))throw new Error('Incomplete server reading')
 // Only the aggregate fields in this schema leave the privileged reader.
 return value
}
const empty=(id:string,status:ServerTelemetry['status'],error:string|null):ServerTelemetry=>({id,status,error,checkedAt:null,hostname:'',volumes:[],vpn:null})
/** Cached, bounded reads, invoked only by explicit Check now requests. */
export class ServerReadings {
 private values=OFFICE_SERVERS.map(server=>empty(server.id,'not-configured',null))
 private readonly nextAt=new Map<string,number>()
 private pending=false
 private readonly rejected=new Map<string,string>()
 private revision=0
 private readonly file:string|undefined
 private readonly transport:ServerReaderTransport
 private readonly storageHistory:((reading:ServerTelemetry)=>Promise<StorageTrend|undefined>)|undefined
 constructor(file:string|undefined,transport:ServerReaderTransport=sshRead,
  storageHistory?:(reading:ServerTelemetry)=>Promise<StorageTrend|undefined>){
  this.file=file;this.transport=transport;this.storageHistory=storageHistory
 }
 snapshot(ready:boolean):ServerTelemetry[]{return ready?this.values:this.values.map(value=>empty(value.id,value.status==='not-configured'?'not-configured':'unavailable','The office connection is unavailable.'))}
 invalidate():void{this.revision++;this.nextAt.clear();this.values=this.values.map(value=>empty(value.id,value.status==='not-configured'?'not-configured':'unavailable',null))}
 async poll(assertReady:(ip:string)=>Promise<void>,now=Date.now(),requestedIp?:string):Promise<void>{
  const selected=requestedIp?OFFICE_SERVERS.find(server=>(server.ips as readonly string[]).includes(requestedIp)):undefined
  if(requestedIp&&!selected)return
  const cacheKey=selected?.id??'all'
  if(this.pending||now<(this.nextAt.get(cacheKey)??0)||!this.file)return
  this.pending=true;this.nextAt.set(cacheKey,now+30_000);const revision=this.revision
  try{
   let config:z.infer<typeof settings>
   try{config=settings.parse(JSON.parse(await readFile(this.file,'utf8')))}catch{
    if(revision===this.revision)this.values=OFFICE_SERVERS.map(server=>empty(server.id,'unavailable','Server reader configuration is unavailable.'))
    return
   }
   const values=await Promise.all(OFFICE_SERVERS.map(async server=>{
    if(selected&&server.id!==selected.id)return this.values.find(value=>value.id===server.id)!
    const target=config[server.id]
    if(!target)return empty(server.id,'not-configured',null)
    const identity=JSON.stringify(target)
    if(this.rejected.get(server.id)===identity)return empty(server.id,'unavailable','SSH authentication was rejected. IT must correct the monitoring credentials before another attempt.')
    for(const ip of server.ips){
     try{await assertReady(ip);const result=parseServerReading(await this.transport(ip,target),server.role);await assertReady(ip)
      const reading:ServerTelemetry={...result,id:server.id,status:'ready',checkedAt:new Date().toISOString(),error:null}
      if(result.volumes.length && revision===this.revision && this.storageHistory){
       const trend=await this.storageHistory(reading)
       if(trend)reading.storageTrend=trend
      }
      return reading
     }catch(error){
      if(error instanceof ServerAuthenticationError){this.rejected.set(server.id,identity);return empty(server.id,'unavailable','SSH authentication was rejected. IT must correct the monitoring credentials before another attempt.')}
      // An explicit read may use the NAS's second address for a transport failure only.
     }
    }
    return empty(server.id,'unavailable','Could not read server details. Check its read-only monitoring connection.')
   }))
   if(revision===this.revision)this.values=values
  }finally{this.pending=false}
 }
}

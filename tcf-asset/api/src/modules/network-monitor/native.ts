import { execFile } from 'node:child_process'
import { windowsOfficeConnectionsSuspended } from '../../common/windows-office-lockdown.ts'
import { Socket } from 'node:net'
import { promisify } from 'node:util'
import { readWindowsRouteSnapshot } from './windows-route-reader.ts'
import { createHash } from 'node:crypto'
import { officeIPv4, iapfProbe, type NetworkDiscovery, type ProbeJob, type ProbeResult } from './network-monitor.types.ts'

const exec=promisify(execFile)
export interface WindowsConnectionEvidence {interfaceAlias?:string;bestInterfaceAlias?:string;prefix?:string;nextHop?:string;connected?:boolean;alive?:boolean;physical?:boolean}
export function selectWindowsConnection(mode:'dev-office'|'dev-remote',evidence:WindowsConnectionEvidence):{interfaceName:string|null;ready:boolean;message?:string}{
 const alias=evidence.interfaceAlias??null
 const ready=!!alias&&evidence.bestInterfaceAlias===alias&&evidence.prefix==='192.168.1.0/24'&&evidence.connected===true&&evidence.alive===true&&
  (mode==='dev-remote'?alias==='TCF VPN':alias!=='TCF VPN'&&evidence.physical===true&&evidence.nextHop==='0.0.0.0')
 return{interfaceName:alias,ready,...(!ready?{message:mode==='dev-remote'?'TCF VPN must be connected and be the effective office route.':'A connected physical office LAN must be the effective office route.'}:{})}
}
export interface WindowsOfficeSnapshot {
 routes:Array<{prefix:string;index:number;alias:string;nextHop:string;metric:number;alive:boolean}>
 links:Array<{index:number;metric:number;connected:boolean}>
 adapters:Array<{index:number;physical:boolean}>
 bestGatewayIndex:number|null
 sourceIp?:string
}
export function selectWindowsOfficeRoute(snapshot:WindowsOfficeSnapshot,mode:'dev-office'|'dev-remote',target:string){
 const unavailable={interfaceName:null,ready:false,message:'The selected connection is not the effective office route.'}
 if(!officeIPv4(target))return unavailable
 const address=Number(target.split('.').at(-1))
 const choices=snapshot.routes.flatMap(route=>{
  const match=/^192\.168\.1\.(\d{1,3})\/(2[4-9]|3[0-2])$/.exec(route.prefix),link=snapshot.links.find(row=>row.index===route.index)
  if(!match||!route.alive||!link?.connected||!Number.isFinite(route.metric)||!Number.isFinite(link.metric))return[]
  const bits=Number(match[2]),block=2**(32-bits),start=Number(match[1])
  if(start>255||address<start||address>=start+block)return[]
  return[{route,bits,metric:route.metric+link.metric}]
 }).sort((a,b)=>b.bits-a.bits||a.metric-b.metric)
 const best=choices[0]
 if(!best||choices.some(other=>other.bits===best.bits&&other.metric===best.metric&&other.route.index!==best.route.index))return unavailable
 if(target==='192.168.1.1'&&snapshot.bestGatewayIndex!==best.route.index)return unavailable
 const office=snapshot.routes.find(row=>row.index===best.route.index&&row.prefix==='192.168.1.0/24'&&row.alive)
 const selected=selectWindowsConnection(mode,{interfaceAlias:best.route.alias,bestInterfaceAlias:best.route.alias,prefix:office?.prefix,nextHop:office?.nextHop,
  connected:true,alive:!!office,physical:snapshot.adapters.some(row=>row.index===best.route.index&&row.physical)})
 return {...selected,...(best.route.index===snapshot.bestGatewayIndex&&snapshot.sourceIp?{localAddress:snapshot.sourceIp}:{})}
}
const windowsConnectionSnapshot=String.raw`$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$bestResults=@(Find-NetRoute -RemoteIPAddress '192.168.1.1' -ErrorAction Stop)
$best=$bestResults | Where-Object {$null -ne $_.DestinationPrefix} | Select-Object -First 1
$source=$bestResults | Where-Object {$null -ne $_.IPAddress} | Select-Object -First 1
$routes=@(Get-NetRoute -AddressFamily IPv4 -ErrorAction Stop | Where-Object {$_.DestinationPrefix -match '^192\.168\.1\.\d+/(2[4-9]|3[0-2])$'} | ForEach-Object {[pscustomobject]@{prefix=$_.DestinationPrefix;index=$_.InterfaceIndex;alias=$_.InterfaceAlias;nextHop=$_.NextHop;metric=$_.RouteMetric;alive=([string]$_.State -eq 'Alive')}})
$links=@(Get-NetIPInterface -AddressFamily IPv4 -ErrorAction Stop | ForEach-Object {[pscustomobject]@{index=$_.InterfaceIndex;metric=$_.InterfaceMetric;connected=([string]$_.ConnectionState -eq 'Connected')}})
$adapters=@(Get-NetAdapter -IncludeHidden -ErrorAction Stop | ForEach-Object {[pscustomobject]@{index=$_.ifIndex;physical=($_.HardwareInterface -eq $true)}})
[pscustomobject]@{routes=$routes;links=$links;adapters=$adapters;bestGatewayIndex=$best.InterfaceIndex;sourceIp=[string]$source.IPAddress} | ConvertTo-Json -Depth 5 -Compress`
let routeSnapshot:{at:number;pending:boolean;value:Promise<WindowsOfficeSnapshot>}|undefined
export async function resolveWindowsConnection(mode:'dev-office'|'dev-remote',target:string,fresh=false):Promise<{interfaceName:string|null;ready:boolean;message?:string;localAddress?:string}>{
 if(!officeIPv4(target)||process.platform!=='win32')return{interfaceName:null,ready:false,message:'Development office modes require a verified Windows office route.'}
 try{
  if(!routeSnapshot||!routeSnapshot.pending&&(fresh||Date.now()-routeSnapshot.at>=5000)){
   const value=readWindowsRouteSnapshot(windowsConnectionSnapshot)
   const entry={at:Date.now(),pending:true,value};routeSnapshot=entry
   void value.finally(()=>{entry.at=Date.now();entry.pending=false}).catch(()=>undefined)
  }
  return selectWindowsOfficeRoute(await routeSnapshot.value,mode,target)
 }catch{return{interfaceName:null,ready:false,message:'Windows could not verify the effective office route.'}}
}
export function nasHostKeyMatches(output:string,fingerprint:string):boolean{
 if(!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprint))return false
 return output.split(/\r?\n/).some(line=>{const fields=line.trim().split(/\s+/);if(fields.length!==3||!/^ssh-(?:rsa|ed25519)$|^ecdsa-sha2-/.test(fields[1]??'')||!/^[A-Za-z0-9+/]+={0,2}$/.test(fields[2]??''))return false
  return 'SHA256:'+createHash('sha256').update(Buffer.from(fields[2]!,'base64')).digest('base64').replace(/=+$/,'')===fingerprint})
}
export async function verifyOfficeNasHostKey(fingerprint:string):Promise<boolean>{
 if(windowsOfficeConnectionsSuspended())return false
 if(process.platform!=='win32')return false
 try{const {stdout}=await exec('C:\\Windows\\System32\\OpenSSH\\ssh-keyscan.exe',['-T','3','-p','2200','-t','rsa,ecdsa,ed25519','192.168.1.253'],{timeout:6000,windowsHide:true,maxBuffer:16384});return nasHostKeyMatches(stdout,fingerprint)}catch{return false}
}
const failed=(error:ProbeResult['error']):ProbeResult=>({reachable:false,latencyMs:null,error})
export function pingCommand(platform:NodeJS.Platform,ip:string,timeout:number):{file:string;args:string[]}{
 if(!officeIPv4(ip))throw new Error('The probe target is outside the office subnet.')
 return {file:'ping',args:platform==='win32'?['-4','-n','1','-w',String(timeout),ip]:['-n','-c','1','-W',String(Math.max(1,Math.ceil(timeout/1000))),ip]}
}
export function pingReplied(platform:NodeJS.Platform,stdout:string):boolean {
 return platform==='win32'?/\bttl=\d+/i.test(stdout):/\bttl[= ]\d+/i.test(stdout)
}
const windowsOfficeRoutes=String.raw`$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$routes=@(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '192.168.1.0/24' -ErrorAction SilentlyContinue | ForEach-Object {
 $link=Get-NetIPInterface -AddressFamily IPv4 -InterfaceIndex $_.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1
 [pscustomobject]@{DestinationPrefix=$_.DestinationPrefix;InterfaceAlias=$_.InterfaceAlias;ConnectionState=[string]$link.ConnectionState;State=[string]$_.State}
})
ConvertTo-Json -InputObject $routes -Compress`
export function officeRouteCommand(platform:NodeJS.Platform):{file:string;args:string[]}|null {
 if(platform==='win32')return {file:'powershell.exe',args:['-NoProfile','-NonInteractive','-Command',windowsOfficeRoutes]}
 return platform==='linux'?{file:'ip',args:['-j','route','get','192.168.1.1']}:null
}
export function officeRouteMatches(platform:NodeJS.Platform,stdout:string,interfaceName:string):boolean {
 try{
  const data=JSON.parse(stdout),rows:Array<Record<string,unknown>>=Array.isArray(data)?data:data&&typeof data==='object'?[data]:[]
  if(platform==='win32')return rows.some(row=>row.DestinationPrefix==='192.168.1.0/24'&&row.InterfaceAlias===interfaceName&&row.ConnectionState==='Connected'&&row.State==='Alive')
  return platform==='linux'&&rows.length===1&&rows[0]?.dev===interfaceName
 }catch{return false}
}
export function localProbeFailure(error:unknown):boolean {
 const value=error&&typeof error==='object'?error as {code?:unknown;stderr?:unknown}:{}
 return ['ENOENT','EACCES','EPERM','EMFILE','ENFILE','ENOMEM'].includes(String(value.code))||
  typeof value.stderr==='string'&&/operation not permitted|permission denied|cap_net_raw|unknown option|invalid option|usage:/i.test(value.stderr)
}
export async function probeOffice(job:Pick<ProbeJob,'ip'|'method'|'port'>,timeout=2500,localAddress?:string):Promise<ProbeResult>{
 if(!officeIPv4(job.ip)&&!iapfProbe(job))return failed('PROBE_ERROR')
 const start=performance.now(),success=():ProbeResult=>({reachable:true,latencyMs:Math.min(10000,Math.round(performance.now()-start)),error:null})
 if(job.method==='PING'){
  try{
   const command=pingCommand(process.platform,job.ip,timeout)
   const {stdout}=await exec(command.file,command.args,{timeout:timeout+1000,windowsHide:true,maxBuffer:16384})
   return pingReplied(process.platform,stdout)?success():failed('UNREACHABLE')
  }catch(error){return failed(localProbeFailure(error)?'PROBE_ERROR':'UNREACHABLE')}
 }
 if(!Number.isInteger(job.port)||job.port!<1||job.port!>65535)return failed('PROBE_ERROR')
 return new Promise(resolve=>{
  const socket=new Socket();let done=false
  const finish=(result:ProbeResult):void=>{if(done)return;done=true;socket.destroy();resolve(result)}
  socket.setTimeout(timeout);socket.once('connect',()=>finish(success()));socket.once('timeout',()=>finish(failed('TIMEOUT')))
  socket.once('error',(error:NodeJS.ErrnoException)=>finish(failed(localProbeFailure(error)?'PROBE_ERROR':error.code==='ECONNREFUSED'?'REFUSED':'UNREACHABLE')))
  socket.connect({port:job.port!,host:job.ip,...(localAddress?{localAddress}:{})})
 })
}
/** IAPF uses its own OS route and source address, independent of the TCF VPN/LAN. */
export async function iapfProbeSource():Promise<string>{
 if(process.platform==='win32')return (await import('../workforce/dev-scanner-relay.ts')).iapfRouteSource()
 if(process.platform==='linux'){
  const {stdout}=await exec('ip',['-j','route','get','192.168.10.10'],{timeout:3000,windowsHide:true,maxBuffer:4096})
  const rows=JSON.parse(stdout),source=rows?.[0]?.prefsrc??rows?.[0]?.src
  if(Array.isArray(rows)&&rows.length===1&&typeof source==='string'&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(source))return source
 }
 throw Error('The IAPF private route has no verified source address.')
}
export async function officeRouteReady(interfaceName:string):Promise<boolean>{
 const command=officeRouteCommand(process.platform)
 if(!command)return false
 try{
  const {stdout}=await exec(command.file,command.args,{timeout:process.platform==='win32'?10_000:3000,windowsHide:true,maxBuffer:32768})
  return officeRouteMatches(process.platform,stdout,interfaceName)
 }catch{return false}
}
export async function mapLimited<T,R>(items:T[],limit:number,work:(item:T)=>Promise<R>):Promise<R[]>{
 const result:R[]=new Array(items.length);let index=0
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(index<items.length){const at=index++;result[at]=await work(items[at]!)}}))
 return result
}
/** Bounded one-office scan. Evidence is a candidate, never a guessed device model. */
export async function discoverOffice(probe:typeof probeOffice=probeOffice):Promise<NetworkDiscovery>{
 const addresses=Array.from({length:254},(_,i)=>`192.168.1.${i+1}`)
 const found=await mapLimited(addresses,24,async ip=>{
  const ping=await probe({ip,method:'PING',port:null},900)
  if(!ping.reachable)return null
  return {name:ip==='192.168.1.1'?'Office gateway':`Discovered ${ip}`,kind:ip==='192.168.1.1'?'ROUTER' as const:'OTHER' as const,
   ip,method:'PING' as const,port:null,location:'',configuration:'',enabled:true,intervalSeconds:60,
   evidence:'Responded to an ICMP echo from the central API through the office VPN. Review the type and name.'}
 })
 return {scannedAt:new Date().toISOString(),ranges:['192.168.1.0/24'],devices:found.filter((row):row is NonNullable<typeof row>=>row!==null),error:null}
}

import os from 'node:os'
import { isIPv4 } from 'node:net'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { officeSource, routes } from './office-lan.mjs'
import {credentialBridge} from './lan-management.mjs'
const exec = promisify(execFile)
export function readerFailure(error){
  const detail=String(error.stderr||error.message||''),auth=error.auth===true||/permission denied|access.denied|authentication|logon.failure|user ?name or password is incorrect|host key verification failed|host identification has changed/i.test(detail)
  const dsm=/^DSM (?:HTTP 5000 )?authentication rejected \(code \d+\)\.$/.test(detail)?detail:null
  const nas=/^NAS HTTP 5000: \.(128|129)=(OK|auth\d+|http\d+|unavailable)(; \.(128|129)=(OK|auth\d+|http\d+|unavailable))?\.$/.test(detail)?detail:null
  const message=nas??(auth?(dsm??'Server monitoring credential rejected; update the reader configuration.'):
    error.code==='ENOENT'?'Windows reader unavailable.':
    /not configured/.test(detail)?'LAN management reader not configured.':
    /connection refused/i.test(detail)?'Reader port refused connection.':
    /timed out|timeout/i.test(detail)?'Reader connection timed out.':
    error instanceof SyntaxError?'Reader returned invalid JSON.':
    /Invalid server|Server storage|Invalid VPN|Duplicate server/.test(detail)?detail:
    String(error.stderr||error.message||'Unknown reader failure').replace(/-----BEGIN[\s\S]*$/g,'[redacted key]').replace(/[A-Za-z]:\\[^\r\n"']*/g,'[local path]').replace(/(?:password|token|secret|privateKey)\s*[:=]\s*\S+/gi,'[redacted]').replace(/[\r\n\t]+/g,' ').slice(0,140))
  return {auth,message}
}
export const SERVERS = [{id:'tcf-server',ip:'192.168.1.10'}, {id:'tcf-nas',ip:'192.168.1.128'}, {id:'vpn',ip:'192.168.1.253'}]

export function validateReading(value, id) {
  if (!value || typeof value.hostname !== 'string' || !value.hostname.trim() || value.hostname.length>120 || !Array.isArray(value.volumes) || value.volumes.length>100) throw Error('Invalid server reading.')
  const volumes=value.volumes.map(v=>{
    if(typeof v.name!=='string'||!v.name||v.name.length>160||![v.totalBytes,v.freeBytes,v.usedBytes].every(Number.isSafeInteger)||v.totalBytes<=0||v.freeBytes<0||v.usedBytes<0||v.freeBytes+v.usedBytes!==v.totalBytes)throw Error('Invalid server volume.')
    return {name:v.name,totalBytes:v.totalBytes,freeBytes:v.freeBytes,usedBytes:v.usedBytes}
  })
  if(new Set(volumes.map(v=>v.name)).size!==volumes.length)throw Error('Duplicate server volume.')
  let vpn=null
  if(id==='vpn'&&value.vpn!==null){
    const v=value.vpn
    if(volumes.length||!v||typeof v.ready!=='boolean'||(v.activeConnections!==null&&(!Number.isInteger(v.activeConnections)||v.activeConnections<0||v.activeConnections>1000000))||!Array.isArray(v.protocols)||v.protocols.length>3||v.protocols.some(p=>!['L2TP/IPsec','OpenVPN','PPTP'].includes(p)))throw Error('Invalid VPN server reading.')
    vpn={ready:v.ready,activeConnections:v.activeConnections,protocols:v.protocols}
  }else if(!volumes.length||value.vpn!==null)throw Error('Server storage is unavailable.')
  return {hostname:value.hostname,volumes,vpn}
}
export async function readServer(server, settings, source, run=exec) {
  if(!isIPv4(source))throw Error('Server collection requires a verified physical LAN source.')
  if(!SERVERS.some(s=>s.id===server.id&&(s.ip===server.ip||s.id==='tcf-nas'&&server.ip==='192.168.1.129')))throw Error('Unregistered server reader target.')
  if(server.id==='tcf-server' && settings?.transport==='cim') {
    // Fixed read-only DCOM classes; Windows service-account credentials stay in
    // Windows. No remote process, command, WinRM listener or password prompt.
    const script="$ErrorActionPreference='Stop';$o=New-CimSessionOption -Protocol Dcom;$s=New-CimSession -ComputerName 192.168.1.10 -SessionOption $o -OperationTimeoutSec 8;try{$h=Get-CimInstance -CimSession $s -ClassName Win32_ComputerSystem -OperationTimeoutSec 8;$v=@(Get-CimInstance -CimSession $s -ClassName Win32_LogicalDisk -Filter 'DriveType=3' -OperationTimeoutSec 8|ForEach-Object{@{name=$_.DeviceID;totalBytes=[long]$_.Size;freeBytes=[long]$_.FreeSpace;usedBytes=[long]($_.Size-$_.FreeSpace)}});@{hostname=$h.Name;volumes=$v;vpn=$null}|ConvertTo-Json -Depth 5 -Compress}finally{Remove-CimSession $s}"
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from("try {$ProgressPreference='SilentlyContinue';"+script+"} catch {[Console]::Error.WriteLine($_.Exception.Message);exit 1}",'utf16le').toString('base64')],{windowsHide:true,timeout:25000,maxBuffer:65536})
    return JSON.parse(stdout.replace(/^\uFEFF/,''))
  }
  // These existing office shares were observed in Windows SMB mappings.
  // Read only share capacity under the service account; no file enumeration,
  // password prompt, remote command, mount, permission change or SSH fallback.
  const target=server.id==='tcf-server'?{host:server.ip,share:'EasyPayroll'}:
    server.id==='tcf-nas'?{host:server.ip,share:'IT'}:null
  if(!target)throw Error('Read-only LAN management interface is not configured for this server.')
  const unc=`\\\\${target.host}\\${target.share}\\`
  if(server.id==='tcf-nas'){
    const ips=settings?.addresses??[server.ip]
    if(!Array.isArray(ips)||!ips.length||ips.length>2||new Set(ips).size!==ips.length||ips.some(ip=>!['192.168.1.128','192.168.1.129'].includes(ip)))throw Error('Unregistered NAS address.')
    const reads=ips.map(ip=>`$v=[TcfLanCredential]::Capacity('\\\\${ip}\\IT\\',@('${ip}','tcf-nas','192.168.1.128','192.168.1.129'),'administrator');@{name='SMB ${ip}/IT (administrator capacity)';totalBytes=$v[1];freeBytes=$v[0];usedBytes=($v[1]-$v[0])}`).join(';')
    const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';try{Add-Type -TypeDefinition '${credentialBridge.replaceAll("'","''")}';$volumes=@(${reads});@{hostname='${server.ip}';volumes=$volumes;vpn=$null}|ConvertTo-Json -Depth 5 -Compress}catch{[Console]::Error.WriteLine($_.Exception.GetBaseException().Message);exit 1}`
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:25000,maxBuffer:65536})
    return JSON.parse(stdout.replace(/^\uFEFF/,''))
  }
  const script=`$ErrorActionPreference='Stop';Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class TcfShareCapacity{[DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]public static extern bool GetDiskFreeSpaceExW(string path,out ulong available,out ulong total,out ulong free);}';[UInt64]$a=0;[UInt64]$t=0;[UInt64]$f=0;if(![TcfShareCapacity]::GetDiskFreeSpaceExW('${unc}',[ref]$a,[ref]$t,[ref]$f)){throw (New-Object ComponentModel.Win32Exception([Runtime.InteropServices.Marshal]::GetLastWin32Error()))};@{hostname='${target.host}';volumes=@(@{name='SMB ${target.share} (service-account capacity)';totalBytes=$t;freeBytes=$a;usedBytes=($t-$a)});vpn=$null}|ConvertTo-Json -Depth 5 -Compress`
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from("try {$ProgressPreference='SilentlyContinue';"+script+"} catch {[Console]::Error.WriteLine($_.Exception.Message);exit 1}",'utf16le').toString('base64')],{windowsHide:true,timeout:15000,maxBuffer:65536})
  return JSON.parse(stdout.replace(/^\uFEFF/,''))
}
export function serverCollection({settings,routeOptions,hostname=os.hostname,interfaces=os.networkInterfaces,readRoutes=routes,read=readServer,now=Date.now}) {
  const failures=new Map()
  return async config=>{
    const servers=[],errors=[]
    const table=await readRoutes(),links=interfaces(),options={...routeOptions(),officeLanOnly:true},configured=settings()
    for(const definition of SERVERS){
      const server=definition.id==='tcf-nas'&&!config.devices.some(d=>d.enabled&&d.ip===definition.ip)?{...definition,ip:'192.168.1.129'}:definition;
      if(!config.devices.some(d=>d.enabled&&d.ip===server.ip))continue
      const source=officeSource(server.ip,links,table,options),identity=JSON.stringify(configured[server.id]??null)
      const previous=failures.get(server.id)
      if(previous?.identity===identity&&now()<previous.until){errors.push(`${server.ip}: ${previous.error}`);continue}
      try{
        if(!source)throw Error('Waiting for physical office LAN.')
        const settings=server.id==='tcf-nas'?{...configured[server.id],addresses:['192.168.1.128','192.168.1.129'].filter(ip=>config.devices.some(d=>d.enabled&&d.ip===ip))}:configured[server.id]
        if(settings?.addresses?.some(ip=>officeSource(ip,links,table,options)!==source))throw Error('NAS interfaces require the same physical LAN.')
        const result=await read(server,settings,source)
        const reading=validateReading(result,server.id)
        if(officeSource(server.ip,interfaces(),await readRoutes(),options)!==source)throw Error('Office route changed during read.')
        if(server.id==='tcf-nas'&&settings.transport==='web'&&result.warning)errors.push(result.warning)
        servers.push({...reading,id:server.id,checkedAt:new Date(now()).toISOString()});failures.delete(server.id)
      }catch(error){
        const {auth,message}=readerFailure(error)
        failures.set(server.id,{identity,until:auth?Infinity:now()+60000,error:message});errors.push(`${server.ip}: ${message}`)
      }
    }
    return {servers,errors}
  }
}

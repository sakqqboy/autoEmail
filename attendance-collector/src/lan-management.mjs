import http from 'node:http'
import https from 'node:https'
import {isIPv4} from 'node:net'
import os from 'node:os'
import {officeSource,routes} from './office-lan.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const exec=promisify(execFile)

export async function provisionLan({central,secrets}){
  const value=await central.stored('/lan-configuration')
  if(value?.collectorId!==central.identity()||!/^[a-f0-9]{64}$/.test(value.revision??'')||!Array.isArray(value.readers)||value.readers.length!==2)throw Error('Invalid LAN configuration.')
  const readers={}
  for(const r of value.readers){
    if(!['tcf-nas','vpn'].includes(r?.id)||r.username!==(r.id==='tcf-nas'?'administrator':'tcfadmin')||typeof r.password!=='string'||!r.password||r.password.length>1024||r.password.includes('\0')||readers[r.id]||Object.keys(r).some(k=>!['id','username','password'].includes(k)))throw Error('Invalid LAN configuration.')
    readers[r.id]={transport:'web',username:r.username,password:r.password}
  }
  if(secrets.get('lanRevision')!==value.revision)secrets.setMany({lanReaders:readers,lanRevision:value.revision})
  return value.revision
}

// Read only the approved accounts from this Data Service Windows profile.
// Secrets remain inside the short-lived native reader and never enter logs,
// command-line arguments, telemetry, source files or the central server.
export const credentialBridge=`using System;using System.Runtime.InteropServices;public static class TcfLanCredential{
[StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]public struct C{public UInt32 Flags,Type;public string TargetName,Comment;public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;public UInt32 Size;public IntPtr Blob;public UInt32 Persist,Count;public IntPtr Attributes;public string Alias,User;}
[DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CredReadW(string target,int type,int flags,out IntPtr p);
[DllImport("advapi32.dll")]static extern void CredFree(IntPtr p);
[DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool LogonUserW(string user,string domain,string password,int type,int provider,out IntPtr token);
[DllImport("advapi32.dll",SetLastError=true)]static extern bool ImpersonateLoggedOnUser(IntPtr token);
[DllImport("advapi32.dll",SetLastError=true)]static extern bool RevertToSelf();
[DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr p);
[DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool GetDiskFreeSpaceExW(string path,out ulong available,out ulong total,out ulong free);
static string[] Saved(string[] targets,string expected){foreach(string t in targets)foreach(int type in new int[]{2,1}){IntPtr p;if(!CredReadW(t,type,0,out p))continue;try{C c=(C)Marshal.PtrToStructure(p,typeof(C));string u=c.User??"";if((u.Equals(expected,StringComparison.OrdinalIgnoreCase)||u.EndsWith("\\\\"+expected,StringComparison.OrdinalIgnoreCase))&&c.Size>0&&c.Size<=4096&&c.Size%2==0)return new string[]{u,Marshal.PtrToStringUni(c.Blob,(int)c.Size/2)};}finally{CredFree(p);}}return null;}
public static bool Has(string[] targets,string expected){return Saved(targets,expected)!=null;}
public static ulong[] Capacity(string path,string[] targets,string expected){string[] c=Saved(targets,expected);if(c==null)throw new Exception("Required administrator credential is not saved in this Data Service Windows profile.");IntPtr token=IntPtr.Zero;bool active=false;try{string user=c[0],domain=null;int slash=user.IndexOf('\\\\');if(slash>=0){domain=user.Substring(0,slash);user=user.Substring(slash+1);}if(!LogonUserW(user,domain,c[1],9,3,out token))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());c[1]=null;if(!ImpersonateLoggedOnUser(token))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());active=true;ulong a,t,f;if(!GetDiskFreeSpaceExW(path,out a,out t,out f))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());return new ulong[]{a,t};}finally{c[1]=null;if(active&&!RevertToSelf())Environment.FailFast("Cannot restore Windows identity.");if(token!=IntPtr.Zero)CloseHandle(token);}}
}`
export async function localAccountStatus(run=exec){
  const script=`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';Add-Type -TypeDefinition '${credentialBridge.replaceAll("'","''")}';@{nas=[TcfLanCredential]::Has(@('192.168.1.128','192.168.1.129','tcf-nas'),'administrator');vpn=[TcfLanCredential]::Has(@('192.168.1.253','TCFNAS','tcfbkk.synology.me'),'tcfadmin')}|ConvertTo-Json -Compress`
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:12000,maxBuffer:16384})
  const value=JSON.parse(stdout.replace(/^\uFEFF/,''))
  if(typeof value.nas!=='boolean'||typeof value.vpn!=='boolean')throw Error('Invalid saved account status.')
  return value
}

function target(url,ip){
  const u=new URL(url)
  const port=Number(u.port||(u.protocol==='https:'?443:80))
  if(!['192.168.1.128','192.168.1.129','192.168.1.253'].includes(u.hostname)||(ip&&u.hostname!==ip)||u.username||u.password||!['http:','https:'].includes(u.protocol)||!Number.isInteger(port)||port<1||port>65535||[22,2200].includes(port))throw Error('Web redirect outside the approved device.')
  return u
}
export function dsmRedirectPorts(body){
  if(!/location\.hostname/.test(body)||!/\bport\b/i.test(body))return null
  const valid=v=>Number.isInteger(Number(v))&&Number(v)>0&&Number(v)<=65535&&![22,2200].includes(Number(v))?Number(v):null
  const literal=[...body.matchAll(/\b(\w*port\w*)\s*=\s*["']?(\d{1,5})["']?\s*[;,]/gi)]
  let httpPort,httpsPort
  for(const m of literal){if(/https/i.test(m[1]))httpsPort=valid(m[2]);else if(/http/i.test(m[1]))httpPort=valid(m[2])}
  const ternary=body.match(/\bport\s*=\s*[^;]{0,100}https[^;?]{0,50}\?\s*["']?(\d{1,5})["']?\s*:\s*["']?(\d{1,5})["']?/i)
  if(ternary){httpsPort=valid(ternary[1]);httpPort=valid(ternary[2])}
  const initial=literal.find(m=>m[1].toLowerCase()==='port')
  const secure=body.match(/if\s*\([^)]{0,100}https[^)]{0,100}\)\s*\{?[^}]{0,200}?\bport\s*=\s*["']?(\d{1,5})/i)
  if(initial&&secure){httpPort??=valid((literal.find(m=>m[1].toLowerCase()==='port'&&m[2]!==secure[1])??initial)[2]);httpsPort??=valid(secure[1])}
  if(initial&&!httpPort&&!httpsPort){
    if(/\b(?:protocol|scheme)\s*=\s*["']https:["']/i.test(body))httpsPort=valid(initial[2])
    else httpPort=valid(initial[2])
  }
  return httpPort||httpsPort?{http:httpPort??null,https:httpsPort??null}:null
}
export function requestPage(url,source){
  const u=target(url)
  if(!isIPv4(source))throw Error('Physical LAN source required.')
  return new Promise((resolve,reject)=>{
    // Public login-page discovery only: no cookies, credentials or POST body.
    // Read the certificate identity even when this private device uses its own
    // certificate. Authenticated readers must separately require trusted TLS.
    const req=(u.protocol==='https:'?https:http).get(u,{localAddress:source,agent:false,rejectUnauthorized:false,headers:{Accept:'text/html,application/json'},signal:AbortSignal.timeout(8000)},res=>{
      const chunks=[];let length=0
      res.on('data',chunk=>{length+=chunk.length;if(length>262144){req.destroy(Error('Web response exceeds limit.'));return}chunks.push(chunk)})
      res.on('error',reject)
      const tls=u.protocol==='https:'?{trusted:res.socket.authorized===true,fingerprint:res.socket.getPeerCertificate()?.fingerprint256??null}:null
      res.on('end',()=>resolve({status:res.statusCode,location:res.headers.location,body:Buffer.concat(chunks).toString('utf8'),tls,server:String(res.headers.server??'').slice(0,40)}))
    })
    req.on('error',reject)
  })
}
export async function inspectWeb(source,request=requestPage,start='http://192.168.1.253/'){
  let url=target(start).href
  const ip=target(url).hostname
  for(let n=0;n<4;n++){
    const page=await request(target(url,ip).href,source)
    if([301,302,303,307,308].includes(page.status)&&page.location){url=target(new URL(page.location,url).href,ip).href;continue}
    const ports=dsmRedirectPorts(page.body),chosen=target(url).protocol==='https:'?ports?.https:ports?.http
    if(chosen&&Number(target(url).port||(target(url).protocol==='https:'?443:80))!==chosen){url=target(`${target(url).protocol}//${ip}:${chosen}/`,ip).href;continue}
    // Synology's default web port can return an HTML/JavaScript redirect.
    // Accept literal URLs only; never evaluate any device-supplied script.
    const refresh=page.body.match(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"'<>]+)["']/i)?.[1]
    const literal=page.body.match(/(?:window\.)?location(?:\.href)?\s*=\s*["']((?:https?:\/\/|\/)[^"'<>]+)["']/i)?.[1]??page.body.match(/(?:window\.)?location\.(?:replace|assign)\(\s*["']([^"'<>]+)["']/i)?.[1]
    if(refresh||literal){url=target(new URL((refresh||literal).trim(),url).href,ip).href;continue}
    // Never upload response bodies, cookies, URL queries or authentication data.
    const title=(page.body.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i)?.[1]??'').replace(/<[^>]*>/g,'').replace(/[\r\n\t]+/g,' ').trim().slice(0,120)
    const meta={ip,url:target(url,ip).origin,status:page.status,title,checkedAt:new Date().toISOString(),error:null}
    if(page.tls)meta.tls=page.tls
    if(ip==='192.168.1.253')meta.hint=JSON.stringify({bytes:page.body.length,server:page.server??'',ports,assign:[...page.body.matchAll(/\b\w*port\w*\s*=[^;\r\n<>]{0,100}/gi)].map(m=>m[0]).slice(0,3)}).slice(0,220)
    if(!title){
      const port=page.body.match(/(?:location\.(?:port|href)|redirectPort)\s*=\s*["']?(500[01])["']?/i)?.[1]??(/location|redirect/i.test(page.body)?page.body.match(/\b(500[01])\b/)?.[1]:null)
      if(port){url=target(`${port==='5001'?'https':'http'}://${ip}:${port}/`,ip).href;continue}
    }
    return meta
  }
  throw Error('Web redirect limit reached.')
}
export function webDiagnostics({routeOptions,interfaces=os.networkInterfaces,readRoutes=routes,read=inspectWeb,accounts=localAccountStatus,now=Date.now}){
  let last=-Infinity,result=[]
  return async()=>{
    if(now()-last<60000)return result
    last=now()
    const options={...routeOptions(),officeLanOnly:true}
    const saved=await accounts().catch(()=>({nas:null,vpn:null}))
    result=await Promise.all(['https://192.168.1.128/','https://192.168.1.129/','http://192.168.1.253/'].map(async url=>{
      const ip=target(url).hostname
      try{
        const source=officeSource(ip,interfaces(),await readRoutes(),options)
        if(!source)throw Error('No physical LAN route.')
        const value=await read(source,requestPage,url)
        if(officeSource(ip,interfaces(),await readRoutes(),options)!==source)throw Error('Physical LAN route changed.')
        return {...value,accounts:saved}
      }catch(e){
        const code=/^[A-Z][A-Z0-9_]{1,70}$/.test(e.code??'')?e.code:'WEB_UNVERIFIED'
        return {ip,url:target(url).origin,status:null,title:'',checkedAt:new Date(now()).toISOString(),error:code,accounts:saved}
      }
    }))
    return result
  }
}

import { readFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdir,rename,unlink,writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { ApiError } from '../../common/errors.ts'
import { windowsOfficeConnectionsSuspended, windowsOfficeLockdownMessage } from '../../common/windows-office-lockdown.ts'
import { probeOffice,resolveWindowsConnection,verifyOfficeNasHostKey } from './native.ts'
import {privateIPv4} from './telemetry.ts'
export type DevConnectionMode='dev-office'|'dev-remote'
export interface NetworkConnection {environment:'production'|'development';mode:'production'|DevConnectionMode;interfaceName:string|null;status:'ready'|'unavailable'|'checking';message:string|null}
export interface ConnectionRoute {interfaceName:string|null;ready:boolean;message?:string|null;localAddress?:string}
export type ConnectionResolver=(mode:DevConnectionMode,targetIp:string,fresh?:boolean)=>Promise<ConnectionRoute>
const modeFile=fileURLToPath(new URL('../../../.local/network-connection.json',import.meta.url))
export class NetworkConnections {
 readonly foregroundRoute = new AsyncLocalStorage<DevConnectionMode>()
 readonly development:boolean
 private mode:DevConnectionMode='dev-office'
 private changing=false
 private readonly file:string
 private readonly resolver:ConnectionResolver
 private readonly nativeResolver:ConnectionResolver
 private readonly anchorProbe:typeof probeOffice
 private readonly nasIdentity:(fingerprint:string)=>Promise<boolean>
 private readonly requireSource:boolean
 private readonly cache=new Map<string,{at:number;pending:boolean;value:Promise<ConnectionRoute>}>()
 private readonly evidence=new Map<string,{at:number;pending:boolean;value:Promise<ConnectionRoute>}>()
 private readonly proofs=new Map<string,{at:number;pending:boolean;value:Promise<boolean>}>()
 private readonly active=new Set<Promise<unknown>>()
 revision=0
 constructor(environment:'production'|'development',privateInterface:string,options:{file?:string;resolver?:ConnectionResolver;routeEvidence?:ConnectionResolver;anchorProbe?:typeof probeOffice;nasHostKey?:string;nasIdentity?:(fingerprint:string)=>Promise<boolean>}={}){
  this.development=environment==='development';this.file=options.file??modeFile
  this.nativeResolver=options.routeEvidence??resolveWindowsConnection;this.anchorProbe=options.anchorProbe??probeOffice
  this.requireSource=!options.resolver
  this.nasIdentity=options.nasIdentity??verifyOfficeNasHostKey
  this.resolver=options.resolver??(async(mode,target,fresh)=>{
   const route=await this.effectiveRoute(mode,target,fresh)
   if(!route.ready)return route
   if(mode==='dev-office'&&!options.nasHostKey)return{...route,ready:false,message:'Set the trusted office NAS SSH host-key fingerprint in NETWORK_OFFICE_NAS_HOST_KEY before using Dev Office.'}
   const key=this.revision+'/'+mode+'/'+route.interfaceName+'/'+route.localAddress,old=this.proofs.get(key)
   let proof=old&&(old.pending||!fresh&&Date.now()-old.at<(mode==='dev-office'?30000:5000))?old.value:undefined
   if(!proof){
    proof=mode==='dev-office'?this.nasIdentity(options.nasHostKey!):Promise.all(['192.168.1.50','192.168.1.101','192.168.1.253'].map(async ip=>{
     const path=await this.effectiveRoute(mode,ip)
     return path.ready&&path.interfaceName===route.interfaceName&&(await this.anchorProbe({ip,method:'TCP',port:ip.endsWith('.253')?2200:80},1200)).reachable
    })).then(values=>values.some(Boolean))
    const entry={at:Date.now(),pending:true,value:proof};this.proofs.set(key,entry)
    void proof.finally(()=>{entry.pending=false;entry.at=Date.now()}).catch(()=>undefined)
   }
   return await proof?route:{...route,ready:false,message:mode==='dev-office'?'The NAS host key does not match the trusted office identity, or the NAS could not be reached.':'The office route exists, but the known office printers/NAS could not verify this network.'}
  })
  this.productionInterface=privateInterface
  if(this.development)try{const value=JSON.parse(readFileSync(this.file,'utf8'));if(['dev-office','dev-remote'].includes(value.mode))this.mode=value.mode}catch{/* First use defaults to the office LAN. */}
 }
 private readonly productionInterface:string
 private effectiveRoute(mode:DevConnectionMode,target:string,fresh=false):Promise<ConnectionRoute>{
  const key=mode+'/'+target,old=this.evidence.get(key)
  if(old&&(old.pending||!fresh&&Date.now()-old.at<1000))return old.value
  const value=this.nativeResolver(mode,target,fresh),entry={at:Date.now(),pending:true,value}
  this.evidence.set(key,entry);void value.finally(()=>{entry.pending=false;entry.at=Date.now()}).catch(()=>undefined)
  return value
 }
 private route(target:string,fresh=false):Promise<ConnectionRoute>{
  if(windowsOfficeConnectionsSuspended())return Promise.resolve({interfaceName:null,ready:false,message:windowsOfficeLockdownMessage})
  const mode=this.foregroundRoute.getStore()??this.mode
  const key=mode+'/'+target,old=this.cache.get(key)
  if(old&&(old.pending||!fresh&&Date.now()-old.at<1000))return old.value
  const value=this.resolver(mode,target,fresh).catch(()=>({interfaceName:null,ready:false,message:'The selected office connection could not be verified.'}))
  if(this.cache.size>300)this.cache.clear()
  const entry={at:Date.now(),pending:true,value};this.cache.set(key,entry)
  void value.finally(()=>{entry.pending=false;entry.at=Date.now()}).catch(()=>undefined);return value
 }
 async get():Promise<NetworkConnection>{
  if(!this.development)return{environment:'production',mode:'production',interfaceName:this.productionInterface,status:'ready',message:null}
  if(this.changing)return{environment:'development',mode:this.mode,interfaceName:null,status:'checking',message:'Changing the Development office connection. Waiting for the previous checks to finish.'}
  const route=await this.route('192.168.1.1')
  return{environment:'development',mode:this.mode,interfaceName:route.interfaceName,status:route.ready?'ready':'unavailable',message:route.ready?null:route.message??(this.mode==='dev-remote'?'Connect TCF VPN and its office split route.':'Connect this computer to the verified office LAN.')}
 }
 async assertReady(target='192.168.1.1',fresh=false):Promise<ConnectionRoute>{
  if(!this.development)return{ready:true,interfaceName:this.productionInterface}
  if(fresh){this.cache.clear();this.evidence.clear()}
  if(this.changing)throw new ApiError('DIRECTORY_UNAVAILABLE','The Development connection is changing.')
  const revision=this.revision,route=await this.route(target,fresh)
  const reference=target==='192.168.1.1'?route:await this.route('192.168.1.1')
  if(!reference.ready)throw new ApiError('DIRECTORY_UNAVAILABLE',reference.message??'The selected office connection is unavailable.')
  if(revision!==this.revision||!route.ready||route.interfaceName!==reference.interfaceName)throw new ApiError('DIRECTORY_UNAVAILABLE','The selected office connection is not the effective route to this device.')
  if(fresh&&this.requireSource&&!privateIPv4(route.localAddress))throw new ApiError('DIRECTORY_UNAVAILABLE','Windows did not provide a verified private source address for this device request.')
  return route
 }
 async run<T>(target:string,work:(localAddress?:string)=>Promise<T>):Promise<T>{
  const revision=this.revision,route=await this.assertReady(target,true)
  const task=work(route.localAddress);this.active.add(task)
  try{const value=await task;if(revision!==this.revision)throw new ApiError('DIRECTORY_UNAVAILABLE','The Development connection changed during this device request.');return value}
  finally{this.active.delete(task)}
 }
 async drain():Promise<void>{await Promise.allSettled([...this.active])}
 beginChange():void{if(!this.development)throw ApiError.forbidden('Production connection settings are fixed.');if(this.changing)throw ApiError.conflict('Wait for the current connection change.');this.changing=true;this.revision++;this.cache.clear();this.evidence.clear();this.proofs.clear()}
 cancelChange():void{this.changing=false;this.cache.clear();this.evidence.clear();this.proofs.clear()}
 async finishChange(mode:DevConnectionMode):Promise<void>{
  const temp=this.file+'.'+randomUUID()+'.tmp'
  try{await mkdir(dirname(this.file),{recursive:true});await writeFile(temp,JSON.stringify({mode})+'\n',{flag:'wx',mode:0o600});await rename(temp,this.file);this.mode=mode}
  finally{await unlink(temp).catch(()=>undefined);this.changing=false;this.cache.clear()}
 }
}

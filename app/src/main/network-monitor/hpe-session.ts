import type { HpeState, NetworkDevice } from '../../shared/networkMonitor'
import { HpeError, hpeObject, hpePath, hpeRequest, loginHpe, refreshHpe, type HpeFetch, type HpeTokens } from './hpe-client'
import { hpeDevice } from './hpe-inventory'
import { privateIPv4 } from './telemetry'

interface Dependencies {
  currentOwner():string|null
  load():Promise<string|null>
  save(value:string|null):Promise<void>
  api<T>(path:string,body?:unknown):Promise<T>
  fetcher?:HpeFetch
}
export class HpeSession {
  private tokens:HpeTokens|null=null
  private loaded:Promise<void>|null=null
  private remember=false
  private refreshFlight:Promise<void>|null=null
  private restarting=new Set<number>()
  private state:HpeState={connected:false,email:null,lastSyncAt:null,syncing:false,error:null,devices:[],uplinks:[]}
  constructor(private readonly owner:string,private readonly deps:Dependencies){}
  private active():void {if(this.deps.currentOwner()!==this.owner)throw new HpeError('Please sign in again before using HPE.')}
  private async initialize():Promise<void>{
    this.active()
    this.loaded??=(async()=>{
      try{
        const saved=JSON.parse(await this.deps.load()??'null');this.active()
        if(saved&&typeof saved.email==='string'&&typeof saved.accessToken==='string'&&typeof saved.refreshToken==='string'){
          this.tokens={accessToken:saved.accessToken,refreshToken:saved.refreshToken};this.remember=true
          this.state={...this.state,connected:true,email:saved.email}
        }
      }catch(error){this.active();if(error instanceof HpeError)throw error}
    })()
    await this.loaded;this.active()
  }
  async snapshot():Promise<HpeState>{await this.initialize();return structuredClone(this.state)}
  private async persist():Promise<void>{
    this.active()
    await this.deps.save(this.remember&&this.tokens?JSON.stringify({...this.tokens,email:this.state.email}):null)
    this.active()
  }
  async connect(email:string,password:string,otp:string,remember:boolean):Promise<HpeState>{
    await this.initialize()
    if(this.state.syncing||this.restarting.size)throw new HpeError('Wait for the current HPE operation to finish.')
    this.state.syncing=true
    try{
      const tokens=await loginHpe(email,password,otp,this.deps.fetcher);this.active()
      this.tokens=tokens;this.remember=remember
      this.state={connected:true,email:email.trim(),lastSyncAt:null,syncing:true,error:null,devices:[],uplinks:[]}
      await this.persist()
    }finally{this.state.syncing=false}
    return this.sync()
  }
  private async refresh():Promise<void>{
    this.refreshFlight??=(async()=>{
      if(!this.tokens)throw new HpeError('Connect an HPE account first.')
      const next=await refreshHpe(this.tokens,this.deps.fetcher);this.active();this.tokens=next;await this.persist()
    })().finally(()=>{this.refreshFlight=null})
    await this.refreshFlight
  }
  private async read(path:string):Promise<Record<string,unknown>>{
    this.active();if(!this.tokens)throw new HpeError('Connect an HPE account first.')
    try{const data=await hpeRequest(this.tokens,path,'READ',this.deps.fetcher);this.active();return data}
    catch(error){
      if(!(error instanceof HpeError)||error.status!==401)throw error
      await this.refresh();const data=await hpeRequest(this.tokens!,path,'READ',this.deps.fetcher);this.active();return data
    }
  }
  private list(body:Record<string,unknown>):Record<string,unknown>[] {
    if(!Array.isArray(body.elements))throw new HpeError('HPE returned an invalid inventory list.')
    if(typeof body.totalCount==='number'&&body.totalCount>body.elements.length)throw new HpeError('HPE returned a partial inventory. Use the portal for the remaining devices.')
    return body.elements.map(hpeObject)
  }
  async sync():Promise<HpeState>{
    await this.initialize()
    if(this.state.syncing||!this.tokens)return this.snapshot()
    this.state.syncing=true;this.state.error=null
    try{
      const sites=this.list(await this.read('/api/sites')),devices:HpeState['devices']=[],uplinks:HpeState['uplinks']=[]
      for(const site of sites){
        if(typeof site.id!=='string')continue
        for(const summary of this.list(await this.read(hpePath(site.id)))){
          if(typeof summary.id!=='string')continue
          const raw=await this.read(hpePath(site.id,summary.id)),device=hpeDevice(site,raw)
          if(device)devices.push(device)
          if(privateIPv4(raw.uplinkDeviceIpAddress)&&!raw.uplinkDeviceDeviceId&&!uplinks.some(u=>u.ip===raw.uplinkDeviceIpAddress))
            uplinks.push({ip:raw.uplinkDeviceIpAddress,name:typeof raw.uplinkDeviceName==='string'?raw.uplinkDeviceName:'Reported uplink',mac:typeof raw.uplinkDeviceMacAddress==='string'?raw.uplinkDeviceMacAddress:''})
        }
      }
      if(devices.length>100)throw new HpeError('This desktop supports up to 100 HPE devices. Open the portal for the full inventory.')
      this.active()
      await this.deps.api('/network-monitor/hpe-import',{devices:devices.filter(d=>d.ip).map(d=>({siteId:d.siteId,remoteId:d.id,name:d.name.slice(0,120),kind:d.kind,ip:d.ip,
        configuration:`HPE Instant On · ${d.siteName}\n${d.model} · ${d.serial}\n${d.configuration.map(c=>`${c.label}: ${c.value}`).join('\n')}`.slice(0,6000)}))})
      this.active();this.state={...this.state,connected:true,lastSyncAt:new Date().toISOString(),devices,uplinks,error:null}
    }catch(error){this.active();this.state.error=error instanceof HpeError?error.message:'HPE could not refresh the register. Check the connection and try again.'}
    finally{this.state.syncing=false}
    return this.snapshot()
  }
  async restart(id:number,expectedRowVersion:number):Promise<{message:string}>{
    await this.initialize()
    if(this.restarting.has(id)||this.state.syncing)throw new HpeError('Wait for the current HPE operation to finish.')
    this.restarting.add(id)
    try{
      const rows=await this.deps.api<NetworkDevice[]>('/network-monitor');this.active()
      const row=rows.find(r=>r.id===id)
      if(!row?.enabled||!row.hpeSiteId||!row.hpeRemoteId||row.rowVersion!==expectedRowVersion)throw new HpeError('The device changed or has no HPE binding. Refresh before restarting.')
      const sites=this.list(await this.read('/api/sites')),site=sites.find(s=>s.id===row.hpeSiteId)
      if(!site)throw new HpeError('This HPE account cannot access the device site.')
      const path=hpePath(row.hpeSiteId,row.hpeRemoteId),device=hpeDevice(site,await this.read(path))
      if(!device?.canRestart)throw new HpeError('This HPE account does not have restart permission for this device.')
      if(device.ip!==row.ip||device.kind!==row.kind)throw new HpeError('The HPE IP or type differs from the register. Review the device before restarting.')
      if(device.status!=='up')throw new HpeError('HPE reports the device offline. A remote restart is unavailable until it reconnects.')
      const {requestId}=await this.deps.api<{requestId:string}>(`/network-monitor/devices/${id}/restart-request`,{rowVersion:expectedRowVersion})
      this.active()
      let status:'ACCEPTED'|'FAILED'|'UNKNOWN'='UNKNOWN'
      try{await hpeRequest(this.tokens!,path,'REBOOT',this.deps.fetcher);status='ACCEPTED'}
      catch(error){if(error instanceof HpeError&&error.status>=400&&error.status<500)status='FAILED'}
      // Mutations are never automatically retried: a timeout may have reached the device.
      this.active()
      try{await this.deps.api(`/network-monitor/devices/${id}/restart-result`,{requestId,status})}
      catch{throw new HpeError('The restart outcome could not be recorded. Check HPE before trying again; the command may have been accepted.')}
      this.active()
      if(status==='FAILED')throw new HpeError('HPE rejected the restart request. Check account permissions and the device in the portal.')
      if(status==='UNKNOWN')throw new HpeError('The restart outcome is unknown. Check HPE and device connectivity before trying again. No automatic retry was sent.')
      return {message:`HPE accepted the restart request for ${row.name}. Connectivity checks will show when it returns; acceptance does not confirm completion.`}
    }finally{this.restarting.delete(id)}
  }
}

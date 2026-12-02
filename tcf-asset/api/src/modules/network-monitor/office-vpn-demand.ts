import { createConnection } from 'node:net'
import { ApiError } from '../../common/errors.ts'

export type OfficeVpnControl = (action:'ensure'|'disconnect')=>Promise<void>
const control:OfficeVpnControl=action=>new Promise((resolve,reject)=>{
 const socket=createConnection('/run/tcf-office-vpn-control.sock')
 let reply='',finished=false
 const finish=(ok:boolean)=>{if(finished)return;finished=true;socket.destroy();ok?resolve():reject(new Error('OFFICE_VPN_UNAVAILABLE'))}
 socket.setEncoding('utf8');socket.setTimeout(25_000)
 socket.on('connect',()=>socket.write(JSON.stringify({action})+'\n'))
 socket.on('data',chunk=>{reply+=chunk;if(reply.length>64)finish(false);else if(reply.includes('\n'))finish(reply==='OK\n')})
 socket.on('error',()=>finish(false));socket.on('timeout',()=>finish(false));socket.on('end',()=>finish(false));socket.on('close',()=>finish(false))
})

/** Only explicit user operations may call request(). Timers can only disconnect. */
export class OfficeVpnDemand {
 private flight:Promise<void>|undefined
 private stopping:Promise<void>|undefined
 private timer:ReturnType<typeof setTimeout>|undefined
 private owned=false
 private closed=false
 private readonly control:OfficeVpnControl
 private readonly idleMs:number
 constructor(run:OfficeVpnControl=control,idleMs=180_000){this.control=run;this.idleMs=idleMs}
 request():Promise<void>{
  if(this.closed)return Promise.reject(new ApiError('DIRECTORY_UNAVAILABLE','The office connection is stopping.'))
  if(this.flight)return this.flight
  if(this.timer)clearTimeout(this.timer)
  const work=(async()=>{
   try{
    await this.stopping
    await this.control('ensure');this.owned=true
    if(this.closed){await this.disconnect();return}
    this.timer=setTimeout(()=>{void this.disconnect().catch(()=>undefined)},this.idleMs)
    this.timer.unref()
   }catch{
    await this.disconnect().catch(()=>undefined)
    throw new ApiError('DIRECTORY_UNAVAILABLE','The office VPN could not connect. No automatic retry was made. Check the saved VPN settings before requesting another check.')
   }
  })()
  this.flight=work
  void work.finally(()=>{if(this.flight===work)this.flight=undefined}).catch(()=>undefined)
  return work
 }
 private disconnect():Promise<void>{
  if(this.stopping)return this.stopping
  if(this.timer)clearTimeout(this.timer)
  this.timer=undefined
  if(!this.owned)return Promise.resolve()
  this.owned=false
  const work=this.control('disconnect');this.stopping=work
  void work.finally(()=>{if(this.stopping===work)this.stopping=undefined}).catch(()=>undefined)
  return work
 }
 async close():Promise<void>{
  this.closed=true
  if(this.timer)clearTimeout(this.timer)
  await this.flight?.catch(()=>undefined)
  await this.disconnect()
 }
}

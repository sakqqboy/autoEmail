import {randomUUID} from 'node:crypto'

export interface PresenceIdentity {owner:string;baseUrl:string;token:string;version:string}
interface Lease extends PresenceIdentity {id:string}

/** A process-local session. Tokens stay in main and heartbeats use server time. */
export function createAppPresence(identity:()=>PresenceIdentity|null,request:typeof fetch=fetch){
 let lease:Lease|undefined,timer:ReturnType<typeof setInterval>|undefined,pending=false,generation=0,starting:Promise<void>|undefined
 const send=async(value:Lease,closed=false)=>{
  const response=await request(value.baseUrl+'/chat/presence/sessions'+(closed?'/'+value.id:''),{
   method:closed?'DELETE':'POST',redirect:'error',signal:AbortSignal.timeout(closed?2000:8000),
   headers:{Authorization:'Bearer '+value.token,'X-Client-Version':value.version,'Content-Type':'application/json'},
   ...(closed?{}:{body:JSON.stringify({sessionId:value.id})})
  })
  if(!response.ok)throw new Error('Presence session is unavailable.')
 }
 const heartbeat=async()=>{
  if(pending||!lease)return
  const auth=identity(),current=lease
  if(!auth||auth.owner!==current.owner||auth.baseUrl!==current.baseUrl){await stop();return}
  current.token=auth.token;pending=true
  try{await send(current)}catch{/* Expiry makes an unreachable application offline. */}finally{pending=false}
 }
 const stop=async()=>{
  generation++
  clearInterval(timer);timer=undefined
  const previous=lease;lease=undefined
  if(previous)await send(previous,true).catch(()=>{})
 }
 const start=():Promise<void>=>{
  if(starting)return starting
  starting=(async()=>{
   const auth=identity()
   if(!auth){await stop();return}
   if(lease?.owner===auth.owner&&lease.baseUrl===auth.baseUrl)return
   const revision=++generation,previous=lease;lease=undefined;clearInterval(timer)
   if(previous)await send(previous,true).catch(()=>{})
   if(revision!==generation||identity()?.owner!==auth.owner)return
   lease={...auth,id:randomUUID()}
   timer=setInterval(()=>void heartbeat(),15000);timer.unref()
   await heartbeat()
  })().finally(()=>{starting=undefined})
  return starting
 }
 return {start,stop}
}

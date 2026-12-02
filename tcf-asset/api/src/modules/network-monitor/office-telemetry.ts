import { z } from 'zod'
import type { NetworkLiveState } from './network-monitor.types.ts'
const sample=z.object({at:z.string().datetime({offset:true}),reachable:z.boolean(),latencyMs:z.number().int().min(0).max(10000).nullable(),downloadMbps:z.number().min(0).max(100000).nullable()})
const source=z.object({expectedIp:z.string(),hostname:z.string().nullable(),status:z.enum(['not-enrolled','waiting','online','stale']),lastSeenAt:z.string().datetime({offset:true}).nullable(),lastSampleAt:z.string().datetime({offset:true}).nullable(),error:z.string().nullable()})
const payload=z.object({success:z.literal(true),data:z.object({samples:z.array(sample).max(1000),internetSource:source})})
type Telemetry=Pick<NetworkLiveState,'samples'|'internetSource'>
const nasPayload=z.object({ip:z.literal('192.168.1.253'),hostname:z.string().min(1).max(120),samples:z.array(sample).min(1).max(100)})
export function readNasSnapshot(raw:string,now=Date.now()):Telemetry {
 const source=nasPayload.parse(JSON.parse(raw))
 const rows=source.samples.map(row=>({...row,at:new Date(row.at).toISOString()}))
 if(rows.some((row,i)=>Date.parse(row.at)>now+5000 || i>0&&row.at<=rows[i-1]!.at))throw new Error('Invalid NAS sample time')
 const latest=rows.at(-1)!.at,online=now-Date.parse(latest)<=30000
 return {samples:rows.filter(row=>now-Date.parse(row.at)<=420000),internetSource:{expectedIp:source.ip,hostname:source.hostname,status:online?'online':'stale',lastSeenAt:latest,lastSampleAt:latest,error:online?null:'The office NAS measurements are out of date.'}}
}
/** Per-user measured data only. Credentials are never retained or shared. */
export class OfficeTelemetry {
 private readonly previous=new Map<number,Telemetry>()
 private readonly fetcher:typeof fetch
 constructor(fetcher:typeof fetch=fetch){this.fetcher=fetcher}
 async read(userId:number,bearer:string,clientVersion:string,expectedIp:string):Promise<Telemetry>{
  let denied=false
  try{
   const response=await this.fetcher('https://kpconnext.com/api/v1/network-monitor/live',{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+bearer,'X-Client-Version':clientVersion,Accept:'application/json'},signal:AbortSignal.timeout(8000)})
   denied=response.status===401||response.status===403
   if(!response.ok){await response.body?.cancel().catch(()=>undefined);throw new Error('Office telemetry unavailable')}
   const reader=response.body?.getReader();if(!reader)throw new Error('Missing response')
   const chunks:Uint8Array[]=[];let size=0
   try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>1024*1024)throw new Error('Oversized response');chunks.push(next.value)}}finally{await reader.cancel().catch(()=>undefined)}
   const data=payload.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))).data
   if(data.internetSource.expectedIp!==expectedIp)throw new Error('Unexpected office measurement host')
   const now=Date.now()
   if(data.samples.some(row=>Date.parse(row.at)>now+5000)||[data.internetSource.lastSeenAt,data.internetSource.lastSampleAt].some(at=>at!==null&&Date.parse(at)>now+5000))throw new Error('Invalid measurement timestamp')
   if(data.internetSource.status==='online'&&(!data.internetSource.lastSeenAt||now-Date.parse(data.internetSource.lastSeenAt)>30000))data.internetSource={...data.internetSource,status:'stale',error:'The office collector heartbeat is no longer current.'}
   const value:Telemetry={samples:data.samples,internetSource:data.internetSource}
   if(this.previous.size>=30&&!this.previous.has(userId))this.previous.delete(this.previous.keys().next().value!)
   this.previous.set(userId,value);return value
  }catch{
   const old=this.previous.get(userId)
   return {samples:old?.samples??[],internetSource:{expectedIp,hostname:old?.internetSource.hostname??null,status:'stale',lastSeenAt:old?.internetSource.lastSeenAt??null,lastSampleAt:old?.internetSource.lastSampleAt??null,
    error:denied?'Production IT access or a current TCG session is required to read the office NAS measurements.':'The office NAS measurement service could not be reached. Previous measurements are historical.'}}
  }
 }
}

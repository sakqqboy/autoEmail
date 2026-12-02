import pg from 'pg'

export const ATTENDANCE_CHANNEL='tcf_local_attendance_changed'
export type PresenceSubscription=(listener:()=>void)=>()=>void

/** One bounded LISTEN connection, shared by the Local Home subscribers. */
export function localPresenceEvents(databaseUrl:string) {
 const listeners=new Set<()=>void>()
 let client:pg.Client|undefined,retry:ReturnType<typeof setTimeout>|undefined,closed=false
 const changed=()=>{for(const listener of listeners)listener()}
 const connect=async()=>{
  if(closed||client||!listeners.size)return
  const connection=new pg.Client({connectionString:databaseUrl,connectionTimeoutMillis:5000,application_name:'tcf-local-home-events'})
  client=connection
  const disconnected=()=>{
   if(client!==connection)return
   client=undefined;void connection.end().catch(()=>{})
   if(!closed&&listeners.size)retry=setTimeout(()=>void connect(),2000)
  }
  connection.on('error',disconnected);connection.on('end',disconnected)
  connection.on('notification',event=>{if(event.channel===ATTENDANCE_CHANNEL)changed()})
  try{await connection.connect();await connection.query('LISTEN '+ATTENDANCE_CHANNEL);if(client===connection)changed()}
  catch{disconnected()}
 }
 const subscribe:PresenceSubscription=listener=>{
  listeners.add(listener);void connect()
  return ()=>{
   listeners.delete(listener)
   if(!listeners.size){clearTimeout(retry);const previous=client;client=undefined;void previous?.end().catch(()=>{})}
  }
 }
 return {subscribe,async close(){closed=true;clearTimeout(retry);listeners.clear();const previous=client;client=undefined;await previous?.end().catch(()=>{})}}
}

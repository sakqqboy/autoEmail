import http from 'node:http'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {beforeAll,afterAll,it,expect,vi} from 'vitest'
import {freshDatabase} from '../support/db.ts'
import {person,startServer,type TestServer} from '../support/server.ts'
let server:TestServer,id:number,version=1
const forbidden=vi.fn(async()=>{throw Error('Central device/provider transport must never run')})
const call=(path:string,body?:unknown,token='t-office-it')=>server.call('/network-monitor'+path,{token,...(body?{method:'POST',body}:{})})
const collectorId=randomUUID(),observedAt=new Date().toISOString()
const payload=(at=observedAt,state='UP')=>({protocol:1,collectorId,batchId:randomUUID(),snapshots:[{id:randomUUID(),observedAt:at,devices:[{id,rowVersion:version,ip:'192.168.1.50',checkedAt:at,state,latencyMs:state==='UP'?4:null,error:null}]}]})
const list=async()=>(await call('')).body.data as Array<{id:number;status:string;lastCheckedAt:string}>
beforeAll(async()=>{
 await freshDatabase();server=await startServer({NETWORK_MONITOR_ENABLED:'false'},{networkMonitorDependencies:{routeReady:forbidden,probe:forbidden,discover:forbidden,printer:forbidden,hpeFetch:forbidden,connectionResolver:forbidden,serverReaderTransport:forbidden}})
 server.directory.set([person({tcgUserId:'u-office-it',department:'IT Department'}),person({tcgUserId:'u-office-hr',department:'HR Department'})])
 const r=await call('/devices',{name:'Printer',kind:'PRINTER',ip:'192.168.1.50',method:'TCP',port:80,enabled:true,location:'',configuration:'',intervalSeconds:60});expect(r.status).toBe(200);id=(r.body.data as {id:number}).id
})
afterAll(async()=>{await server?.close()})
it('reads office Internet history without refreshing a measurement on upload or replay',async()=>{
 const at=new Date(Date.now()-1000).toISOString()
 const internet={ip:'192.168.1.17',hostname:'Office-PC',samples:[{at,reachable:true,latencyMs:27,downloadMbps:22.5}]}
 const p={protocol:1,collectorId:randomUUID(),batchId:randomUUID(),snapshots:[{id:randomUUID(),observedAt:at,devices:[],internet}]}
 for(let i=0;i<2;i++)expect((await call('/office-collector/batches',p)).status).toBe(200)
 const historical=structuredClone(p),older=new Date(Date.now()-600000).toISOString()
 historical.collectorId=randomUUID();historical.batchId=randomUUID();historical.snapshots[0]!.internet.samples[0]!.at=older
 expect((await call('/office-collector/batches',historical)).status).toBe(200)
 expect((await call('/live')).body.data).toMatchObject({samples:internet.samples,
  internetSource:{expectedIp:internet.ip,hostname:internet.hostname,status:'online',lastSampleAt:at}})
 expect(forbidden).not.toHaveBeenCalled()
})
it('requires Full IT access to the ingestion protocol',async()=>{expect((await call('/office-collector')).status).toBe(200);expect((await call('/office-collector',undefined,'t-office-hr')).status).toBe(403)})
it('stores measured reachability for an unbound office switch without claiming HPE management',async()=>{
 const created=await call('/devices',{name:'Office switch',kind:'SWITCH',ip:'192.168.1.2',method:'PING',port:null,enabled:true,location:'',configuration:'',intervalSeconds:60})
 const deviceId=(created.body.data as {id:number}).id,at=new Date().toISOString()
 const p={protocol:1,collectorId:randomUUID(),batchId:randomUUID(),snapshots:[{id:randomUUID(),observedAt:at,devices:[{id:deviceId,rowVersion:1,ip:'192.168.1.2',checkedAt:at,state:'UP',latencyMs:20,error:null}]}]}
 expect((await call('/office-collector/batches',p)).status).toBe(200)
 expect((await list()).find(d=>d.id===deviceId)).toMatchObject({status:'UP',lastAgent:'Office collector'})
 const config=(await call('/office-collector')).body.data as {devices:Array<{id:number;hpeSiteId:null}>}
 expect(config.devices.find(d=>d.id===deviceId)?.hpeSiteId).toBeNull()
})
it('accepts local measurements once, replays ACK, and rejects a changed identity atomically',async()=>{
 const p=payload();const first=await call('/office-collector/batches',p);expect(first.status).toBe(200);expect((await call('/office-collector/batches',p)).body.data).toEqual(first.body.data)
 expect((await list()).find(d=>d.id===id)).toMatchObject({status:'UP',lastCheckedAt:observedAt})
 p.snapshots[0]!.devices[0]!.state='DOWN';expect((await call('/office-collector/batches',p)).status).toBe(409)
 expect((await server.db.one('SELECT count(*)::int AS n FROM network_office_snapshots WHERE collector_id=$1',[collectorId]))?.n).toBe(1)
})
it('late batches remain history and cannot replace the latest device state',async()=>{expect((await call('/office-collector/batches',payload(new Date(Date.now()-3600000).toISOString(),'DOWN'))).status).toBe(200);expect((await list()).find(d=>d.id===id)?.status).toBe('UP')})
it('stale inventory versions do not poison ingestion or update the current device',async()=>{version=999;expect((await call('/office-collector/batches',payload(new Date(Date.now()+1000).toISOString(),'DOWN'))).status).toBe(200);version=1;expect((await list()).find(d=>d.id===id)?.status).toBe('UP')})
it('heartbeat never rejuvenates measurements and future timestamps are rejected',async()=>{
 const p=payload(new Date(Date.now()+3600000).toISOString());expect((await call('/office-collector/batches',p)).status).toBe(400)
 expect((await call('/office-collector/heartbeat',{collectorId,observedAt:new Date().toISOString(),pending:0,error:null})).status).toBe(200)
 expect((await list()).find(d=>d.id===id)?.lastCheckedAt).toBe(observedAt)
})
it('refreshes views from stored HPE payloads without central credentials or device I/O',async()=>{
 const at=new Date().toISOString(),p={...payload(at),snapshots:[{id:randomUUID(),observedAt:at,devices:[],hpe:{connected:true,email:'fixture@example.invalid',lastSyncAt:at,syncing:false,error:null,devices:[{siteId:randomUUID(),siteName:'Test',id:'a0:25:d7:00:00:01',name:'AP',kind:'ACCESS_POINT',ip:'192.168.1.4',model:'AP22',mac:'',serial:'',firmware:'',status:'up',health:'',alerts:[],uptimeSeconds:null,clients:0,canRestart:false,configuration:[],radios:[],ports:[]}],uplinks:[]}}]}
 expect((await call('/office-collector/batches',p)).status).toBe(200)
 const rows=(await call('')).body.data as Array<{ip:string;status:string}>;expect(rows.find(d=>d.ip==='192.168.1.4')?.status).toBe('UP')
 await call('/live');await server.networkMonitor.runCycle();server.networkMonitor.start();server.networkMonitor.stop();expect(forbidden).not.toHaveBeenCalled()
})
it('shows radio history by access point and band only on the Internet tab',async()=>{
 const at=new Date().toISOString()
 const source=randomUUID()
 const siteId=randomUUID()
 const device={siteId,siteName:'Test',id:'test-ap',name:'Office AP',kind:'ACCESS_POINT',ip:'192.168.1.4',
  model:'AP22',mac:'',serial:'',firmware:'',status:'up',health:'',alerts:[],uptimeSeconds:null,clients:0,
  canRestart:false,configuration:[],ports:[],radios:[
   {band:'2.4ghz',channel:1,clients:0,utilization:0},
   {band:'5ghz',channel:36,clients:0,utilization:null}
  ]}
 const hpe={connected:true,email:null,lastSyncAt:at,syncing:false,error:null,devices:[device],uplinks:[]}
 const sample=(observedAt:string)=>({protocol:1,collectorId:source,batchId:randomUUID(),
  snapshots:[{id:randomUUID(),observedAt,devices:[],hpe}]})
 const original=sample(at)
 expect((await call('/office-collector/batches',original)).status).toBe(200)
 expect((await call('/office-collector/batches',original)).status).toBe(200)
 expect((await call('/office-collector/batches',sample(new Date(Date.now()+1000).toISOString()))).status).toBe(200)
 const internet=(await call('/live?section=internet')).body.data
 expect(internet).toMatchObject({officeRadioHistory:{accessPoints:[{id:`${siteId}/test-ap`,name:'Office AP',ip:'192.168.1.4',radios:[
  {band:'2.4 GHz',points:[{at,busyPercent:0}]},
  {band:'5 GHz',points:[{at,busyPercent:null}]}
 ]}]}})
 expect((await call('/live?section=devices')).body.data).not.toHaveProperty('officeRadioHistory')
 expect(forbidden).not.toHaveBeenCalled()
})
it('queues office discovery and refuses all obsolete direct operations',async()=>{
 expect((await call('/discovery',{})).status).toBe(200);expect((await call('/office-collector')).body.data).toHaveProperty('discovery.id')
 for(const path of ['/hpe/connect','/hpe/sync','/hpe/disconnect',`/devices/${id}/restart`,`/devices/${id}/check`,`/devices/${id}/proxy`])expect((await call(path,{})).status).toBe(403)
 expect(forbidden).not.toHaveBeenCalled()
})

it('reads just the open Network Monitor section and uses compact inventory for alerts',async()=>{
 const internet=(await call('/live?section=internet')).body.data
 expect(internet).toHaveProperty('internetSource');expect(internet).not.toHaveProperty('hpe');expect(internet).not.toHaveProperty('servers')
 const printer=(await call('/live?section=office')).body.data
 expect(printer).toHaveProperty('printers');expect(printer).not.toHaveProperty('internetSource');expect(printer).not.toHaveProperty('hpe')
 const devices=(await call('/live?section=devices')).body.data
 expect(devices).toHaveProperty('hpe');expect(devices).not.toHaveProperty('internetSource')
 const summary=(await call('?section=summary')).body.data as Array<Record<string,unknown>>
 expect(summary.length).toBeGreaterThan(0);expect(summary[0]).not.toHaveProperty('configuration')
 const office=(await call('?section=office')).body.data as Array<{kind:string}>
 expect(office.some(row=>row.kind==='PRINTER')).toBe(true);expect(office.some(row=>row.kind==='ACCESS_POINT')).toBe(false)
 expect((await call('/live?section=hpe-status')).body.data).not.toHaveProperty('hpe.devices')
 expect((await call('/live?section=invalid')).status).toBe(400)
})

it('delivers an office batch through the DEV forwarder into PostgreSQL and the Internet tab',async()=>{
 const source=new URL('../../../../attendance-collector/scripts/dev-gateway.mjs',import.meta.url)
 const {gatewayHandler}=await import(source.href)
 const relay=http.createServer(gatewayHandler(Number(new URL(server.url).port)))
 relay.listen(0,'127.0.0.1');await once(relay,'listening')
 try{
  const address=relay.address()
  if(!address||typeof address==='string')throw new Error('No test relay address')
  const at=new Date().toISOString(),collector=randomUUID()
  const snapshot={id:randomUUID(),observedAt:at,devices:[],internet:{ip:'192.168.1.44',hostname:'Office-DEV-test',samples:[{at,reachable:true,latencyMs:23,downloadMbps:42}]}}
  const batch={protocol:1,collectorId:collector,batchId:randomUUID(),snapshots:[snapshot]}
  const url='http://127.0.0.1:'+address.port+'/api/v1/network-monitor/office-collector/batches'
  const upload=()=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer t-office-it'},body:JSON.stringify(batch)})
  expect(await (await upload()).json()).toMatchObject({data:{batchId:batch.batchId,received:1}})
  expect((await upload()).status).toBe(200)
  const viewer=await call('/live?section=internet')
  expect(viewer.body.data).toMatchObject({internetSource:{hostname:'Office-DEV-test',lastSampleAt:at},samples:snapshot.internet.samples})
  expect(viewer.body.data).not.toHaveProperty('hpe')
 }finally{relay.closeAllConnections();await new Promise<void>(resolve=>relay.close(()=>resolve()))}
})

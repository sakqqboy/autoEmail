/** Real installed desktop + real central API/TEST DB. Hardware/providers are injected. */
import assert from 'node:assert/strict'
import { createServer as createHttpServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { freshDatabase } from '../test/support/db.ts'
import { person,startServer } from '../test/support/server.ts'
import type { NetworkDeviceInput } from '../src/modules/network-monitor/network-monitor.types.ts'

const database=new URL(process.env['TEST_DATABASE_URL_MIGRATE']??'')
assert.ok(['127.0.0.1','localhost','::1'].includes(database.hostname)&&/test/i.test(database.pathname),'This smoke may reset only the local TEST database.')
await freshDatabase()
const checkSmoke=process.env['MONITOR_CHECK_SMOKE']==='1'
let recovered=false,rebootCalls=0,checkPath=true,officePath=true
let attentionMode='normal',signalQuality='good'
const printerReading=(ip:string)=>({ip,checkedAt:new Date().toISOString(),model:'Apeos C4570',status:'READY',alerts:[],error:null,
 toner:[{colour:'K',percent:attentionMode==='toner'||attentionMode==='paper'?1:6,state:'READY'},{colour:'C',percent:82,state:'READY'}],
 trays:[{name:'Tray 1',size:'A4',percent:0,state:'EMPTY'},
  {name:'Tray 2',size:'A4',percent:attentionMode==='paper'?0:attentionMode==='unknown'?null:25,state:attentionMode==='paper'?'EMPTY':attentionMode==='unknown'?'UNKNOWN':'READY'},
  {name:'Tray 3',size:'A3',percent:50,state:'READY'}]})
const siteId='a9e42f21-91c9-4f82-a316-e5770ac76eab',remoteId='a0:25:d7:00:00:01'
const vault=join(mkdtempSync(join(tmpdir(),'tcf-network-central-vault-')),'key')
const json=(value:unknown):Response=>new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}})
const server=await startServer({NETWORK_MONITOR_ENABLED:'true',NETWORK_MONITOR_INTERFACE:'fixture-office-vpn',NETWORK_INTERNET_COLLECTOR_IP:'192.168.1.253',CONFIG_SECRET_KEY_FILE:vault},{
 networkMonitorDependencies:{
  routeReady:async()=>officePath,
  iapfProbeSource:async()=>{if(!checkPath)throw Error('IAPF fixture unavailable');return '192.168.10.20'},
  probe:async job=>{if(checkSmoke)await new Promise(done=>setTimeout(done,400));const reachable=job.ip!=='192.168.1.210'||recovered;return{reachable,latencyMs:reachable?7:null,error:reachable?null:'REFUSED'}},
  discover:async()=>({scannedAt:new Date().toISOString(),ranges:['192.168.1.0/24'],devices:[],error:null}),
  printer:async ip=>printerReading(ip),
  hpeFetch:async(url,options)=>{
   const target=new URL(String(url))
   if(target.origin==='https://sso.arubainstanton.com'){
    if(target.pathname.includes('/mfa/'))return json({access_token:'fixture-session'})
    if(target.pathname.includes('authorization.oauth2'))return new Response(null,{status:302,headers:{location:`https://portal.instant-on.hpe.com?code=fixture-code&state=${target.searchParams.get('state')}`}})
    return json({access_token:'fixture-access',refresh_token:'fixture-refresh'})
   }
   assert.equal(target.origin,'https://portal.instant-on.hpe.com','Unexpected provider origin')
   if(options?.method==='POST'){assert.equal(target.search,'?action=reboot');rebootCalls++;return json({})}
   if(target.pathname==='/api/sites')return json({elements:[{id:siteId,name:'Fixture office',userPermissions:['inventory_execute_reboot']}]})
   if(target.pathname.endsWith('/inventory'))return json({elements:[{id:remoteId}]})
   assert.equal(decodeURIComponent(target.pathname),`/api/sites/${siteId}/inventory/${remoteId}`)
   return json({id:remoteId,name:'Fixture HPE AP',deviceType:'accessPoint',ipAddress:'192.168.1.4',model:'AP-505',status:'up',serialNumber:'FIXTURE',
    macAddress:remoteId,deviceSoftwareVersion:'fixture-1.0',ipAssignmentScheme:'DHCP',subnetMask:'255.255.255.0',defaultGateway:'192.168.1.1',
    primaryDns:'192.168.1.1',uptimeInSeconds:12345,uplinkSummary:{signalQuality,snrInDb:signalQuality==='good'?35:12},radios:[{band:'5 GHz',channel:36,wirelessClientsCount:3,utilizationPercent:12}]})
  }
 },
 networkManagementTransport:async request=>{
  assert.match(request.url.hostname,/^192\.168\.1\./)
  if(request.url.pathname==='/fixture.js')return{status:200,headers:{'content-type':'application/javascript'},body:Buffer.from('window.fixtureManagement=true;')}
  return{status:200,headers:{'content-type':'text/html; charset=utf-8','set-cookie':[`vendor-session=fixture; Domain=${request.url.hostname}; Path=/; Secure; HttpOnly; SameSite=None`]},
   body:Buffer.from(`<html><body><h1>Fixture management</h1><script src="${request.url.origin}/fixture.js"></script></body></html>`)}
 }
})
server.directory.set([
 person({tcgUserId:'u-smoke-network',employeeCode:'TH9999',displayName:'IT Monitor Test',department:'IT Department'}),
 person({tcgUserId:'u-smoke-hr',employeeCode:'TH5002',displayName:'HR Administrator Test',department:'HR Department'})
])
const post=async(path:string,body:unknown,token='t-smoke-network')=>{
 const response=await server.call(path,{token,method:'POST',body})
 assert.equal(response.status,200,`Fixture POST ${path}: ${JSON.stringify(response.body.error)}`)
 return response.body.data
}
let writer:ReturnType<typeof setInterval>|undefined
let mode:'online'|'hold'|'stale'='online'
let sequence=0,lastWrite=0,writePending=Promise.resolve()
let proxy:ReturnType<typeof createHttpServer>|undefined
try{
 const base={location:'Isolated central smoke fixture',configuration:'Fixture only; no credentials.',enabled:true,intervalSeconds:30}
 const devices:NetworkDeviceInput[]=[
  {...base,name:'Local closed service',kind:'SERVER',ip:'192.168.1.210',method:'TCP',port:9100},
  {...base,name:'Local Ping router',kind:'ROUTER',ip:'192.168.1.1',method:'PING',port:null},
  {...base,name:'Local finger scanner',kind:'FINGER_SCANNER',ip:'192.168.1.163',method:'TCP',port:4370},
  {...base,name:'Local access point',kind:'ACCESS_POINT',ip:'192.168.1.4',method:'PING',port:null},
  {...base,name:'Local network switch',kind:'SWITCH',ip:'192.168.1.2',method:'PING',port:null}
 ]
 for(const [index,device]of devices.entries())assert.equal((await post('/network-monitor/devices',device)as{id:number}).id,index+1)
 // Prevent first-live default seeding from changing the explicitly asserted IDs.
 await server.db.transaction({userId:null},client=>client.query(`UPDATE network_monitor_runtime SET discovery=$1::jsonb WHERE id=1`,[
  JSON.stringify({scannedAt:new Date().toISOString(),ranges:['192.168.1.0/24'],devices:[],error:null})
 ]))
 await server.networkMonitor.runCycle()
 await server.db.transaction({userId:null},client=>client.query('UPDATE network_devices SET next_check_at=now()'))
 await server.networkMonitor.runCycle()
 const inventory=(await server.call('/network-monitor',{token:'t-smoke-network'})).body.data as Array<{id:number;status:string}>
 assert.equal(inventory.find(device=>device.id===1)?.status,'DOWN','Two real central cycles must derive the outage')
 assert.equal(inventory.filter(device=>device.status==='UP').length,4)
 if(checkSmoke)for(const device of [
  {...base,name:'IAPF finger scanner',kind:'FINGER_SCANNER',ip:'192.168.10.10',method:'TCP',port:5005},
  {...base,name:'Other device',kind:'OTHER',ip:'192.168.1.230',method:'PING',port:null},
  {...base,name:'Printer',kind:'PRINTER',ip:'192.168.1.50',method:'TCP',port:80}
 ])await post('/network-monitor/devices',device)
 const issued=await post('/network-monitor/collectors/enrollment',{})as{enrollmentToken:string;expectedIp:string}
 assert.equal(issued.expectedIp,'192.168.1.253')
 const collector=await post('/network-monitor/collectors/enroll',{enrollmentToken:issued.enrollmentToken,deviceIp:issued.expectedIp,hostname:'Fixture Office NAS'})as{collectorId:string;token:string}
 server.directory.reject(collector.token,'unauthorized')
 const ingest=(force=false):Promise<void>=>{
  const work=writePending.then(async()=>{
   if(!force&&(mode!=='online'||Date.now()-lastWrite<3000))return
   // Fixture time travel only: production collectors cannot edit server time
   // or bypass its throttle. Samples still pass the real ingestion route.
   if(force)await server.db.transaction({userId:null},client=>client.query(`UPDATE network_collectors SET last_seen_at=now()-interval '3 seconds' WHERE id=$1`,[collector.collectorId]))
   sequence++
   await post('/network-monitor/collectors/samples',{sequence,deviceIp:'192.168.1.253',sample:{reachable:true,latencyMs:18+(sequence%7),downloadMbps:85.25}},collector.token)
   lastWrite=Date.now()
  })
  writePending=work.catch(()=>undefined)
  return work
 }
 for(let index=0;index<60;index++)await ingest(true)
 await server.db.transaction({userId:null},client=>client.query(`UPDATE network_internet_samples SET at=now()-make_interval(secs=>((60-sequence)*5)::int) WHERE collector_id=$1`,[collector.collectorId]))
 server.networkMonitor.start()
 writer=setInterval(()=>{void ingest().catch(error=>console.error('Fixture collector failed:',error instanceof Error?error.message:'unknown error'))},5000)
 writer.unref()
 proxy=createHttpServer(async(request,response)=>{
  try{
   const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk))
   const body=Buffer.concat(chunks)
   if(request.method==='POST'&&request.url==='/smoke/attention'){
    const input=JSON.parse(body.toString())as{printer?:string;signal?:string}
    if(input.printer){assert.ok(['normal','toner','paper','unknown'].includes(input.printer));attentionMode=input.printer
     await server.db.transaction({userId:null},client=>client.query('UPDATE network_printer_readings SET reading=$1::jsonb,checked_at=now() WHERE device_id=10',[JSON.stringify(printerReading('192.168.1.50'))]))}
    if(input.signal){assert.ok(['good','fair','poor'].includes(input.signal));signalQuality=input.signal;await post('/network-monitor/hpe/sync',{})}
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({attentionMode,signalQuality}));return
   }
   if(checkSmoke&&request.method==='POST'&&request.url==='/smoke/check-path'){
    const value=JSON.parse(body.toString());checkPath=value.iapf!==false;officePath=value.tcf!==false
    response.writeHead(200,{'Content-Type':'application/json'}).end('{}');return
   }
   if(request.url==='/smoke/restarts'){
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(await server.db.query('SELECT status FROM network_device_actions ORDER BY requested_at')));return
   }
   if(request.url==='/smoke/provider'){response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({rebootCalls}));return}
   if(request.method==='POST'&&request.url==='/smoke/recover'){
    recovered=true
    await server.db.transaction({userId:null},client=>client.query('UPDATE network_devices SET next_check_at=now() WHERE id=1'))
    await server.networkMonitor.runCycle()
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({recovered:true}));return
   }
   if(request.method==='POST'&&request.url==='/smoke/signal'){
    const input=JSON.parse(body.toString())as{state:string}
    assert.ok(['hold','stale','online'].includes(input.state),'Unknown fixture signal state')
    mode=input.state as typeof mode
    await writePending
    if(mode==='stale')await server.db.transaction({userId:null},client=>client.query(`UPDATE network_collectors SET last_seen_at=now()-interval '45 seconds' WHERE id=$1`,[collector.collectorId]))
    if(mode==='online')await ingest(true)
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({state:mode}));return
   }
   if(request.url==='/api/auth/login'){
    const input=JSON.parse(body.toString())as{username:string;password:string}
    if(!['MONITOR','HR-SMOKE'].includes(input.username)||input.password!=='local-smoke-only'){response.writeHead(401).end();return}
    const hr=input.username==='HR-SMOKE'
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({token:hr?'t-smoke-hr':'t-smoke-network',user:{id:hr?'u-smoke-hr':'u-smoke-network',eid:hr?'TH5002':'TH9999',
     name:hr?'HR Administrator Test':'IT Monitor Test',role:hr?'Super Admin':'Staff',department:hr?'HR':'IT',designation:'Staff',status:'Active',email:'fixture@example.invalid'}}));return
   }
   if(request.url?.startsWith('/api/v1/')){
    const headers=Object.fromEntries(Object.entries(request.headers).flatMap(([name,value])=>typeof value==='string'&&!['host','connection','content-length'].includes(name)?[[name,value]]:[]))
    const upstream=await fetch(`${server.url}${request.url}`,{method:request.method!,headers,...(body.length?{body}:{})})
    response.writeHead(upstream.status,Object.fromEntries([...upstream.headers].filter(([key])=>!['transfer-encoding','content-encoding','content-length'].includes(key))))
    response.end(Buffer.from(await upstream.arrayBuffer()));return
   }
   response.writeHead(404).end()
  }catch(error){console.error('Fixture proxy error:',error instanceof Error?error.message:'unknown error');response.writeHead(500).end('Central fixture request failed.')}
 })
 await new Promise<void>(done=>proxy!.listen(0,'127.0.0.1',done))
 const fixtureUrl=`http://127.0.0.1:${(proxy.address()as{port:number}).port}`
 const env:NodeJS.ProcessEnv={...process.env,TCF_CONNECT_LOCAL_PROFILE:'1',TCG_WORKSPACE_API_URL:fixtureUrl,TCF_CONNECT_API_URL:`${fixtureUrl}/api/v1`,
  MONITOR_SMOKE_URL:fixtureUrl,MONITOR_SMOKE_IP:'192.168.1.50',MONITOR_SMOKE_PORT:'9100',MONITOR_SMOKE_HPE_IP:'192.168.1.4'}
 delete env['ELECTRON_RUN_AS_NODE']
 const child=spawn(resolve('../../app/node_modules/electron/dist/electron.exe'),[resolve(checkSmoke?'../../app/scripts/smoke-network-check.cjs':'../../app/scripts/smoke-network-monitor.cjs')],{env,windowsHide:true,stdio:'inherit',cwd:resolve('../../app')})
 process.exitCode=await new Promise<number>((done,reject)=>{child.once('error',reject);child.once('exit',code=>done(code??1))})
}finally{
 if(writer)clearInterval(writer)
 await writePending
 server.networkMonitor.stop()
 if(proxy){proxy.closeAllConnections();await new Promise<void>(done=>proxy!.close(()=>done()))}
 await server.close()
}

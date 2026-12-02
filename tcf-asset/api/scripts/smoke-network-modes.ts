import { createSecretVault } from '../src/common/secret-vault.ts'
import { recordStorageReading } from '../src/modules/network-monitor/storage-history.ts'
/** Installed Local UI + real TEST API/DB; office routes and NAS transport are fixtures. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { freshDatabase } from '../test/support/db.ts'
import { person,startServer } from '../test/support/server.ts'

for(const key of ['TEST_DATABASE_URL','TEST_DATABASE_URL_MIGRATE']){
 const database=new URL(process.env[key]??'')
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(database.hostname)&&database.port==='5440'&&database.pathname==='/tcf_asset_test','Reset only localhost:5440/tcf_asset_test.')
}
await freshDatabase()
const temporary=mkdtempSync(join(tmpdir(),'tcf-dev-network-modes-'))
const fixtureVault = createSecretVault(join(temporary, 'vault'))
writeFileSync(join(temporary, 'office-vpn.sealed'), JSON.stringify({
 credential: await fixtureVault.seal('smoke-vpn-credential'), psk: await fixtureVault.seal('smoke-ipsec-key')
}))
const connectionFile=join(temporary,'connection.json')
const readersFile=join(temporary,'readers.json'),reader={username:'fixture',port:22,keyFile:join(temporary,'key'),knownHostsFile:join(temporary,'known_hosts')}
writeFileSync(readersFile,JSON.stringify({'tcf-server':reader,'tcf-nas':reader,vpn:reader}))
let pathReady=true,nasReady=true,telemetryReads=0,connectionStartupFailures=0
const checkedRoutes:Array<{mode:string;ip:string}>=[]
const server=await startServer({NODE_ENV:'development',NETWORK_SERVER_READERS_FILE:readersFile,LOG_LEVEL:'error',NETWORK_MONITOR_ENABLED:'true',CONFIG_SECRET_KEY_FILE:join(temporary,'vault')},{networkMonitorDependencies:{
 connectionFile,
 serverReaderTransport:async ip=>JSON.stringify({hostname:ip.endsWith('.253')?'Fixture VPN':'Fixture Server',
  volumes:ip.endsWith('.253')?[]:[ip.endsWith('.10')
   ?{name:'C:',totalBytes:2e12,freeBytes:8e11,usedBytes:1.2e12}
   :{name:'/volume1',totalBytes:1e12,freeBytes:4e11,usedBytes:6e11}],
  vpn:ip.endsWith('.253')?{ready:true,activeConnections:3,protocols:['L2TP/IPsec']}:null}),
 connectionResolver:async(mode,targetIp)=>{
  checkedRoutes.push({mode,ip:targetIp})
  return {interfaceName:mode==='dev-remote'?'TCF VPN':'Fixture office LAN',ready:pathReady,message:pathReady?null:'The selected office route is unavailable.'}
 },
 officeTelemetryFetch:async(input,options)=>{
  assert.equal(String(input),'https://kpconnext.com/api/v1/network-monitor/live')
  assert.equal(options?.method,'GET');assert.equal(options?.redirect,'error')
  assert.equal(new Headers(options?.headers).get('authorization'),'Bearer t-modes-it')
  telemetryReads++
  if(!nasReady)throw Error('Fixture NAS upstream unavailable')
  const now=Date.now()
  return new Response(JSON.stringify({success:true,data:{
   samples:Array.from({length:61},(_,index)=>({at:new Date(now-(60-index)*5000).toISOString(),reachable:true,latencyMs:20+index%10,downloadMbps:index%12===0?62.75:null})),
   internetSource:{expectedIp:'192.168.1.253',hostname:'Fixture NAS',status:'online',lastSeenAt:new Date(now).toISOString(),lastSampleAt:new Date(now).toISOString(),error:null}
  }}),{status:200,headers:{'Content-Type':'application/json'}})
 },
 probe:async()=>({reachable:true,latencyMs:5,error:null}),
 discover:async()=>({scannedAt:new Date().toISOString(),ranges:['192.168.1.0/24'],devices:[],error:null}),
 printer:async ip=>({ip,checkedAt:new Date().toISOString(),model:'Fixture printer',status:'READY',alerts:[],error:null,toner:[{colour:'K',percent:50,state:'READY'}],trays:[]})
}})
server.directory.set([person({tcgUserId:'u-modes-it',employeeCode:'TH9998',displayName:'Dev Connection Test',department:'IT Department'})])
let proxy:ReturnType<typeof createServer>|undefined
try {
 await recordStorageReading(server.db,{id:'tcf-server',hostname:'Fixture Server',status:'ready',error:null,vpn:null,
  checkedAt:new Date(Date.now()-2*86_400_000).toISOString(),volumes:[{name:'C:',totalBytes:2e12,freeBytes:8.4e11,usedBytes:1.16e12}]})
 const device=await server.call('/network-monitor/devices',{token:'t-modes-it',method:'POST',body:{name:'Office printer',kind:'PRINTER',ip:'192.168.1.50',method:'TCP',port:80,location:'TEST only',configuration:'',enabled:true,intervalSeconds:30}})
 assert.equal(device.status,200)
 await server.db.transaction({userId:null},client=>client.query('UPDATE network_monitor_runtime SET discovery=$1::jsonb WHERE id=1',[JSON.stringify({scannedAt:new Date().toISOString(),ranges:['192.168.1.0/24'],devices:[],error:null})]))
 await server.networkMonitor.runCycle();server.networkMonitor.start()
 proxy=createServer(async(request,response)=>{
  try {
   const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk))
   const body=Buffer.concat(chunks)
   if(request.url==='/smoke/state'&&request.method==='POST'){
    const input=JSON.parse(body.toString())as{pathReady?:boolean;nasReady?:boolean}
    if(typeof input.pathReady==='boolean')pathReady=input.pathReady
    if(typeof input.nasReady==='boolean')nasReady=input.nasReady
    await server.db.transaction({userId:null},client=>client.query('UPDATE network_devices SET next_check_at=now()'))
    await server.networkMonitor.runCycle()
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({pathReady,nasReady}));return
   }
   if(request.url==='/smoke/evidence'){
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({telemetryReads,connectionStartupFailures,checkedRoutes,persistedMode:JSON.parse(readFileSync(connectionFile,'utf8')),
     localInternetSamples:await server.db.one('SELECT count(*)::int AS count FROM network_internet_samples'),realHardwareCommands:0}));return
   }
   if(request.url==='/api/auth/login'){
    const input=JSON.parse(body.toString())as{username:string;password:string}
    if(input.username!=='DEV-MODES'||input.password!=='local-smoke-only'){response.writeHead(401).end();return}
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({token:'t-modes-it',user:{id:'u-modes-it',eid:'TH9998',name:'Dev Connection Test',role:'Staff',department:'IT',designation:'Staff',status:'Active',email:'fixture@example.invalid'}}));return
   }
   if(request.url==='/api/v1/network-monitor/connection'&&request.method==='GET'&&connectionStartupFailures===0){
    connectionStartupFailures++
    response.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({success:false,error:{code:'DIRECTORY_UNAVAILABLE',message:'Fixture API startup is not ready.'}}));return
   }
   if(request.url?.startsWith('/api/v1/')){
    const headers=Object.fromEntries(Object.entries(request.headers).flatMap(([name,value])=>typeof value==='string'&&!['host','connection','content-length'].includes(name)?[[name,value]]:[]))
    const upstream=await fetch(`${server.url}${request.url}`,{method:request.method!,headers,...(body.length?{body}:{})})
    response.writeHead(upstream.status,Object.fromEntries([...upstream.headers].filter(([key])=>!['transfer-encoding','content-encoding','content-length'].includes(key))))
    response.end(Buffer.from(await upstream.arrayBuffer()));return
   }
   response.writeHead(404).end()
  }catch(error){console.error('Dev mode fixture failed:',error instanceof Error?error.message:'unknown');response.writeHead(500).end()}
 })
 await new Promise<void>(done=>proxy!.listen(0,'127.0.0.1',done))
 const fixtureUrl=`http://127.0.0.1:${(proxy.address()as{port:number}).port}`
 const env:NodeJS.ProcessEnv={...process.env,TCF_CONNECT_LOCAL_PROFILE:'1',TCG_WORKSPACE_API_URL:fixtureUrl,TCF_CONNECT_API_URL:'http://127.0.0.1:9060/api/v1',NETWORK_MODES_SMOKE_URL:fixtureUrl}
 delete env.ELECTRON_RUN_AS_NODE
 const child=spawn(resolve('../../app/node_modules/electron/dist/electron.exe'),[resolve('../../app/scripts/smoke-network-modes.cjs')],{env,windowsHide:true,stdio:'inherit',cwd:resolve('../../app')})
 process.exitCode=await new Promise<number>((done,reject)=>{child.once('error',reject);child.once('exit',code=>done(code??1))})
} finally {
 server.networkMonitor.stop()
 if(proxy){proxy.closeAllConnections();await new Promise<void>(done=>proxy!.close(()=>done()))}
 await server.close()
}

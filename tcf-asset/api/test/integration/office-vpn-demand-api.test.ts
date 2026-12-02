import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll,beforeAll,describe,expect,it} from 'vitest'
import {freshDatabase} from '../support/db.ts'
import {person,startServer,type TestServer} from '../support/server.ts'
let server:TestServer,route=false,reject=false
const actions:string[]=[],ssh:string[]=[]
const token='t-demand-it'
const post=(path:string,body:unknown={},who=token)=>server.call(path,{method:'POST',token:who,body})
beforeAll(async()=>{
 await freshDatabase()
 const folder=mkdtempSync(join(tmpdir(),'tcf-demand-api-')),file=join(folder,'readers.json')
 writeFileSync(file,JSON.stringify({vpn:{username:'fixture-reader',port:2200,keyFile:join(folder,'key'),knownHostsFile:join(folder,'hosts')}}))
 server=await startServer({NETWORK_MONITOR_ENABLED:'true',NETWORK_OFFICE_VPN_ON_DEMAND:'true',NETWORK_SERVER_READERS_FILE:file},{networkMonitorDependencies:{
  routeReady:async()=>route,
  officeVpnControl:async action=>{actions.push(action);if(action==='ensure'&&reject)throw Error('PRIVATE CREDENTIAL');route=action==='ensure'},
  probe:async()=>({reachable:true,latencyMs:1,error:null}),iapfProbeSource:async()=>'192.168.10.20',
  serverReaderTransport:async ip=>{ssh.push(ip);return JSON.stringify({hostname:'Fixture',volumes:[],vpn:{ready:true,activeConnections:1,protocols:['L2TP/IPsec']}})},
  discover:async()=>({scannedAt:new Date().toISOString(),ranges:[],devices:[],error:null}),
  printer:async ip=>({ip,checkedAt:new Date().toISOString(),model:null,status:null,alerts:[],error:null,toner:[],trays:[]})
 }})
 server.directory.set([person({tcgUserId:'u-demand-it',department:'IT Department'}),person({tcgUserId:'u-demand-hr',department:'HR Department'})])
})
afterAll(async()=>{server?.networkMonitor.stop();await server?.close()})
describe('On-demand office connections through authorized APIs',()=>{
 it('never dials or reads SSH from snapshots or worker cycles, even with an existing office route',async()=>{
  for(const ready of [false,true]){
   route=ready
   for(let i=0;i<3;i++){
    expect((await server.call('/network-monitor/live',{token})).status).toBe(200)
    await server.networkMonitor.runCycle()
   }
  }
  expect(actions).toEqual([]);expect(ssh).toEqual([])
  expect(await server.db.one('SELECT discovery_requested_at FROM network_monitor_runtime WHERE id=1')).toEqual({discovery_requested_at:null})
 })
 it('opens once for an authorized explicit server check and never reads unrelated servers',async()=>{
  route=false
  const row=await server.db.one<{id:number}>("SELECT id::int FROM network_devices WHERE ip='192.168.1.253'")
  expect((await post(`/network-monitor/devices/${row!.id}/check`,{},'t-demand-hr')).status).toBe(403)
  expect(actions).toEqual([])
  const result=await post(`/network-monitor/devices/${row!.id}/check`)
  expect(result.status,JSON.stringify(result.body)).toBe(200)
  expect(actions).toEqual(['ensure']);expect(ssh).toEqual(['192.168.1.253'])
  await server.networkMonitor.runCycle();await server.call('/network-monitor/live',{token})
  expect(actions).toEqual(['ensure']);expect(ssh).toEqual(['192.168.1.253'])
 })
 it('does not reconnect from background traffic after a manual connection fails',async()=>{
  reject=true;route=false
  const before=actions.filter(action=>action==='ensure').length
  const result=await post('/network-monitor/discovery')
  expect(result.status).toBe(503);expect(JSON.stringify(result.body)).not.toContain('PRIVATE')
  for(let i=0;i<20;i++){await server.networkMonitor.runCycle();await server.call('/network-monitor/live',{token})}
  expect(actions.filter(action=>action==='ensure')).toHaveLength(before+1)
  reject=false
 })
 it('keeps IAPF independent of the TCF VPN',async()=>{
  const created=await post('/network-monitor/devices',{name:'IAPF',kind:'FINGER_SCANNER',ip:'192.168.10.10',method:'TCP',port:5005,location:'Fixture',configuration:'',enabled:true,intervalSeconds:60})
  expect(created.status).toBe(200)
  const before=actions.length
  expect((await post(`/network-monitor/devices/${(created.body.data as {id:number}).id}/check`)).status).toBe(200)
  expect(actions).toHaveLength(before)
 })
})

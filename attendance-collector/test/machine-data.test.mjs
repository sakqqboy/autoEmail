import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AttendanceArchive } from '../src/attendance-archive.mjs'
import { MachineCentral } from '../src/machine-central.mjs'
import { serverCollection,validateReading,readerFailure,readServer } from '../src/server-collection.mjs'
import { networkCollection,probe } from '../src/network-native.mjs'
import { EventEmitter } from 'node:events'
import { Runner } from '../src/runner.mjs'
import { Queue } from '../src/queue.mjs'
const scan={id:'1',terminal:'tcf',deviceUserId:'0007',recordTime:'2025-01-01T01:00:00Z',status:1,punch:0}
test('LAN reader uses existing SMB shares even when obsolete SSH settings remain',async()=>{
 for(const server of [{id:'tcf-server',ip:'192.168.1.10'},{id:'tcf-nas',ip:'192.168.1.128'},{id:'tcf-nas',ip:'192.168.1.129'}]){
  let calls=0;const value=await readServer(server,{transport:'ssh'},'192.168.1.77',async(binary,args)=>{
   calls++;assert.equal(binary,'powershell.exe');const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
   assert(script.includes('GetDiskFreeSpaceExW'));assert(!script.includes('GetHostAddresses'));assert(script.includes(server.ip));assert(!script.includes('ssh'));assert(!script.includes('New-SmbMapping'));
   assert(script.includes(server.id==='tcf-server'?'EasyPayroll':'IT'));return {stdout:'{"hostname":"internal"}'}
  });assert.equal(calls,1);assert.equal(value.hostname,'internal')
 }
 let calls=0;await assert.rejects(readServer({id:'vpn',ip:'192.168.1.253'},{transport:'ssh'},'192.168.1.40',async()=>{calls++}),/not configured/);assert.equal(calls,0)
 await assert.rejects(readServer({id:'tcf-server',ip:'8.8.8.8'},{transport:'cim'},'192.168.1.40',async()=>{calls++}),/Unregistered/);assert.equal(calls,0)
})

test('reader diagnostics preserve actionable failures without paths, credentials or raw JSON',()=>{
 assert.match(readerFailure(new SyntaxError('unexpected confidential output')).message,/invalid JSON/)
 assert.equal(readerFailure({stderr:'',message:'spawn ssh ENOENT',code:'ENOENT'}).message,'Windows reader unavailable.')
 assert.match(readerFailure({stderr:'Bad configuration option: test'}).message,/Bad configuration option/)
 assert.equal(readerFailure({stderr:'Permission denied (publickey)'}).auth,true)
 const safe=readerFailure({stderr:'failure token=private password=hidden C:\\Users\\someone\\key'}).message
 assert(!/private|hidden|someone/.test(safe))
})
test('old registered SSH ports become ICMP checks without any TCP or SSH execution',async()=>{
 const calls=[];const run=async(binary,args)=>{calls.push({binary,args});return {stdout:'Reply TTL=64'}}
 for(const [ip,port] of [['192.168.1.10',22],['192.168.1.128',22],['192.168.1.129',22],['192.168.1.253',2200]]){
  assert.equal((await probe({method:'TCP',ip,port},'192.168.1.40',2000,()=>{throw Error('Forbidden TCP')},run)).state,'UP')
 }
 assert.equal(calls.length,4);assert(calls.every(c=>c.binary==='ping.exe'&&c.args.includes('192.168.1.40')))
 assert.equal((await probe({method:'TCP',ip:'192.168.1.10',port:22},'invalid-source',2000,()=>{throw Error('Forbidden TCP')},run)).error,'SSH_PORT_DISABLED')
 assert.equal((await probe({method:'TCP',ip:'192.168.1.99',port:22},'192.168.1.40',2000,()=>{throw Error('Forbidden TCP')},run)).error,'SSH_PORT_DISABLED')
 class Refused extends EventEmitter{setTimeout(){}destroy(){}connect(){queueMicrotask(()=>this.emit('error',{code:'ECONNREFUSED'}))}}
 assert.equal((await probe({method:'TCP',ip:'192.168.1.10',port:445},'192.168.1.40',2000,()=>new Refused())).error,'REFUSED')
})

test('full 45000-row scanner history persists with one checkpoint write and replays without moving the latest scan backwards',()=>{
 const root=mkdtempSync(join(tmpdir(),'full-scanner-history-')),file=join(root,'queue.sqlite')
 let q=new Queue(file);const a=new AttendanceArchive(join(root,'archive.sqlite'))
 let writes=0;const set=q.set.bind(q);q.set=(k,v)=>{if(k==='lastScan')writes++;return set(k,v)}
 const runner=new Runner({queue:q,archive:a,central:{machine:true},secret:()=>0})
 const rows=Array.from({length:45000},(_,i)=>({deviceUserId:'0007',recordTime:new Date(Date.UTC(2025,0,1)+i*1000).toISOString(),status:1,punch:0}))
 runner.accept(rows,'2026-11-27T00:00:00Z');assert.equal(writes,1);assert.equal(q.stats().pending,45000)
 runner.accept(rows.slice(0,10));assert.equal(writes,1);assert.equal(q.get('lastScan'),rows.at(-1).recordTime)
 q.close();q=new Queue(file);assert.equal(q.get('lastScan'),rows.at(-1).recordTime);assert.equal(a.counts().tcf,45000)
 q.close();a.close()
})
test('central history is durable, separate from scanner checkpoints, deduplicated and atomic on invalid pages',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'machine-history-')),'archive.sqlite')
 let a=new AttendanceArchive(file)
 a.importHistory({rows:[scan],cursor:'1',complete:true},'0')
 assert.equal(a.summary('tcf').total,1);assert.equal(a.summary('tcf').lastReadAt,undefined)
 assert.throws(()=>a.importHistory({rows:[{...scan,id:'2'},{...scan,id:'3',terminal:'unknown'}],cursor:'3',complete:true},'1'))
 assert.equal(a.historyCursor(),'1');assert.equal(a.counts().tcf,1)
 a.close();a=new AttendanceArchive(file)
 a.importHistory({rows:[{...scan,id:'2'}],cursor:'2',complete:true},'1')
 assert.equal(a.counts().tcf,1);assert.equal(a.dailyScans('2025-01-01').rows[0].deviceUserId,'0007')
 assert.throws(()=>a.importHistory({rows:[],cursor:'2',complete:false},'2'))
 a.close()
})
test('machine channel sends no user token, never signs in to TCG and retains machine capability on rejection',async()=>{
 const calls=[], c=new MachineCentral({base:'http://127.0.0.1:9060/api/v1',identity:()=> 'machine-id',loadSecret:k=>k==='controlKey'?'a'.repeat(43):null,saveSecret(){},request:async(url,options)=>{
  calls.push({url,options});return {ok:false,status:403}
 }})
 await c.authenticated();await assert.rejects(c.stored('/employees'),/HTTP 403/)
 assert.equal(calls.length,1);assert.equal(calls[0].url,'http://127.0.0.1:9060/api/v1/data-service/employees')
 assert.equal(calls[0].options.headers.Authorization,undefined);assert.equal(c.attendanceAllowed,true)
 await assert.rejects(c.stored('/workspace/directory/sync-tcg'),/Unsupported/)
})
test('central integer status codes including -1 remain distinct from null across reopen',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'machine-codes-')),'archive.sqlite')
 let a=new AttendanceArchive(file)
 a.importHistory({rows:[{...scan,status:null},{...scan,id:'2',status:-1},{...scan,id:'3',status:65536}],cursor:'3',complete:true},'0')
 assert.equal(a.counts().tcf,3);a.close();a=new AttendanceArchive(file)
 assert.equal(a.counts().tcf,3)
 assert.deepEqual(new Set(a.dailyScans('2025-01-01').rows.map(r=>r.status)),new Set([null,-1,65536]));a.close()
})
const links={Ethernet:[{family:'IPv4',address:'192.168.1.40',netmask:'255.255.255.0',internal:false}]}
const table=[{DestinationPrefix:'192.168.1.0/24',InterfaceAlias:'Ethernet',InterfaceIndex:1,NextHop:'0.0.0.0',RouteMetric:1,PhysicalAdapter:true}]
const config={devices:[{id:1,kind:'SERVER',enabled:true,ip:'192.168.1.10'},{id:2,kind:'SERVER',enabled:true,ip:'192.168.1.128'},{id:3,kind:'SERVER',enabled:true,ip:'192.168.1.253'}]}
const storage={hostname:'internal',volumes:[{name:'C:',totalBytes:100,freeBytes:20,usedBytes:80}],vpn:null}
const deps={settings:()=>({}),routeOptions:()=>({mode:'direct'}),hostname:()=> 'TCF-ITSERVER',interfaces:()=>links,readRoutes:async()=>table}
test('partial DSM reading is uploaded with its diagnostic in the heartbeat only',async()=>{
 const warning='NAS HTTP 5000: .128=auth498; .129=OK.'
 const servers=serverCollection({...deps,settings:()=>({'tcf-nas':{transport:'web'}}),
   read:async()=>({...storage,hostname:'http://192.168.1.129:5000/',warning})})
 const {servers:readings,errors}=await servers({devices:config.devices.filter(d=>d.ip.endsWith('.128')).concat({enabled:true,ip:'192.168.1.129'})})
 assert.deepEqual(errors,[warning])
 assert.equal(readings.length,1)
 assert.equal(readings[0].hostname,'http://192.168.1.129:5000/')
 assert.deepEqual(readings[0].volumes,storage.volumes)
 assert.equal('warning' in readings[0],false)
})
test('the installed service reads the fixed registered servers and telemetry survives into the network upload',async()=>{
 const calls=[],servers=serverCollection({...deps,read:async(server,_settings,source)=>{calls.push([server.ip,source]);return server.id==='vpn'?{hostname:'vpn',volumes:[],vpn:{ready:true,activeConnections:0,protocols:['OpenVPN']}}:storage}})
 const collect=networkCollection({servers,hpe:{snapshot:async()=>({devices:[]})},interfaces:()=>links,readRoutes:async()=>table,routeOptions:deps.routeOptions,readProbe:async()=>({state:'UP',latencyMs:1,error:null})})
 const result=await collect(config)
 assert.deepEqual(calls.map(c=>c[0]),['192.168.1.10','192.168.1.128','192.168.1.253']);assert.ok(calls.every(c=>c[1]==='192.168.1.40'))
 assert.equal(result.snapshot.servers.length,3)
 let wrongReads=0
 assert.equal((await serverCollection({...deps,hostname:()=> 'other',interfaces:()=>({}),read:async()=>{wrongReads++}})(config)).servers.length,0)
 assert.equal(wrongReads,0)
})
test('server rejection is isolated, never fabricates readings, and no alternate address or repeat authentication is tried',async()=>{
 const calls=[],collect=serverCollection({...deps,read:async server=>{calls.push(server.ip);if(server.id==='tcf-server')throw Error('#< CLIXML The user name or password is incorrect <Objs>');return server.id==='vpn'?{hostname:'vpn',volumes:[],vpn:{ready:false,activeConnections:null,protocols:[]}}:storage}})
 const first=await collect(config),second=await collect(config)
 assert.equal(first.servers.length,2);assert.equal(second.servers.length,2)
 assert.equal(calls.filter(ip=>ip==='192.168.1.10').length,1);assert.equal(calls.includes('192.168.1.129'),false)
 assert.match(first.errors[0],/credential rejected/)
 assert.throws(()=>validateReading({...storage,volumes:[{...storage.volumes[0],freeBytes:99}]},'tcf-server'))
})

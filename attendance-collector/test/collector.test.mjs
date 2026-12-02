import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import net from 'node:net';
import {Queue} from '../src/queue.mjs';import {Frames,LiveScanner,snapshot} from '../src/scanner.mjs';import {Central} from '../src/central.mjs';import {Runner,bangkokToday} from '../src/runner.mjs';
import {createTCPHeader,encodeDeviceTime,parseAttendancesFromBuffer} from '../vendor/zk/protocol.js';import {COMMANDS as C} from '../vendor/zk/constants.js';
const row={deviceUserId:'00017',recordTime:'2026-11-13T08:00:00+07:00',status:1,punch:0};
const receipt=b=>({protocol:1,terminalId:'tcf',collectorId:b.collectorId,batchId:b.batchId,received:b.records.length,added:b.records.length});
function withQueue(t){const dir=mkdtempSync(join(tmpdir(),'tcf-collector-test-')),file=join(dir,'queue.sqlite');t.after(()=>rmSync(dir,{recursive:true,force:true}));return {file,queue:new Queue(file)};}
test('durable queue, leading zeros, duplicate catch-up and lost ACK replay',t=>{
 let {file,queue:q}=withQueue(t);q.enqueue([row,row]);assert.equal(q.stats().pending,1);const batch=q.batch();q.close();q=new Queue(file);
 assert.deepEqual(q.batch(),batch);assert.equal(q.batch().records[0].deviceUserId,'00017');assert.throws(()=>q.acknowledge({...receipt(batch),received:0}));assert.equal(q.stats().pending,1);
 q.acknowledge(receipt(batch));q.enqueue([row]);assert.equal(q.stats().pending,0);assert.equal(q.stats().total,1);q.close();
});
test('enqueue is atomic on bad data and never truncates identifiers',t=>{
 const {queue:q}=withQueue(t);assert.throws(()=>q.enqueue([row,{...row,deviceUserId:''}]));assert.equal(q.stats().total,0);q.close();
});
test('frame parser handles arbitrary split/coalesced packets and rejects corrupt lengths',()=>{
 const f=new Frames(),packet=createTCPHeader(C.CMD_ACK_OK,7,1);assert.equal(f.push(packet.subarray(0,5)).length,0);assert.equal(f.push(Buffer.concat([packet.subarray(5),packet])).length,2);
 assert.throws(()=>new Frames().push(Buffer.alloc(16)));
});
async function fakeScanner(t,{deny=false}={}){
 const commands=[],sockets=new Set();let liveSocket;
 const raw=Buffer.alloc(44);raw.writeUInt32LE(40);raw.writeUInt16LE(1,4);raw.write('00017',6);raw[30]=1;raw.writeUInt32LE(encodeDeviceTime(new Date(2026,10,13,8)),31);raw[35]=0;
 const server=net.createServer(s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>{});const frames=new Frames();s.on('data',bytes=>{for(const f of frames.push(bytes)){
  const cmd=f.readUInt16LE(8);commands.push(cmd);let body=Buffer.alloc(0),command=C.CMD_ACK_OK;
  if(cmd===C.CMD_CONNECT&&deny||cmd===C.CMD_AUTH&&deny)command=C.CMD_ACK_UNAUTH;
  if(cmd===C.CMD_GET_FREE_SIZES){body=Buffer.alloc(68);body.writeUInt32LE(1,32);}
  if(cmd===C.CMD_DATA_WRRQ){body=Buffer.alloc(5);body.writeUInt32LE(raw.length,1);}
  if(cmd===C.CMD_DATA_RDY){command=C.CMD_DATA;body=Buffer.concat([Buffer.alloc(8),raw]);}
  if(cmd===C.CMD_REG_EVENT)liveSocket=s;
  const out=createTCPHeader(command,7,1,body);
  // Fragment command replies; requestData's existing SDK reader expects its ACK together.
  s.write(out.subarray(0,6));setTimeout(()=>{if(!s.destroyed)s.write(out.subarray(6));},5);
 }});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));});
 return {commands,raw,options:{host:'127.0.0.1',port:server.address().port,localAddress:'127.0.0.1',commKey:0},emit(){
  const b=Buffer.alloc(36);b.write('00017');b[24]=1;b[25]=0;Buffer.from([26,11,13,8,0,0]).copy(b,26);const p=createTCPHeader(C.CMD_REG_EVENT,1,1,b);liveSocket.write(Buffer.concat([p,p]));
 }};
}
test('TCP snapshot validates counts and uses only read commands',async t=>{
 const s=await fakeScanner(t);const records=await snapshot(s.options);assert.deepEqual(records,[row]);assert.equal(s.commands.includes(C.CMD_DISABLEDEVICE),false);
 assert(s.commands.every(c=>[1000,1102,50,1502,1503,1504].includes(c)));
});
test('real-time subscription ACK, split frames, coalesced events and idle heartbeat',async t=>{
 const s=await fakeScanner(t),events=[],live=new LiveScanner(s.options,r=>events.push(r));t.after(()=>live.close());await live.open();s.emit();await new Promise(r=>setTimeout(r,50));assert.deepEqual(events,[row,row]);
 await new Promise(r=>setTimeout(r,5200));await live.probe();assert.equal(live.error,null);assert(live.lastProbe>Date.now()-1000);
});
test('rejected scanner key is explicit and has no automatic retry in transport',async t=>{
 const s=await fakeScanner(t,{deny:true}),live=new LiveScanner(s.options,()=>{});t.after(()=>live.close());await assert.rejects(live.open(),e=>e.auth===true);assert.deepEqual(s.commands,[1000,1102]);
});
test('attendance 403 retains the shared sign-in and pauses only attendance',async()=>{
 const calls=[],saved=[];const central=new Central({loadSecret:()=>null,saveSecret:(...v)=>saved.push(v),request:async(url,options)=>{calls.push({url,options});return {ok:false,status:403,json:async()=>({})};}});
 central.token='fixture';await assert.rejects(central.call('/batches',{}),e=>e.attendancePermission===true);assert.equal(calls[0].options.redirect,'error');assert.equal(central.token,'fixture');assert.equal(central.attendanceAllowed,false);assert.deepEqual(saved,[]);
});
test('IT with only Network Monitor can sign in without granting Attendance',async()=>{
 const calls=[],saved=[];const central=new Central({loadSecret:()=>null,saveSecret:(...v)=>saved.push(v),request:async(url,options)=>{
  calls.push(url);if(url.endsWith('/auth/login'))return {ok:true,status:200,json:async()=>({token:'fixture'})};
  if(url.includes('/scanner-attendance/'))return {ok:false,status:403,json:async()=>({})};
  return {ok:true,status:200,json:async()=>({success:true,data:{protocol:1,maxBatch:10,devices:[]}})};
 }});
 await central.login('fixture-user','fixture-password',true);
 assert.equal(central.token,'fixture');assert.equal(central.attendanceAllowed,false);assert.equal(saved.length,1);
 assert.equal(calls.length,3);assert(calls[2].endsWith('/network-monitor/office-collector'));
});
test('a transport failure does not fall back to another permission endpoint',async()=>{
 let calls=0;const central=new Central({loadSecret:()=>null,saveSecret:()=>{},request:async()=>{calls++;throw Error('transport unavailable');}});central.token='fixture';
 await assert.rejects(central.refreshAccess(),/transport unavailable/);assert.equal(calls,1);
});
test('a temporary TCG login outage preserves remembered credentials and remains retryable',async()=>{
 const saved=[];const central=new Central({loadSecret:()=>({username:'fixture',password:'fixture'}),saveSecret:(...v)=>saved.push(v),request:async()=>({ok:false,status:503,json:async()=>({error:'unavailable'})})});
 await assert.rejects(central.authenticated(),e=>!e.auth&&!e.configuration);assert.deepEqual(saved,[]);
});
test('runner keeps same batch after server commits but response is lost',async t=>{
 const {queue:q}=withQueue(t);q.set('fromDate','2026-11-13');q.enqueue([row]);const batches=[];let fail=true;
 const central={authenticated:async()=>{},call:async(path,body)=>{if(path==='/batches'){batches.push(body);if(fail){fail=false;throw new Error('Connection lost after commit');}return receipt(body);}return {};}};
 const r=new Runner({queue:q,central,secret:()=>0});r.running=true;await r.upload();assert.equal(q.stats().pending,1);await r.upload();assert.equal(q.stats().pending,0);assert.deepEqual(batches[0],batches[1]);await r.stop();q.close();
});
test('recording continues while upload is unavailable; stale history is not ready',async t=>{
 const {queue:q}=withQueue(t);q.set('fromDate',bangkokToday());const hearts=[];const r=new Runner({queue:q,secret:()=>0,central:{authenticated:async()=>{},call:async(p,b)=>{hearts.push(b);return {};}}});
 r.running=true;await r.upload();assert.equal(hearts[0].ready,false);r.accept([{...row,recordTime:bangkokToday()+'T08:00:00+07:00'}]);assert.equal(q.stats().pending,1);await r.stop();q.close();
});
test('real historical binary fixture parses all 41,742 records without network',()=>{
 const raw=readFileSync(new URL('../../output/tcf-scanner-read-20261113/read-20261113T100147Z/attendance-raw.bin',import.meta.url));
 const rows=parseAttendancesFromBuffer(raw,40,'192.168.1.163');assert.equal(rows.length,41742);assert.equal((raw.length-4)/40,rows.length);
});
test('a provisioned restart records offline and resumes upload independently',async t=>{
 const {queue:q}=withQueue(t);q.set('fromDate','2026-11-13');q.set('provisioned',true);
 const r=new Runner({queue:q,secret:()=>0,address:()=> '127.0.0.1',reader:async()=>[row],live:()=>({lastProbe:Date.now(),open:async()=>{},probe:async()=>{},close(){}}),central:{authenticated:async()=>{throw new Error('Internet unavailable')}}});
 await r.start();await Promise.all([...r.jobs]);assert.equal(r.readerState,'Listening');assert.equal(r.uploadState,'Waiting to retry');assert.equal(q.stats().pending,1);await r.stop();q.close();
});

import test from 'node:test';import assert from 'node:assert/strict';
import {readiness,createRefresh} from '../src/readiness.mjs';import {NetworkRunner} from '../src/network-runner.mjs';import {NetworkQueue} from '../src/network-queue.mjs';import {Queue} from '../src/queue.mjs';import {Runner} from '../src/runner.mjs';import {deviceRows} from '../src/inventory.mjs';import {requestId} from '../src/startup-request.mjs';
const scanner={running:true,reader:'Listening',upload:'Connected',readVerifiedAt:100,uploadVerifiedAt:101};
const network={running:true,configVerifiedAt:100,readVerifiedAt:100,uploadVerifiedAt:101};
test('network-only permission leaves the scanner and its pending queue untouched',async()=>{
 const q=new Queue(':memory:');q.set('provisioned',true);q.set('fromDate','2026-11-18');q.enqueue([{deviceUserId:'fixture',recordTime:'2026-11-18T08:00:00+07:00',status:1,punch:0}]);
 let reads=0;const r=new Runner({queue:q,central:{attendanceAllowed:false},secret:()=>0,address:async()=>{reads++;return '127.0.0.1';},reader:async()=>{reads++;return [];}});
 await r.refresh();assert.equal(reads,0);assert.equal(r.running,false);assert.equal(q.stats().pending,1);
 const state=readiness(r.status(),network,{since:100});assert.equal(state.ready,true);assert.match(state.detail,/Attendance is paused/);assert.equal(state.checks[0].skipped,true);
 assert.equal(readiness(r.status(),{...network,uploadError:'denied'}).ready,false);await r.stop();q.close();
});
test('startup requires fresh scanner, inventory and confirmed uploads, not cached queue dates',()=>{
 assert.equal(readiness(scanner,network,{since:100}).ready,true);
 for(const s of [{...scanner,reader:'Waiting for office LAN'},{...scanner,uploadError:'offline'},{...scanner,pending:1},{...scanner,readVerifiedAt:0}])assert.equal(readiness(s,network,{since:100}).ready,false);
 for(const n of [{...network,configVerifiedAt:99},{...network,uploadVerifiedAt:99},{...network,pending:1}])assert.equal(readiness(scanner,n,{since:100}).ready,false);
 assert.equal(readiness(scanner,network,{refreshing:true}).ready,false);
 assert.equal(readiness(scanner,{...network,error:'Printer offline; IAPF route unavailable'},{since:100}).ready,true);
});
test('overlapping refresh requests share one pass and reset manual sign-in delay',async()=>{
 let release,count=0;const central={renewAfter:Infinity};const runner={refresh:()=>{count++;return new Promise(r=>release=r);}};const network={refresh:async()=>{count++;}};const refresh=createRefresh({runner,network,central});const first=refresh.run(),second=refresh.run();assert.equal(first,second);assert.equal(count,2);assert.equal(central.renewAfter,0);assert.equal(refresh.busy,true);release();await first;assert.equal(refresh.busy,false);
});
test('Refresh bypasses network retry timers and uploads the newly measured snapshot before resolving',async()=>{
 const q=new NetworkQueue(':memory:');const calls=[];const central={authenticated:async()=>{},network:async(path,p)=>{calls.push(path);return path===''?{protocol:1,maxBatch:10,devices:[]}:path==='/batches'?{protocol:1,collectorId:p.collectorId,batchId:p.batchId,received:p.snapshots.length}:{accepted:true};}};
 const r=new NetworkRunner({queue:q,central,collect:async()=>({snapshot:{devices:[]}})});r.readAt=Infinity;r.uploadAt=Infinity;await r.refresh();assert.equal(q.stats().pending,0);assert.equal(q.stats().total,1);assert.deepEqual(calls,['','/batches','/heartbeat']);assert(r.uploadVerifiedAt>=r.readVerifiedAt);await r.stop();q.close();
});
test('scanner Refresh reconnects and drains catch-up without waiting for the timer',async()=>{
 const q=new Queue(':memory:');q.set('provisioned',true);q.set('fromDate','2026-01-01');let opens=0,reads=0;
 const central={authenticated:async()=>{},call:async(path,p)=>path==='/batches'?{protocol:1,collectorId:p.collectorId,batchId:p.batchId,received:p.records.length}: {accepted:true}};
 const r=new Runner({queue:q,central,secret:()=>0,address:async()=> '127.0.0.1',reader:async()=>{reads++;return [];},live:()=>({open:async()=>{opens++;},close(){},lastProbe:Date.now()})});
 r.nextRead=Infinity;r.nextUpload=Infinity;await r.refresh();assert.equal(reads,1);assert.equal(opens,1);assert.equal(r.status().reader,'Listening');assert.equal(r.status().upload,'Connected');await r.refresh();assert.equal(opens,2);await r.stop();q.close();
});
test('failed Refresh preserves queued snapshots and cannot report startup ready',async()=>{
 const q=new NetworkQueue(':memory:');q.set('config',{devices:[]});const r=new NetworkRunner({queue:q,central:{authenticated:async()=>{throw new Error('API unavailable');}},collect:async()=>({snapshot:{devices:[]}})});await r.refresh();assert.equal(q.stats().pending,1);assert.equal(readiness(scanner,r.status()).ready,false);await r.stop();q.close();
});
test('device view uses enabled registered devices, exact fresh identities and grouped NAS',()=>{
 const config={devices:[{id:1,name:'NAS A',kind:'SERVER',ip:'192.168.1.128',enabled:true,rowVersion:1},{id:2,name:'NAS B',kind:'SERVER',ip:'192.168.1.129',enabled:true,rowVersion:1},{id:3,name:'Disabled',kind:'PRINTER',enabled:false},{id:4,name:'Specific device',kind:'OTHER',enabled:true}]};
 const snapshot={devices:[{id:1,rowVersion:1,ip:'192.168.1.128',state:'UP',checkedAt:new Date(1000).toISOString()}]};const rows=deviceRows(config,snapshot,1001);assert.equal(rows.length,2);assert.deepEqual(rows[0].ips,['192.168.1.128','192.168.1.129']);assert.equal(rows[0].state,'WAITING');assert.equal(rows[1].group,'Custom devices');
});
test('startup request cannot choose a path outside its profile',()=>{assert.equal(requestId(['--connect-request=../../secrets']),null);assert.equal(requestId(['--connect-request=123e4567-e89b-42d3-a456-426614174000']),'123e4567-e89b-42d3-a456-426614174000');});

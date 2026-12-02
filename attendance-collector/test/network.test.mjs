import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {NetworkQueue} from '../src/network-queue.mjs';import {NetworkRunner} from '../src/network-runner.mjs';import {directSource,networkCollection} from '../src/network-native.mjs';import {LocalHpe} from '../src/network-hpe.mjs';
const sample=()=>({id:randomUUID(),observedAt:new Date().toISOString(),devices:[]});
const make=()=>new NetworkQueue(join(mkdtempSync(join(tmpdir(),'network-queue-')),'network.sqlite'));
const ack=p=>({protocol:1,collectorId:p.collectorId,batchId:p.batchId,received:p.snapshots.length});
test('disk restart and lost ACK preserve the exact batch; confirmed snapshots remain locally',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'network-restart-')),'network.sqlite');let q=new NetworkQueue(file);q.enqueue(sample());const first=q.batch();q.close();q=new NetworkQueue(file);assert.deepEqual(q.batch(),first);
 assert.throws(()=>q.acknowledge({...ack(first),received:2}));assert.equal(q.stats().pending,1);q.acknowledge(ack(first));assert.equal(q.stats().pending,0);assert.equal(q.stats().total,1);q.close();
});
test('new measurements cannot enter an already persisted in-flight batch',()=>{const q=make();q.enqueue(sample());const p=q.batch();q.enqueue(sample());assert.deepEqual(q.batch(),p);q.acknowledge(ack(p));assert.equal(q.batch().snapshots.length,1);q.close();});
test('network outage retains queued readings and offline reads use the cached inventory',async()=>{
 const q=make();q.set('config',{protocol:1,maxBatch:10,devices:[]});let reads=0;const r=new NetworkRunner({queue:q,central:{authenticated:async()=>{throw new Error('offline');}},collect:async()=>{reads++;return {snapshot:{devices:[]}};}});
 await r.read();assert.equal(reads,1);assert.equal(q.stats().pending,1);await r.upload();assert.equal(q.stats().pending,1);assert.match(r.uploadError,/offline/);q.close();
});
test('confirmed permission denial stops reads instead of replaying stale authorization',async()=>{
 const q=make();q.set('config',{devices:[]});let reads=0;const r=new NetworkRunner({queue:q,central:{authenticated:async()=>{},network:async()=>{throw Object.assign(new Error('denied'),{configuration:true});}},collect:async()=>{reads++;}});
 await r.read();assert.equal(reads,0);assert.equal(r.readAt,Infinity);q.close();
});
test('valid ACK advances queue, malformed ACK does not',async()=>{const q=make();q.enqueue(sample());let valid=false;const central={authenticated:async()=>{},network:async(path,p)=>path==='/batches'?{...ack(p),received:valid?p.snapshots.length:99}:{accepted:true}};const r=new NetworkRunner({queue:q,central,collect:async()=>({snapshot:{devices:[]}})});r.running=true;await r.upload();assert.equal(q.stats().pending,1);valid=true;await r.upload();assert.equal(q.stats().pending,0);q.close();});
const interfaces={Ethernet:[{family:'IPv4',internal:false,address:'192.168.1.20',netmask:'255.255.255.0'}]};
const route={DestinationPrefix:'192.168.1.0/24',NextHop:'0.0.0.0',InterfaceAlias:'Ethernet',RouteMetric:25,PhysicalAdapter:true,InterfaceMetric:10,InterfaceIndex:7};
test('physical route selection rejects VPN overrides, remote sites and public targets',()=>{
 assert.equal(directSource('192.168.1.50',interfaces,[route]),'192.168.1.20');assert.equal(directSource('192.168.10.10',interfaces,[route]),null);assert.equal(directSource('8.8.8.8',interfaces,[route]),null);
 assert.equal(directSource('192.168.1.50',interfaces,[route,{...route,DestinationPrefix:'192.168.1.50/32',InterfaceAlias:'TCF VPN'}]),null);
});
test('HPE failure does not prevent printer data; no route never generates an offline device',async()=>{
 const probes=[];const run=networkCollection({hpe:{snapshot:async()=>({connected:false,error:'cloud unavailable'})},interfaces:()=>interfaces,readRoutes:async()=>[route],readProbe:async d=>{probes.push(d.ip);return {state:'UP',latencyMs:1,error:null};},printer:async ip=>({ip})});
 const r=await run({devices:[{id:1,rowVersion:1,enabled:true,kind:'PRINTER',ip:'192.168.1.50'},{id:2,enabled:true,kind:'ACCESS_POINT',ip:'192.168.1.4',hpeSiteId:'site',hpeRemoteId:'ap'},{id:3,enabled:true,kind:'SERVER',ip:'192.168.10.10'}]});assert.deepEqual(probes,['192.168.1.50']);assert.equal(r.snapshot.devices.length,1);assert.equal(r.snapshot.devices[0].printer.ip,'192.168.1.50');
});
test('blocked HPE credentials stay blocked across process restarts without another login attempt',async()=>{let reads=0;const h=new LocalHpe({load:()=>({blocked:true,email:'fixture@example.invalid',password:'fixture'}),save:()=>{},request:async()=>{reads++;throw new Error('must not call');}});assert.match((await h.snapshot()).error,/verification/);assert.equal(reads,0);});

test('offline network history stays on the office PC and the latest state per device is sent',()=>{
 const q=make(), list=[1,2,1].map((id,index)=>({...sample(),observedAt:new Date(Date.now()-(3-index)*600000).toISOString(),devices:[{id}]}));
 for(const row of list)q.enqueue(row);
 const outgoing=q.batch();
 assert.deepEqual(outgoing.snapshots.map(r=>r.id),[list[2].id,list[1].id]);
 q.acknowledge(ack(outgoing));
 assert.deepEqual(q.stats().pending,0);assert.equal(q.stats().total,3);q.close();
});

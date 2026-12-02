import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {NetworkQueue} from '../src/network-queue.mjs';
import {NetworkRunner} from '../src/network-runner.mjs';
import {consoleEvents} from '../src/console-events.mjs';
import {Central} from '../src/central.mjs';

test('console records verified device reads, warnings, alerts and recovery with category and state',()=>{
 const root=mkdtempSync(join(tmpdir(),'tcf-event-fixture-')),queue=new NetworkQueue(join(root,'network.sqlite'));
 const display=[],now=()=>new Date('2026-11-19T10:00:00Z');
 const events=consoleEvents({root,queue,display:record=>display.push(record),now});
 const config={devices:[{id:'printer',kind:'PRINTER',name:'Office Printer',ip:'192.168.1.50',enabled:true}]};
 const snapshot=state=>({devices:[{id:'printer',ip:'192.168.1.50',state,printer:{status:'READY'}}]});
 events.network(snapshot('UP'),config);
 events.network(snapshot('DOWN'),config);
 assert.deepEqual(JSON.parse(readFileSync(join(root,'console-alerts.json'),'utf8')).map(x=>x.category),['PRINTER']);
 events.network(snapshot('UP'),config);
 const sample=(latencyMs,downloadMbps)=>events.internet({samples:[{reachable:true,latencyMs,downloadMbps}]});
 sample(250,10);sample(100,9);sample(45,20);
 assert.equal(JSON.parse(readFileSync(join(root,'console-alerts.json'),'utf8')).length,1);
 sample(45,20);
 assert.deepEqual(JSON.parse(readFileSync(join(root,'console-alerts.json'),'utf8')),[]);
 const journal=readFileSync(join(root,'logs/events-2026-11-19.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.deepEqual(journal,display);
 assert.deepEqual(journal.filter(x=>x.type==='DEVICE_ABNORMAL').map(x=>x.state),['alert','watch','alert']);
 assert.deepEqual(journal.filter(x=>x.type==='DEVICE_RECOVERED').map(x=>x.category),['PRINTER','INTERNET']);
 queue.close();
});

test('only a valid receipt triggers an upload event and expired login keeps stored credentials',async()=>{
 const root=mkdtempSync(join(tmpdir(),'tcf-ack-fixture-')),queue=new NetworkQueue(join(root,'network.sqlite')),display=[];
 const events=consoleEvents({root,queue,display:record=>display.push(record)});
 const login={username:'fixture',password:'synthetic-secret-fixture'},persisted={login};
 const central=new Central({preserveLogin:true,events,test:true,base:'http://127.0.0.1:9999/api/v1',
  loginUrl:'http://127.0.0.1:9999/login',loadSecret:key=>persisted[key],saveSecret:(key,value)=>{persisted[key]=value;},
  request:async()=>new Response('{}',{status:401})});
 central.token='expired-synthetic-token';
 await assert.rejects(central.network(''),{expired:true});
 assert.equal(central.token,null);
 assert.deepEqual(persisted.login,login);
 const fake={authenticated:async()=>{},network:async()=>({})};
 const runner=new NetworkRunner({queue,central:fake,events});
 runner.running=true;
 queue.enqueue({id:randomUUID(),observedAt:new Date().toISOString(),devices:[]});
 await runner.upload();
 assert.equal(queue.stats().pending,1);
 assert.equal(display.some(x=>x.type==='CENTRAL_ACK'),false);
 fake.network=async(_path,body)=>({protocol:1,collectorId:body.collectorId,batchId:body.batchId,received:1});
 await runner.upload();
 assert.equal(queue.stats().pending,0);
 assert.deepEqual(display.map(x=>x.type),['SESSION_EXPIRED','CENTRAL_ACK']);
 assert.equal(JSON.stringify(display).includes(login.password),false);
 queue.close();
});

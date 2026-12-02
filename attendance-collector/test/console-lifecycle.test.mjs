import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,existsSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn} from 'node:child_process';import {randomUUID} from 'node:crypto';import readline from 'node:readline';
import {ConsoleSecrets} from '../src/console-secrets.mjs';import {Queue} from '../src/queue.mjs';import {NetworkQueue} from '../src/network-queue.mjs';
const root=resolve(import.meta.dirname,'..');
const run=(exe,args,options={})=>new Promise((resolve,reject)=>{const p=spawn(exe,args,{windowsHide:true,...options});let output='',error='';p.stdout?.on('data',b=>output+=b);p.stderr?.on('data',b=>error+=b);p.once('error',reject);p.once('exit',code=>resolve({code,output,error}));});
test('console worker signs in, learns the office LAN and starts collecting without console input',{skip:process.platform!=='win32',timeout:30000},async()=>{
 const folder=mkdtempSync(join(tmpdir(),'tcf-console-auto-')),bundle=join(folder,'bundle'),appdata=join(folder,'roaming');
 const profile=join(appdata,'TCF Attendance Collector Live Local');mkdirSync(bundle);mkdirSync(profile,{recursive:true});
 for(const name of ['src','vendor','scripts'])cpSync(join(root,name),join(bundle,name),{recursive:true});
 for(const name of ['package.json','target.json'])copyFileSync(join(root,name),join(bundle,name));
 const secrets=new ConsoleSecrets(profile);secrets.set('login',{username:'fixture-it',password:'fixture-only'});secrets.close();
 writeFileSync(join(bundle,'src/central.mjs'),`export class Central {
  constructor(options){Object.assign(this,options);this.attendanceAllowed=false;}
  async authenticated(){if(!this.loadSecret('login'))throw Error('Fixture login missing');this.token='test';}
  async refreshAccess(){}
  async network(path,body){
   if(!path)return {protocol:1,maxBatch:10,devices:[{id:'p',kind:'PRINTER',name:'Test Printer',ip:'192.168.1.50',enabled:true}]};
   if(path==='/batches')return {protocol:1,collectorId:body.collectorId,batchId:body.batchId,received:body.snapshots.length};
  }
 }`);
 writeFileSync(join(bundle,'src/office-lan.mjs'),`export const routes=async()=>[];
 export const officeSource=()=>null;
 export const currentOfficeNetworks=()=>[{subnet:'192.168.1.0/24',gatewayIp:'192.168.1.1',gatewayMac:'00:ff:00:11:22:33'}];
 export async function officeAddress(options){if(!options.officeLanOnly||!options.trustedNetworks.length)throw Error('No saved LAN');return '192.168.1.20';}`);
 writeFileSync(join(bundle,'src/network-native.mjs'),`export const networkCollection=()=>async()=>({snapshot:{devices:[{id:'p',ip:'192.168.1.50',state:'UP'}]}});`);
 writeFileSync(join(bundle,'src/office-internet.mjs'),'export const internetSampler=()=>async()=>null;');
 const worker=spawn(process.execPath,[join(bundle,'src/console-worker.mjs')],{windowsHide:true,env:{...process.env,APPDATA:appdata,TCFDS_SUPERVISOR_PID:String(process.pid),TCFDS_GENERATION:randomUUID()}});
 const seen=[];let stderr='';worker.stderr.on('data',chunk=>stderr+=chunk);
 const timer=setTimeout(()=>worker.stdin.end(),15000);
 readline.createInterface({input:worker.stdout}).on('line',line=>{
  const message=JSON.parse(line);
  if(message.type==='event'){seen.push(message.record.type);if(message.record.type==='CENTRAL_ACK')worker.stdin.end();}
 });
 const code=await new Promise((resolve,reject)=>{worker.once('error',reject);worker.once('exit',resolve);});
 clearTimeout(timer);
 assert.equal(code,0,stderr);
 for(const event of ['PROGRAM_STARTED','OFFICE_LAN_REMEMBERED','COLLECTION_STARTED','DEVICE_RECEIVED','CENTRAL_ACK','PROGRAM_STOPPED'])assert.ok(seen.includes(event),seen.join(','));
 const queue=new Queue(join(profile,'attendance.sqlite'));assert.equal(queue.get('officeNetworks')[0].subnet,'192.168.1.0/24');queue.close();
});
test('real legacy Electron encryption migrates once into the Node/DPAPI console store',{skip:process.platform!=='win32',timeout:30000},async()=>{
 const fixture=mkdtempSync(join(tmpdir(),'tcf-legacy-crypto-')),script=join(fixture,'fixture.cjs'),profile=join(fixture,'profile');
 writeFileSync(script,`const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path');app.setPath('userData',process.argv.at(-1));app.whenReady().then(()=>{fs.mkdirSync(app.getPath('userData'),{recursive:true});fs.writeFileSync(path.join(app.getPath('userData'),'secrets.bin'),safeStorage.encryptString(JSON.stringify({login:{username:'fixture',password:'synthetic-only'}})));app.quit();});`);
 const result=await run(resolve(root,'../app/node_modules/electron/dist/electron.exe'),['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND',script,profile]);
 assert.equal(result.code,0,result.error);const before=readFileSync(join(profile,'secrets.bin'));const store=new ConsoleSecrets(profile);assert.equal(store.get('login').password,'synthetic-only');assert.deepEqual(readFileSync(join(profile,'secrets.bin')),before);store.close();
});
test('real console worker exits on supervisor pipe EOF and preserves both SQLite queues',{skip:process.platform!=='win32',timeout:30000},async()=>{
 const appdata=mkdtempSync(join(tmpdir(),'tcf-worker-eof-')),profile=join(appdata,'TCF Attendance Collector Live Local');mkdirSync(profile,{recursive:true});
 const q=new Queue(join(profile,'attendance.sqlite'));q.enqueue([{deviceUserId:'FIXTURE',recordTime:new Date().toISOString()}]);const batch=q.batch();q.close();
 const nq=new NetworkQueue(join(profile,'network.sqlite'));nq.enqueue({id:randomUUID(),observedAt:new Date().toISOString(),devices:[]});const nb=nq.batch();nq.close();
 const worker=spawn(process.execPath,[join(root,'src/console-worker.mjs')],{windowsHide:true,env:{...process.env,APPDATA:appdata,TCFDS_SUPERVISOR_PID:String(process.pid),TCFDS_GENERATION:randomUUID()}});
 let text='';const lines=readline.createInterface({input:worker.stdout});lines.on('line',line=>{text+=line;const event=JSON.parse(line);if(event.type==='ready')worker.stdin.end();});
 const code=await new Promise((resolve,reject)=>{worker.once('error',reject);worker.once('exit',resolve);});assert.equal(code,0);assert.match(text,/ready/);assert.match(text,/Network: stopped/);assert.match(text,/pending 1/);assert.match(text,/measured Never/);assert.match(text,/Limits: device cycle 60s/);assert.equal(existsSync(join(profile,'console-worker.lock')),false);
 const check=new Queue(join(profile,'attendance.sqlite'));assert.deepEqual(check.batch(),batch);check.close();const nc=new NetworkQueue(join(profile,'network.sqlite'));assert.deepEqual(nc.batch(),nb);nc.close();
});
test('PowerShell supervisor restarts an armed worker and respects a completed update handoff after abnormal exit',{skip:process.platform!=='win32',timeout:65000},async()=>{
 const fixture=mkdtempSync(join(tmpdir(),'tcf-supervisor-'));mkdirSync(join(fixture,'runtime'));mkdirSync(join(fixture,'src'));
 copyFileSync(process.execPath,join(fixture,'runtime/node.exe'));copyFileSync(join(root,'Start Data Service.ps1'),join(fixture,'Start Data Service.ps1'));
 mkdirSync(join(fixture,'scripts'));
 for(const name of ['console-startup.ps1','console-view.ps1'])copyFileSync(join(root,'scripts',name),join(fixture,'scripts',name));
 for(const name of ['target.mjs','dev-gateway-client.mjs'])copyFileSync(join(root,'src',name),join(fixture,'src',name));
 copyFileSync(join(root,'target.json'),join(fixture,'target.json'));
 writeFileSync(join(fixture,'src/console-worker.mjs'),`import fs from 'node:fs';import readline from 'node:readline';const file='generations.json';const old=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):[];old.push(process.env.TCFDS_GENERATION);fs.writeFileSync(file,JSON.stringify(old));if(old.length===1){const id='11111111-1111-4111-8111-111111111111';console.log(JSON.stringify({type:'arm-restart',commandId:id}));readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.action==='restart-armed'&&m.commandId===id)process.exit(75);});}else process.exit(0);`);
 const appdata=join(fixture,'roaming'), profile=join(appdata,'TCF Attendance Collector Live Local');
 mkdirSync(profile,{recursive:true});
 const supervisorArgs=['-NoProfile','-NonInteractive','-File',join(fixture,'Start Data Service.ps1'),'-Background'];
 const env={...process.env,APPDATA:appdata};
 const result=await run('powershell.exe',supervisorArgs,{env});
 assert.equal(result.code,0,result.error);const generations=JSON.parse(readFileSync(join(fixture,'generations.json'),'utf8'));assert.equal(generations.length,2);assert.notEqual(generations[0],generations[1]);
 const id=randomUUID();
 writeFileSync(join(profile,'console-update-request.json'),JSON.stringify({id,operation:'prepare-update',installRoot:fixture,expiresAt:new Date(Date.now()+45000).toISOString()}));
 writeFileSync(join(fixture,'src/console-worker.mjs'),`import fs from 'node:fs';
    fs.appendFileSync('handoffs.txt','drained\\n');
    fs.writeFileSync(${JSON.stringify(join(profile,'console-update-ack.json'))},JSON.stringify({id:${JSON.stringify(id)},pid:process.pid,generation:process.env.TCFDS_GENERATION,stopped:true}));
    process.exit(1);`);
 const handoff=await run('powershell.exe',supervisorArgs,{env});
 assert.equal(handoff.code,0,handoff.error);assert.equal(readFileSync(join(fixture,'handoffs.txt'),'utf8'),'drained\n');
});

test('EOF during an awaited sign-in drains its writer before closing protected secrets and SQLite',{skip:process.platform!=='win32',timeout:30000},async()=>{
 const folder=mkdtempSync(join(tmpdir(),'tcf-action-eof-')),bundle=join(folder,'fixture'),appdata=join(folder,'roaming'),profile=join(appdata,'TCF Attendance Collector Live Local');
 mkdirSync(bundle);mkdirSync(profile,{recursive:true});
 for(const name of ['src','vendor','scripts'])cpSync(join(root,name),join(bundle,name),{recursive:true});
 for(const name of ['package.json','target.json'])copyFileSync(join(root,name),join(bundle,name));
 const waiting=join(folder,'waiting');
 // Only this copied fixture replaces the external sign-in transport.
 writeFileSync(join(bundle,'src/central.mjs'),`import {writeFileSync} from 'node:fs';export class Central {constructor(options){Object.assign(this,options);}async login(username,password){writeFileSync(${JSON.stringify(waiting)},'waiting');await new Promise(r=>setTimeout(r,250));this.saveSecret('login',{username,password});}}`);
 const q=new Queue(join(profile,'attendance.sqlite'));q.enqueue([{deviceUserId:'EOF-FIXTURE',recordTime:new Date().toISOString()}]);const batch=q.batch();q.close();
 const worker=spawn(process.execPath,[join(bundle,'src/console-worker.mjs')],{windowsHide:true,env:{...process.env,APPDATA:appdata,TCFDS_SUPERVISOR_PID:String(process.pid),TCFDS_GENERATION:randomUUID()}});
 let output='';worker.stderr.on('data',b=>output+=b);const ended=new Promise((resolve,reject)=>{worker.once('error',reject);worker.once('exit',resolve);});
 readline.createInterface({input:worker.stdout}).on('line',line=>{output+=line;if(JSON.parse(line).type==='ready')worker.stdin.write(JSON.stringify({action:'login',username:'fixture',password:'synthetic-eof-only'})+'\n');});
 const until=Date.now()+15000;while(!existsSync(waiting)&&Date.now()<until&&worker.exitCode===null)await new Promise(r=>setTimeout(r,20));
 assert.equal(existsSync(waiting),true,output);worker.stdin.end();assert.equal(await ended,0,output);
 const secrets=new ConsoleSecrets(profile);assert.equal(secrets.get('login').password,'synthetic-eof-only');secrets.close();
 const check=new Queue(join(profile,'attendance.sqlite'));assert.deepEqual(check.batch(),batch);assert.equal(check.get('provisioned'),true);check.close();assert.equal(existsSync(join(profile,'console-worker.lock')),false);
});

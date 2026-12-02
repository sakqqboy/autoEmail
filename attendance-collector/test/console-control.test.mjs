import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,existsSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {randomUUID,randomBytes,createCipheriv} from 'node:crypto';
import {ConsoleSecrets,openLegacy,windowsProtect} from '../src/console-secrets.mjs';
import {passwordVerifier,matchesPassword,restartKeys,sealRestart,openRestart,verifyRestart} from '../src/restart-password.mjs';
import {ConsoleControl} from '../src/console-control.mjs';import {NetworkQueue} from '../src/network-queue.mjs';import {Queue} from '../src/queue.mjs';
import {drainForRestart} from '../src/console-drain.mjs';
const password='Isolated fixture password 2026!',keys=restartKeys(),verifier=await passwordVerifier(password);
const memory=values=>({get:k=>values[k],set:(k,v)=>{values[k]=v;},setMany:updates=>Object.assign(values,updates)});
function fixture(overrides={}){
 const root=mkdtempSync(join(tmpdir(),'tcf-console-control-')),file=join(root,'network.sqlite'),q=new NetworkQueue(file),generation=randomUUID();
 const command={id:randomUUID(),collectorId:q.get('collectorId'),expectedGeneration:generation,state:'queued',expiresAt:new Date(Date.now()+55000).toISOString()};
 command.sealedPassword=sealRestart(keys.publicKey,{collectorId:command.collectorId,commandId:command.id,expiresAt:command.expiresAt,password});
 const secrets=memory({restartVerifier:verifier,restartKeys:keys,controlKey:randomBytes(32).toString('base64url')}),events=[];
 const central={base:'https://fixture.invalid/api/v1',token:'synthetic',authenticated:async()=>{},request:async(url,init)=>{
  const body=JSON.parse(init.body),path=url.split('network-monitor-control')[1];events.push(path);
  let data=path==='/heartbeat'?{command}:path==='/accept'?{...command,state:'accepted'}:{accepted:true};
  if(path==='/heartbeat'&&body.generation!==generation){data={command:null};events.push(body.completedCommandId);}
  return {ok:true,status:200,json:async()=>({success:true,data})};
 }};
 const control=new ConsoleControl({central,queue:q,secrets,generation,hostname:'FIXTURE',version:'1.7.0',arm:async()=>events.push('armed'),stop:async()=>events.push('stopped'),exit:async code=>events.push(code),...overrides});
 return {root,file,q,generation,command,secrets,events,control,central};
}
test('salted scrypt rejects wrong passwords; encrypted command binds identity and expiry',async()=>{
 const other=await passwordVerifier(password);assert.notEqual(other.salt,verifier.salt);assert.notEqual(other.hash,verifier.hash);
 assert.equal(await matchesPassword(password,verifier),true);assert.equal(await matchesPassword('wrong',verifier),false);
 const f=fixture();assert.equal(openRestart(keys.privateKey,f.command.sealedPassword,f.command),password);
 assert.throws(()=>openRestart(keys.privateKey,f.command.sealedPassword,{...f.command,id:randomUUID()}));
 assert.throws(()=>openRestart(keys.privateKey,{...f.command.sealedPassword,tag:randomBytes(16).toString('base64')},f.command));
 assert.equal(JSON.stringify(f.command).includes(password),false);f.q.close();
});
test('a single character and a long Unicode password both authorize an encrypted restart',async()=>{
 for(const value of ['7','รหัส🔑'.repeat(10000)]){
  const f=fixture();
  try{
   f.secrets.set('restartVerifier',await passwordVerifier(value));
   f.command.sealedPassword=sealRestart(keys.publicKey,{collectorId:f.command.collectorId,commandId:f.command.id,expiresAt:f.command.expiresAt,password:value});
   assert.ok(f.command.sealedPassword.data.length<8192);
   await f.control.tick(true);
   assert.ok(f.events.includes('/accept'));
  }finally{f.q.close();}
 }
});
test('wrong password, expired command and missing supervisor never stop the worker',async()=>{
 for(const type of ['wrong','expired','supervisor']){
  const f=fixture(type==='supervisor'?{arm:async()=>{throw Error('not ready');}}:{});
  if(type==='wrong')f.command.sealedPassword=sealRestart(keys.publicKey,{collectorId:f.command.collectorId,commandId:f.command.id,expiresAt:f.command.expiresAt,password:'Incorrect password'});
  if(type==='expired')f.command.expiresAt=new Date(Date.now()-1).toISOString();
  await f.control.tick(true);assert.equal(f.events.includes('stopped'),false);assert.equal(f.events.includes(75),false);assert.equal(f.events.includes('/accept'),false);f.q.close();
 }
});
test('accepted restart preserves exact in-flight batches and is confirmed by a different generation',async()=>{
 const f=fixture();f.q.enqueue({id:randomUUID(),observedAt:new Date().toISOString(),devices:[]});const batch=f.q.batch();
 const aq=new Queue(join(f.root,'attendance.sqlite'));aq.enqueue([{deviceUserId:'FIXTURE',recordTime:new Date().toISOString(),status:0,punch:0}]);const attendance=aq.batch();aq.close();
 await Promise.all([f.control.tick(true),f.control.tick(true)]);
 assert.equal(f.events.filter(x=>x==='/accept').length,1);assert.ok(f.events.indexOf('armed')<f.events.indexOf('/accept'));assert.ok(f.events.indexOf('/accept')<f.events.indexOf('stopped'));assert.equal(f.events.at(-1),75);
 f.q.close();const reopened=new NetworkQueue(f.file);assert.deepEqual(reopened.batch(),batch);
 const reopenedAttendance=new Queue(join(f.root,'attendance.sqlite'));assert.deepEqual(reopenedAttendance.batch(),attendance);reopenedAttendance.close();
 f.control.queue=reopened;f.control.generation=randomUUID();f.control.restarting=false;await f.control.tick(true);assert.ok(f.events.includes(f.command.id));reopened.close();
});
test('lost acceptance response retries the verified command without rechecking a discarded envelope',async()=>{
 const f=fixture(),request=f.central.request;let lose=true;
 f.central.request=async(url,init)=>{const result=await request(url,init);if(url.endsWith('/accept')&&lose){lose=false;f.command.state='accepted';f.command.sealedPassword=null;throw Error('lost ACK');}return result;};
 await f.control.tick(true);assert.equal(f.q.get('controlRestart').phase,'verified');assert.equal(f.events.includes('stopped'),false);
 await f.control.tick(true);assert.equal(f.events.filter(x=>x==='stopped').length,1);f.q.close();
});
test('credential changes validate the new account and recover a lost completion acknowledgement',async()=>{
 const f=fixture(),before={username:'old-test-account',password:'old-fixture-password'};
 f.secrets.set('login',before);
 const replacement={username:'new-test-account',newPassword:'new-fixture-password'};
 f.command.kind='credentials';
 f.command.sealedPassword=sealRestart(keys.publicKey,{collectorId:f.command.collectorId,commandId:f.command.id,
  expiresAt:f.command.expiresAt,password,kind:'credentials',...replacement});
 f.central.verifyIdentity=async(username,secret)=>{
  assert.equal(username,replacement.username);assert.equal(secret,replacement.newPassword);
  return {token:'replacement-fixture-token',attendanceAllowed:false};
 };
 const request=f.central.request;
 let deliveries=0;
 f.central.request=async(url,init)=>{
  if(!url.endsWith('/credential-complete'))return request(url,init);
  assert.equal(init.headers.Authorization,'Bearer replacement-fixture-token');
  assert.equal(JSON.parse(init.body).commandId,f.command.id);
  if(++deliveries===1)throw Error('lost acknowledgement');
  return {ok:true,status:200,json:async()=>({success:true,data:{...f.command,state:'completed'}})};
 };
 await f.control.tick(true);
 assert.equal(f.secrets.get('pendingCredential').phase,'accepted');
 assert.equal(f.central.token,'synthetic');
 await f.control.tick(true);
 assert.equal(f.secrets.get('pendingCredential'),null);
 assert.deepEqual(f.secrets.get('login'),{username:replacement.username,password:replacement.newPassword});
 assert.equal(f.central.token,'replacement-fixture-token');
 assert.equal(f.central.attendanceAllowed,false);
 assert.equal(f.events.includes('stopped'),false);
 f.q.close();
});
test('persistent local rate limit and password rotation invalidate an old verified approval',async()=>{
 const f=fixture();f.q.set('restartAttempts',Array.from({length:5},(_,n)=>Date.now()-20000-n*10000));
 assert.equal(await verifyRestart({command:f.command,secrets:f.secrets,queue:f.q}),false);
 f.q.set('controlRestart',{id:f.command.id,phase:'verified'});f.control.paused=true;await f.control.tick(true);assert.deepEqual(f.events,[]);
 f.q.set('controlRestart',null);f.secrets.set('restartKeys',restartKeys());f.q.set('restartAttempts',[]);f.control.paused=false;
 await f.control.tick(true);assert.equal(f.events.includes('stopped'),false);assert.ok(f.events.includes('/reject'));f.q.close();
});
test('a drain failure does not exit and does not repeatedly stop the same generation',async()=>{
 const f=fixture({stop:async()=>{throw Error('drain deadline');}});await f.control.tick(true);await f.control.tick(true);
 assert.equal(f.events.includes(75),false);assert.equal(f.events.filter(x=>x==='/accept').length,1);f.q.close();
});

test('timed-out drain cannot overwrite a resumed runner and never closes its queues',async()=>{
 let release,closed=false,running=true,recovered=false;const events=[];
 const oldDrain=new Promise(r=>{release=r;}).then(()=>{running=false;events.push('old drain finished');});
 await assert.rejects(drainForRestart({expiresAt:new Date(Date.now()+55000).toISOString(),limit:20,closing:()=>false,
  drain:()=>oldDrain,resume:async()=>{running=true;events.push('resumed');},finish:async()=>{closed=true;},settled:()=>{recovered=true;}}),/deadline/);
 assert.equal(closed,false);assert.equal(recovered,false);release();
 await new Promise(r=>setImmediate(r));assert.equal(running,true);assert.equal(recovered,true);assert.deepEqual(events,['old drain finished','resumed']);
});

test('an older API backs off the unavailable control endpoint for five minutes',async()=>{
 let time=Date.now(),requests=0;const f=fixture({now:()=>time});
 f.central.request=async()=>{requests++;return {status:404,ok:false,json:async()=>({})};};
 await f.control.tick(true);await f.control.tick(true);assert.equal(requests,1);assert.match(f.control.error,/five minutes/);
 time+=300001;await f.control.tick(true);assert.equal(requests,2);assert.equal(f.events.includes('stopped'),false);f.q.close();
});
test('legacy v10 migration preserves original ciphertext and never writes plaintext',()=>{
 const root=mkdtempSync(join(tmpdir(),'tcf-console-secrets-')),key=randomBytes(32),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 const value={login:{username:'fixture',password:'synthetic credential'},hpe:{password:'synthetic HPE'}},data=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()]);
 const old=Buffer.concat([Buffer.from('v10'),nonce,data,cipher.getAuthTag()]);writeFileSync(join(root,'secrets.bin'),old);
 writeFileSync(join(root,'Local State'),JSON.stringify({os_crypt:{encrypted_key:Buffer.concat([Buffer.from('DPAPI'),key]).toString('base64')}}));
 const fakeProtect=(_action,b)=>Buffer.from(b);const store=new ConsoleSecrets(root,fakeProtect);
 assert.deepEqual(store.get('login'),value.login);assert.deepEqual(readFileSync(join(root,'secrets.bin')),old);
 assert.equal(readFileSync(join(root,'secrets.console.json'),'utf8').includes('synthetic'),false);store.close();
 const reopened=new ConsoleSecrets(root,fakeProtect);assert.deepEqual(reopened.get('hpe'),value.hpe);reopened.close();
 const broken=Buffer.from(old);broken[20]^=1;assert.throws(()=>openLegacy(broken,root,fakeProtect));
});
test('Windows DPAPI protects the console key for a same-account round trip',{skip:process.platform!=='win32'},()=>{
 const value=randomBytes(32),sealed=windowsProtect('protect',value);assert.notDeepEqual(sealed,value);assert.deepEqual(windowsProtect('unprotect',sealed),value);
});

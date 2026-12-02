import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readFileSync,existsSync,readdirSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawn} from 'node:child_process';import {createHash,randomUUID} from 'node:crypto';
import {Queue} from '../src/queue.mjs';import {NetworkQueue} from '../src/network-queue.mjs';
import {spawnSync} from 'node:child_process';
import {ConsoleSecrets} from '../src/console-secrets.mjs';
import {matchesPassword} from '../src/restart-password.mjs';
const root=resolve(import.meta.dirname,'..'),hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
function fixture(){
 const folder=mkdtempSync(join(tmpdir(),'tcf-console-install-')),bundle=join(folder,'bundle'),local=join(folder,'local'),appdata=join(folder,'roaming');
 mkdirSync(bundle);mkdirSync(local);mkdirSync(appdata);
 for(const name of ['src','vendor','scripts'])cpSync(join(root,name),join(bundle,name),{recursive:true});
 for(const name of ['Install Console.ps1','Start Data Service.ps1','Start Data Service.cmd','runtime.lock.json','package.json'])copyFileSync(join(root,name),join(bundle,name));
 mkdirSync(join(bundle,'runtime'));copyFileSync(process.execPath,join(bundle,'runtime/node.exe'));
 writeFileSync(join(bundle,'target.json'),JSON.stringify({environment:'production',apiUrl:'https://kpconnext.com/api/v1'}));
 const manifest=[];function walk(dir,relative=''){for(const e of readdirSync(dir,{withFileTypes:true})){const file=join(relative,e.name);if(e.isDirectory())walk(join(dir,e.name),file);else manifest.push({file,sha256:hash(join(dir,e.name))});}}walk(bundle);
 writeFileSync(join(bundle,'SHA256.json'),JSON.stringify(manifest));
 const profile=join(appdata,'TCF Attendance Collector');mkdirSync(profile);
 const q=new Queue(join(profile,'attendance.sqlite'));q.set('apiUrl','https://kpconnext.com/api/v1');q.enqueue([{deviceUserId:'FIXTURE',recordTime:new Date().toISOString()}]);const batch=q.batch();q.close();
 const n=new NetworkQueue(join(profile,'network.sqlite'));n.set('apiUrl','https://kpconnext.com/api/v1');n.enqueue({id:randomUUID(),observedAt:new Date().toISOString(),devices:[]});const networkBatch=n.batch();n.close();
 return {folder,bundle,local,appdata,profile,batch,networkBatch,destination:join(local,'Programs/TCF Connect Data Service Console'),env:{...process.env,APPDATA:appdata,LOCALAPPDATA:local}};
}
function run(file,env){return new Promise((resolve,reject)=>{const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,'-NoShortcuts','-NoLaunch'],{windowsHide:true,env});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);child.once('error',reject);child.once('exit',code=>resolve({code,output}));});}
function unchanged(f){const q=new Queue(join(f.profile,'attendance.sqlite'));assert.deepEqual(q.batch(),f.batch);q.close();const n=new NetworkQueue(join(f.profile,'network.sqlite'));assert.deepEqual(n.batch(),f.networkBatch);n.close();}
test('office setup replaces a saved restart password and retains queued uploads', {skip:process.platform!=='win32'}, async()=>{
 const f=fixture();
 let secrets=new ConsoleSecrets(f.profile);
 secrets.set('login',{username:'fixture',password:'fixture'});
 secrets.close();
 const setup=password=>spawnSync(process.execPath,['--no-warnings',join(f.bundle,'scripts/validate-console-profile.mjs'),'--setup'],{
  env:f.env,input:JSON.stringify({restartPassword:password}),encoding:'utf8',windowsHide:true
 });
 const oldPassword=randomUUID(),newPassword='7';
 assert.equal(setup(oldPassword).status,0);
 const n=new NetworkQueue(join(f.profile,'network.sqlite'));
 n.set('restartAttempts',[Date.now()]);n.set('controlRestart',{phase:'verified'});n.close();
 const invalid=setup('');
 assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/create the new restart password/);
 const valid=setup(newPassword);
 assert.equal(valid.status,0,valid.stderr);assert.ok(!(valid.stdout+valid.stderr).includes(newPassword));
 secrets=new ConsoleSecrets(f.profile);
 try{
  assert.equal(await matchesPassword(newPassword,secrets.get('restartVerifier')),true);
  assert.equal(await matchesPassword(oldPassword,secrets.get('restartVerifier')),false);
 }finally{secrets.close();}
 const queue=new NetworkQueue(join(f.profile,'network.sqlite'));
 assert.equal(queue.get('controlRestart'),null);assert.deepEqual(queue.get('restartAttempts'),[]);queue.close();
 unchanged(f);
});
test('text installer preserves pending batches and retains the previous program for rollback',{skip:process.platform!=='win32',timeout:60000},async()=>{
 const f=fixture();mkdirSync(f.destination,{recursive:true});writeFileSync(join(f.destination,'prior-program.txt'),'prior version');
 const result=await run(join(f.bundle,'Install Console.ps1'),f.env);assert.equal(result.code,0,result.output);assert.match(result.output,/Installed:/);unchanged(f);
 const backups=readdirSync(join(f.local,'Programs')).filter(x=>x.startsWith('TCF Connect Data Service Console.backup-'));assert.equal(backups.length,1);assert.equal(readFileSync(join(f.local,'Programs',backups[0],'prior-program.txt'),'utf8'),'prior version');
 assert.equal(existsSync(join(f.destination,'runtime/node.exe')),true);
});
test('altered package content is refused before installation or queue mutation',{skip:process.platform!=='win32',timeout:30000},async()=>{
 const f=fixture();writeFileSync(join(f.bundle,'src/central.mjs'),'altered fixture');
 const result=await run(join(f.bundle,'Install Console.ps1'),f.env);assert.notEqual(result.code,0);assert.match(result.output,/Package verification failed/);assert.equal(existsSync(f.destination),false);unchanged(f);
});

test('text updater drains a running console and waits for its supervisor before replacing files',{skip:process.platform!=='win32',timeout:150000},async t=>{
 const f=fixture();
 const oldInstall=JSON.parse(readFileSync(resolve(root,'../output/data-service-console-1.8.0/latest-production.json'),'utf8')).bundle;
 cpSync(oldInstall,f.destination,{recursive:true});writeFileSync(join(f.destination,'prior-program.txt'),'prior version');
 const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(f.destination,'Start Data Service.ps1'),'-Background'],{windowsHide:true,env:f.env});
 let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 const ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>resolve(code));});
 t.after(async()=>{
   if(child.exitCode===null){
     writeFileSync(join(f.profile,'console-update-request.json'),JSON.stringify({id:randomUUID(),operation:'prepare-update',installRoot:f.destination,expiresAt:new Date(Date.now()+45000).toISOString()}));
     await ended;
   }
 });
 const status=join(f.profile,'console-status.json'),until=Date.now()+45000;
 while(!existsSync(status)&&Date.now()<until&&child.exitCode===null)await new Promise(r=>setTimeout(r,50));
 assert.equal(existsSync(status),true,output);
 const old=JSON.parse(readFileSync(status,'utf8'));
 assert.equal(old.version,'1.8.0');
 const result=await run(join(f.bundle,'Install Console.ps1'),f.env);
 assert.equal(result.code,0,result.output);assert.equal(await ended,0,output);unchanged(f);
 const ack=JSON.parse(readFileSync(join(f.profile,'console-update-ack.json'),'utf8'));
 assert.equal(ack.stopped,true);assert.equal(ack.generation,old.generation);assert.equal(existsSync(join(f.profile,'console-worker.lock')),false);
 assert.equal(existsSync(join(f.profile,'console-update-request.json')),false);
 assert.equal(JSON.parse(readFileSync(join(f.destination,'package.json'),'utf8')).version,
              JSON.parse(readFileSync(join(f.bundle,'package.json'),'utf8')).version);
});

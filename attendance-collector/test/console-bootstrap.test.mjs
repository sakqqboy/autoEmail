import test from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { sourceForConsolePatch } from '../scripts/release-console-update.mjs'
import { createConsolePatch } from '../scripts/make-console-patch.mjs'
import { applyConsolePatch } from '../src/console-patch.mjs'
import { windowsConsoleLifecycle } from '../scripts/console-patch-lifecycle.mjs'
import { ConsoleSecrets } from '../src/console-secrets.mjs'
import { promisify } from 'node:util'

const json=async file=>JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))
const wait=async read=>{const end=Date.now()+45000;do{try{const value=await read();if(value)return value}catch{}await pause(180)}while(Date.now()<end);throw Error('Fixture startup timed out.')}
test('the normal-user launcher preserves the account, runs only the fixed receiver and returns its exit code', {skip:process.platform!=='win32'}, async()=>{
  const local=await mkdtemp(join(tmpdir(),'tcf-receiver-token-')), root=join(local,'Programs','TCF Connect Data Service Console')
  await mkdir(join(root,'runtime'),{recursive:true});await mkdir(join(root,'src'))
  await cp(process.execPath,join(root,'runtime/node.exe'))
  const env={...process.env,LOCALAPPDATA:local}
  const file=join(root,'src/console-update-host.mjs')
  await writeFile(file,`import {execFileSync} from 'node:child_process';import {writeFileSync} from 'node:fs';
    const account=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$i=[Security.Principal.WindowsIdentity]::GetCurrent(); @{sid=$i.User.Value; admin=([Security.Principal.WindowsPrincipal]::new($i)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); medium=([bool](whoami.exe /groups | Select-String 'S-1-16-8192'))} | ConvertTo-Json -Compress"],{encoding:'utf8',windowsHide:true});
    writeFileSync('account.json',account);process.exitCode=23;`)
  const helper=resolve(import.meta.dirname,'../scripts/console-limited-receiver.ps1').replaceAll("'","''")
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; . '"+helper+"'; @{code=(Start-ConsoleLimitedReceiver);sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value} | ConvertTo-Json -Compress"],{env,windowsHide:true})
  const result=JSON.parse(stdout)
  assert.equal(result.code,23)
  assert.deepEqual(await json(join(root,'account.json')),{sid:result.sid,admin:false,medium:true})
})
test('a manual patch on a stopped office console verifies its limited-account receiver and both windows before success', {timeout:180000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tcf-console-bootstrap-')), local=join(dir,'local'), roaming=join(dir,'roaming')
  const root=join(local,'Programs/TCF Connect Data Service Console'), profile=join(roaming,'TCF Attendance Collector')
  await mkdir(join(local,'Programs'),{recursive:true});await mkdir(profile,{recursive:true})
  const base=await json(resolve(import.meta.dirname,'../../output/data-service-console-1.8.5/latest-production.json'))
  const stage=await sourceForConsolePatch(base,join(dir,'src')), {privateKey,publicKey:key}=generateKeyPairSync('ed25519')
  // The limited-token launcher may drop NODE_OPTIONS when crossing integrity
  // levels. Keep the signed fixture offline within its own temporary source.
  const stagedWorker=join(stage,'src/console-worker.mjs')
  await writeFile(stagedWorker,"import fixtureOs from 'node:os';fixtureOs.hostname=()=>'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404});\n"+await readFile(stagedWorker,'utf8'))
  const publicKey=key.export({format:'pem',type:'spki'})
  const {version}=await json(join(stage,'package.json'))
  const envelope=await createConsolePatch({bases:[base],version,channel:'console-production',sourceRoot:stage,privateKey,publicKey})
  await cp(base.bundle,root,{recursive:true})
  const safe=join(dir,'offline.cjs');await writeFile(safe,"require('node:os').hostname=()=>'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404})")
  const secrets=new ConsoleSecrets(profile);secrets.set('controlKey','fixture');secrets.close()
  const env={...process.env,LOCALAPPDATA:local,APPDATA:roaming,NODE_OPTIONS:'--require "'+safe.replaceAll('\\','/')+'"'}
  const launch=flag=>spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(root,'Start Data Service.ps1'),flag],{windowsHide:true,env,stdio:'ignore'})
  let worker, exit
  const taskControl=async action=>{
    if(action==='StartBootTask'){
      worker=launch('-Background')
      exit=new Promise((accept,reject)=>{worker.once('exit',accept);worker.once('error',reject)})
    } else assert.equal(action,'BootTaskState')
    return {state:worker && worker.exitCode===null?'Running':'Ready',callerAdministrator:true}
  }
  const viewers=[]
  t.after(async()=>{
    for(const v of viewers){try{process.kill(v.pid)}catch{}}
    if(worker && worker.exitCode===null){
      const s=await json(join(profile,'console-status.json'))
      await writeFile(join(profile,'console-update-request.json'),JSON.stringify({id:randomUUID(),operation:'prepare-update',installRoot:s.installRoot,expiresAt:new Date(Date.now()+40000).toISOString()}))
      assert.equal(await exit,0)
    }
  })
  const lifecycle=windowsConsoleLifecycle({installRoot:root,profileRoot:profile,env,enableAutomatic:true,taskEdition:'Production',taskControl})
  const result=await applyConsolePatch({installRoot:root,publicKey,envelope,lifecycle})
  assert.equal(result.fromVersion,base.version);assert.equal(result.version,version)
  const status=await json(join(profile,'console-status.json'))
  const receiver=await json(join(profile,'console-update-receiver.json'))
  assert.equal(receiver.bootstrap,version);assert.equal(receiver.supervisorPid,status.supervisorPid)
  for(const key of ['connectivity','equipment']){
    const v=await wait(()=>json(join(profile,'console-viewer-'+key+'.json')))
    viewers.push(v);assert.equal(v.key,key);assert.equal(v.version,status.version);assert.equal(process.kill(v.pid,0),true)
  }
  assert.notEqual(viewers[0].pid,viewers[1].pid)
  const shortcut=launch('-View');assert.equal(await new Promise(r=>shortcut.once('exit',r)),0)
  for(const viewer of viewers) assert.equal((await json(join(profile,'console-viewer-'+viewer.key+'.json'))).pid,viewer.pid)
})

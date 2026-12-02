import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile,cp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {randomUUID,generateKeyPairSync,createHash} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {sourceForConsolePatch} from '../scripts/release-console-update.mjs'
import {createConsolePatch} from '../scripts/make-console-patch.mjs'
import {planConsolePatch,stageConsolePatch} from '../src/console-patch.mjs'
import {ConsoleSecrets} from '../src/console-secrets.mjs'
import {Queue} from '../src/queue.mjs'
const workspace=resolve(import.meta.dirname,'../..'),json=async p=>JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''))
async function until(fn,ms=90000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;await sleep(300)}throw Error('Receiver handoff timed out.')}
test('legacy installed receiver hands off to the signed one-minute receiver with its queue intact',{skip:process.platform!=='win32',timeout:150000},async t=>{
 const temp=await mkdtemp(join(tmpdir(),'tcf-minute-receiver-')),local=join(temp,'local'),profile=join(temp,'roaming/TCF Attendance Collector')
 const root=join(local,'Programs/TCF Connect Data Service Console'),slot=randomUUID(),active=join(root+'.releases',slot)
 await mkdir(profile,{recursive:true})
 await mkdir(root+'.releases',{recursive:true})
 const old=await json(join(workspace,'output/data-service-console-1.8.11/latest-production.json'))
 const original=await json(join(workspace,'output/console-production-update-1.8.13/baseline.json'))
 const base={version:original.version,bundle:join(temp,'base')}
 await cp(original.bundle,base.bundle,{recursive:true})
 await cp(old.bundle,root,{recursive:true})
 const source=await sourceForConsolePatch(base,join(temp,'source'))
 const worker=join(source,'src/console-worker.mjs')
 await writeFile(worker,"import fixtureOs from 'node:os';fixtureOs.hostname=()=>'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404});\n"+await readFile(worker,'utf8'))
 const {privateKey,publicKey:key}=generateKeyPairSync('ed25519'),publicKey=key.export({format:'pem',type:'spki'})
 await writeFile(join(base.bundle,'console-patch-public.pem'),publicKey)
 const hashes=await json(join(base.bundle,'SHA256.json'))
 hashes.find(f=>f.file==='console-patch-public.pem').sha256=createHash('sha256').update(publicKey).digest('hex')
 await writeFile(join(base.bundle,'SHA256.json'),JSON.stringify(hashes))
 const envelope=await createConsolePatch({bases:[base],version:'1.8.14',channel:'console-production',sourceRoot:source,privateKey,publicKey})
 await stageConsolePatch(await planConsolePatch({installRoot:base.bundle,envelope,publicKey}),active)
 await writeFile(join(active,'release-signature.json'),JSON.stringify(envelope))
 await writeFile(join(root,'console-patch-public.pem'),publicKey)
 await writeFile(root+'.releases/active.json',JSON.stringify({bootstrap:'1.8.11',version:'1.8.14',slot,from:'1.8.13'}))
 const offline=join(temp,'offline.cjs');await writeFile(offline,"require('node:os').hostname=()=>'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404})")
 const env={...process.env,LOCALAPPDATA:local,APPDATA:join(temp,'roaming'),NODE_OPTIONS:'--require "'+offline.replaceAll('\\','/')+'"'}
 delete env.TCFDS_RECEIVER_REVISION
 const secrets=new ConsoleSecrets(profile);secrets.set('controlKey','synthetic-fixture');secrets.close()
 const q=new Queue(join(profile,'attendance.sqlite'));q.enqueue([{deviceUserId:'0007',recordTime:'2025-01-01T00:00:00Z'}]);const batch=q.batch();q.close()
 const parent=spawn(join(root,'runtime/node.exe'),[join(root,'src/console-update-host.mjs')],{windowsHide:true,env,stdio:'ignore'})
 t.after(async()=>{
  let status;try{status=await json(join(profile,'console-status.json'))}catch{return}
  await writeFile(join(profile,'console-update-request.json'),JSON.stringify({id:randomUUID(),operation:'prepare-update',installRoot:status.installRoot,expiresAt:new Date(Date.now()+60000).toISOString()}))
  await until(async()=>{try{process.kill(status.pid,0);return false}catch(e){return e.code==='ESRCH'}},65000)
 })
 await until(async()=>{try{return (await json(join(profile,'console-update-receiver.json'))).intervalMs===60000}catch{return false}})
 const receiver=await json(join(profile,'console-update-receiver.json'))
 assert.notEqual(receiver.receiverPid,parent.pid)
 await until(async()=>parent.exitCode===0)
 const retained=new Queue(join(profile,'attendance.sqlite'));assert.deepEqual(retained.batch(),batch);retained.close()
 assert.equal((await json(join(profile,'console-status.json'))).version,'1.8.14')
 assert.equal((await json(join(profile,'console-receiver-refresh.json'))).state,'started minute receiver')
})

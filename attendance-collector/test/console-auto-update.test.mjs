import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, mkdtemp, cp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { createConsolePatch } from '../scripts/make-console-patch.mjs'
import { sourceForConsolePatch } from '../scripts/release-console-update.mjs'
import { planConsolePatch, stageConsolePatch } from '../src/console-patch.mjs'
import { runConsoleHost, downloadNext, verifyActive, AUTO_UPDATE_INTERVAL_MS } from '../src/console-update-host.mjs'
import { Queue } from '../src/queue.mjs'
import { ConsoleSecrets } from '../src/console-secrets.mjs'

const workspace=resolve(import.meta.dirname,'../..')
const json=async file=>JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))
async function until(check,ms=90000){
  const end=Date.now()+ms
  do{if(await check())return;await sleep(150)}while(Date.now()<end)
  throw Error('Update fixture timed out.')
}
test('automatic receiver bounds the HTTPS download and treats missing artifacts as idle',async()=>{
  assert.equal(AUTO_UPDATE_INTERVAL_MS,60000)
  let seen
  assert.equal(await downloadNext('1.8.7',async(url,init)=>{seen={url,init};return new Response(null,{status:404})}),null)
  assert.equal(seen.url.origin,'https://kpconnext.com');assert.equal(seen.url.pathname,'/api/v1/client-updates/tcf-data-service-1.8.8-production-console.zip')
  assert.equal(seen.init.redirect,'error')
  await assert.rejects(downloadNext('1.8.7',async()=>new Response('bad',{headers:{'content-length':15*1024*1024}})),/oversized/)
})

test('real Windows worker activates a signed next ZIP unattended, survives boot selection and recovers from a failed later candidate',
  {skip:process.platform!=='win32',timeout:190000},async t=>{
    const temp=await mkdtemp(join(tmpdir(),'tcf-autorelease-')), root=join(temp,'installed')
    const profile=join(temp,'roaming/TCF Attendance Collector'), env={...process.env,APPDATA:join(temp,'roaming')}
    await mkdir(profile,{recursive:true})
    const offline=join(temp,'offline.cjs')
    await writeFile(offline,"require('node:os').hostname=()=>'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404})")
    env.NODE_OPTIONS='--require "'+offline.replaceAll('\\','/')+'"'
    const keypair=generateKeyPairSync('ed25519'), publicKey=keypair.publicKey.export({format:'pem',type:'spki'})
    const old=await json(join(workspace,'output/data-service-console-1.8.5/latest-production.json'))
    const source=await sourceForConsolePatch(old,join(temp,'source'))
    const metadata=await json(join(source,'package.json'));metadata.version='1.8.7'
    await writeFile(join(source,'package.json'),JSON.stringify(metadata))
    const sign=(base,version)=>createConsolePatch({bases:[base],version,channel:'console-production',sourceRoot:source,privateKey:keypair.privateKey,publicKey})
    const install=await sign(old,'1.8.7')
    await stageConsolePatch(await planConsolePatch({installRoot:old.bundle,envelope:install,publicKey}),root)
    metadata.version='1.8.8'
    await writeFile(join(source,'package.json'),JSON.stringify(metadata))
    const good=await sign({bundle:root,version:'1.8.7'},'1.8.8')
    const pack=join(temp,'publish');await mkdir(pack);await writeFile(join(pack,'patch.json'),JSON.stringify(good))
    // Other files are ignored by the automatic ZIP reader.
    await writeFile(join(pack,'unused.cmd'),'exit /b 1')
    const archive=join(temp,'next.zip')
    execFileSync(join(workspace,'app/node_modules/7zip-bin/win/x64/7za.exe'),['a','-tzip',archive,'.'],{cwd:pack,windowsHide:true,stdio:'ignore'})
    const bytes=await readFile(archive), store=root+'.releases'
    const nextRoot=join(temp,'reference')
    await stageConsolePatch(await planConsolePatch({installRoot:root,envelope:good,publicKey}),nextRoot)
    metadata.version='1.8.9';await writeFile(join(source,'package.json'),JSON.stringify(metadata))
    await writeFile(join(source,'src/console-worker.mjs'),"throw Error('fixture startup rejection')")
    const broken=await sign({bundle:nextRoot,version:'1.8.8'},'1.8.9')
    const q=new Queue(join(profile,'attendance.sqlite'));q.enqueue([{deviceUserId:'0007',recordTime:'2026-11-01T01:01:01Z'}]);const before=q.batch();q.close()
    const secrets=new ConsoleSecrets(profile);secrets.set('controlKey','synthetic-fixture');secrets.close()
    let allowBad=false,checks=0,finished=false,host
    const options={root,profile,env,initialDelay:3500,interval:900,check:async version=>{
      if(version==='1.8.7'){
        checks++
        if(checks===1)return {...good,signature:Buffer.alloc(64).toString('base64')}
        return downloadNext(version,async()=>new Response(bytes))
      }
      return allowBad ? broken : null
    }}
    const stop=async()=>{
      if(!host||finished)return
      const status=await json(join(profile,'console-status.json'))
      await writeFile(join(profile,'console-update-request.json'),JSON.stringify({operation:'prepare-update',installRoot:status.installRoot,id:randomUUID(),expiresAt:new Date(Date.now()+40000).toISOString()}))
      assert.equal(await host,0);finished=true
    }
    t.after(stop)
    host=runConsoleHost(options);host.catch(()=>{})
    await until(async()=>{try{return (await json(join(store,'active.json'))).version==='1.8.8'}catch{return false}})
    const pinned=await json(join(store,'active.json'))
    assert.ok(checks>=2)
    assert.equal((await verifyActive(root,pinned,publicKey)).version,'1.8.8')
    const goodStatus=await json(join(profile,'console-status.json'));assert.equal(goodStatus.version,'1.8.8')
    allowBad=true
    await until(async()=>{try{const s=await json(join(profile,'console-status.json'));return s.version==='1.8.8'&&s.generation!==goodStatus.generation&&!!await json(join(store,'rejected.json'))}catch{return false}})
    assert.deepEqual(await json(join(store,'active.json')),pinned)
    const retained=new Queue(join(profile,'attendance.sqlite'));assert.deepEqual(retained.batch(),before);retained.close()
    await stop()
    // Consume the fixture operator's last stop request before simulating reboot.
    const {unlink}=await import('node:fs/promises');await unlink(join(profile,'console-update-request.json'))
    const last=await json(join(profile,'console-status.json'));finished=false;allowBad=false
    host=runConsoleHost(options);host.catch(()=>{})
    await until(async()=>{try{const s=await json(join(profile,'console-status.json'));return s.version==='1.8.8' && s.generation!==last.generation}catch{return false}})
    await stop()
    const previousStatus=await json(join(profile,'console-status.json'))
    await unlink(join(profile,'console-update-request.json'))
    const receipt=join(profile,'console-update-receiver.json')
    await unlink(receipt);await mkdir(receipt)
    await assert.rejects(runConsoleHost(options),error=>['EPERM','EISDIR','EACCES'].includes(error.code))
    assert.deepEqual(await json(join(profile,'console-status.json')),previousStatus)
    await assert.rejects(readFile(join(profile,'console-worker.lock')),{code:'ENOENT'})
  })

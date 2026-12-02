import { spawn, execFile } from 'node:child_process'
import { readFile, writeFile, rename, mkdir, mkdtemp, unlink, lstat, rmdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { compareVersions, sha256 } from './patch-format.mjs'
import { verifyConsolePatch, planConsolePatch, stageConsolePatch, fileHash } from './console-patch.mjs'

const exec = promisify(execFile)
const readJson = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
const shell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
const maxDownload = 12 * 1024 * 1024
const releaseDirectory = root => root + '.releases'
const samePath = (a, b) => typeof a === 'string' && resolve(a).toLowerCase() === resolve(b).toLowerCase()
const nextVersion = version => {
  compareVersions(version, version)
  const [major, minor, patch] = version.split('.').map(Number)
  return [major, minor, patch + 1].join('.')
}
async function atomicJson(path, value) {
  const temp = path + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(value), {flag:'wx'})
  await rename(temp, path)
}
async function optionalJson(path) {
  try { return await readJson(path) } catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}
export async function downloadNext(version, request = fetch) {
  const next = nextVersion(version)
  const url = new URL('https://kpconnext.com/api/v1/client-updates/tcf-data-service-' + next + '-production-console.zip')
  // The public route marks versioned paths immutable, including on some misses.
  url.searchParams.set('check', String(Math.floor(Date.now()/60000)))
  const response = await request(url, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(30000)})
  if (response.status === 404) { await response.body?.cancel(); return null }
  if (!response.ok || Number(response.headers.get('content-length')) > maxDownload) {
    await response.body?.cancel(); throw Error('Release download unavailable or oversized.')
  }
  let length = 0
  const chunks = []
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > maxDownload) throw Error('Release download is too large.')
    chunks.push(chunk)
  }
  const scratch = await mkdtemp(join(tmpdir(),'tcf-release-')), archive = join(scratch,'release.zip')
  try {
    await writeFile(archive,Buffer.concat(chunks))
    const {stdout} = await exec(shell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(import.meta.dirname,'../scripts/read-console-envelope.ps1'),archive],
      {windowsHide:true, maxBuffer:maxDownload, timeout:20000})
    return JSON.parse(stdout)
  } finally {
    await unlink(archive).catch(()=>{})
    await rmdir(scratch).catch(()=>{})
  }
}

async function waitFor(check, seconds) {
  const end = Date.now() + seconds*1000
  do { if (await check()) return; await sleep(200) } while(Date.now()<end)
  throw Error('Data Service readiness or shutdown timed out.')
}

function launch(root, profile, env, awaitReceiver = false) {
  const child = spawn(shell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
    join(root,'Start Data Service.ps1'),'-Background','-ReleaseWorker','-ProfileRoot',profile,...(awaitReceiver ? ['-AwaitReceiver'] : [])],
    {windowsHide:true,stdio:[awaitReceiver ? 'pipe' : 'ignore','ignore','ignore'],cwd:root,env})
  const exited = new Promise((done,fail)=>{child.once('exit',done);child.once('error',fail)})
  exited.catch(()=>{})
  return {child,exited,root}
}
async function readiness(run, profile, version) {
  await waitFor(async()=>{
    if (run.child.exitCode !== null) throw Error('Candidate exited before readiness.')
    try {
      const status = await readJson(join(profile,'console-status.json'))
      const monitor = await readJson(join(profile,'console-monitors.json'))
      return status.supervisorPid===run.child.pid && samePath(status.installRoot,run.root) && status.version===version &&
        monitor.service?.state==='running' && monitor.service.version===version
    } catch { return false }
  },50)
}
async function drain(run, profile) {
  if (run.child.exitCode !== null) return
  const status = await readJson(join(profile,'console-status.json'))
  if (status.supervisorPid!==run.child.pid || !samePath(status.installRoot,run.root)) throw Error('Worker ownership could not be verified.')
  const id=randomUUID(), file=join(profile,'console-update-request.json')
  // Respect any manual update already in progress.
  const prior=await optionalJson(file)
  if (prior && Date.parse(prior.expiresAt)>Date.now()) throw Error('Another update is in progress.')
  await atomicJson(file,{id,operation:'prepare-update',installRoot:status.installRoot,expiresAt:new Date(Date.now()+45000).toISOString()})
  try {
    await waitFor(async()=>{
      const ack=await optionalJson(join(profile,'console-update-ack.json'))
      if (ack?.id===id && !ack.stopped) throw Error('Worker could not drain safely.')
      return ack?.id===id && ack.generation===status.generation && ack.stopped && run.child.exitCode===0
    },46)
  } finally { if ((await optionalJson(file))?.id===id) await unlink(file) }
}

export async function verifyActive(root, state, publicKey) {
  const base=(await readJson(join(root,'package.json'))).version
  if (!state || state.bootstrap!==base) return {root,version:base}
  if (compareVersions(state.version,base)<=0 || !/^[0-9a-f-]{36}$/.test(state.slot)) throw Error('Invalid active console release.')
  const dir=join(releaseDirectory(root),state.slot)
  if ((await lstat(dir)).isSymbolicLink()) throw Error('Linked release refused.')
  const patch=verifyConsolePatch(await readJson(join(dir,'release-signature.json')),publicKey)
  const from=patch.bases.find(b=>b.version===state.from)
  if (!from || patch.version!==state.version || patch.channel!=='console-production' ||
      patch.targetSha256!==await fileHash(join(root,'target.json')) || patch.runtimeSha256!==await fileHash(join(root,'runtime/node.exe'))) throw Error('Wrong active release.')
  const hashes=new Map(from.files.map(f=>[f.file.replaceAll('\\','/'),f.sha256]))
  for (const f of patch.files) hashes.set(f.path,f.sha256)
  for (const [name,hash] of hashes) if (await fileHash(join(dir,name))!==hash) throw Error('Active console files differ.')
  return {root:dir,version:state.version}
}

export const AUTO_UPDATE_INTERVAL_MS=60000
export async function runConsoleHost({root,profile,env=process.env,check=downloadNext,interval=AUTO_UPDATE_INTERVAL_MS,initialDelay=30000}) {
  env={...env,TCFDS_RECEIVER_REVISION:'minute-1'}
  const store=releaseDirectory(root), pointer=join(store,'active.json'), rejected=join(store,'rejected.json')
  await mkdir(store,{recursive:true})
  if ((await lstat(store)).isSymbolicLink()) throw Error('Linked release directory refused.')
  const key=await readFile(join(root,'console-patch-public.pem'),'utf8'), bootstrap=(await readJson(join(root,'package.json'))).version
  const notice=(state,detail={})=>atomicJson(join(profile,'console-auto-update.json'),{state,...detail,at:new Date().toISOString()})
  let active
  try { active=await verifyActive(root,await optionalJson(pointer),key) }
  catch { active={root,version:bootstrap}; await atomicJson(pointer,null) }
  let run=launch(active.root,profile,env,true), delay=initialDelay
  const recordReceiver=()=>atomicJson(join(profile,'console-update-receiver.json'),{bootstrap,receiverPid:process.pid,intervalMs:interval,supervisorPid:run.child.pid,startedAt:new Date().toISOString()})
  // A failed registration must not leave a detached worker publishing a new
  // version while the installer waits for a receiver that already exited.
  const startPipe=run.child.stdin
  startPipe.on('error',()=>{}) // also handled by the end callback
  try {
    await recordReceiver()
    await new Promise((done,fail)=>startPipe.end('start\n',error=>error ? fail(error) : done()))
  } catch (error) {
    startPipe.destroy()
    await run.exited.catch(()=>{})
    throw error
  }
  while(true) {
    const cancel=new AbortController()
    const timeout=sleep(delay,'poll',{signal:cancel.signal})
    const event=await Promise.race([timeout,run.exited.then(code=>({code}))])
    cancel.abort()
    if(event!=='poll') return event.code ?? 1
    delay=interval
    let candidate, envelope, fingerprint
    try {
      envelope=await check(active.version)
      if (!envelope) { await notice('current',{version:active.version});continue }
      const patch=verifyConsolePatch(envelope,key)
      if (patch.channel!=='console-production' || patch.version!==nextVersion(active.version)) throw Error('Unexpected release channel or sequence.')
      fingerprint=sha256(envelope.payload)
      if ((await optionalJson(rejected))?.fingerprint===fingerprint) {await notice('previous release retained',{version:active.version});continue}
      const plan=await planConsolePatch({installRoot:active.root,envelope,publicKey:key})
      await readiness(run,profile,active.version)
      const slot=randomUUID(), dir=join(store,slot)
      await stageConsolePatch(plan,dir)
      await writeFile(join(dir,'release-signature.json'),JSON.stringify(envelope))
      candidate={bootstrap,version:patch.version,slot,from:active.version}
      await verifyActive(root,candidate,key)
      await drain(run,profile)
      run=launch(dir,profile,env)
      try {
        await readiness(run,profile,patch.version)
        await recordReceiver()
        await atomicJson(pointer,candidate)
      } catch (error) {
        await atomicJson(rejected,{fingerprint})
        if(run.child.exitCode===null) await drain(run,profile)
        run=launch(active.root,profile,env)
        await readiness(run,profile,active.version)
        await recordReceiver()
        throw error
      }
      active={root:dir,version:patch.version}
      await notice('updated',{version:patch.version,from:plan.base.version})
    } catch (error) {
      await notice('update deferred',{version:active.version,message:error.message})
    }
  }
}
if(import.meta.main){
  const moduleRoot=resolve(import.meta.dirname,'..'), resume=process.argv[2]==='--resume-receiver'
  const root=resume?join(process.env.LOCALAPPDATA,'Programs/TCF Connect Data Service Console'):moduleRoot, profile=join(process.env.APPDATA,'TCF Attendance Collector')
  if(!samePath(root,join(process.env.LOCALAPPDATA,'Programs/TCF Connect Data Service Console')) ||
    (await readJson(join(root,'target.json'))).apiUrl!=='https://kpconnext.com/api/v1') throw Error('Installed Production console required.')
  if(resume){
    const key=await readFile(join(root,'console-patch-public.pem'),'utf8')
    const active=await verifyActive(root,await readJson(join(releaseDirectory(root),'active.json')),key)
    if(!samePath(active.root,moduleRoot))throw Error('Receiver must use the verified active patch.')
  }
  if(process.argv[2]==='--viewer-root'){
    const key=await readFile(join(root,'console-patch-public.pem'),'utf8')
    const active=await verifyActive(root,await optionalJson(join(releaseDirectory(root),'active.json')),key)
    console.log(active.root)
  } else {
    process.exitCode=await runConsoleHost({root,profile})
  }
}

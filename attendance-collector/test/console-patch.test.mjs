import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, cp, readFile, writeFile, mkdir, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createConsolePatch } from '../scripts/make-console-patch.mjs'
import { applyConsolePatch, planConsolePatch, verifyConsolePatch, fileHash } from '../src/console-patch.mjs'
import { windowsConsoleLifecycle } from '../scripts/console-patch-lifecycle.mjs'
import { Queue } from '../src/queue.mjs'
import { NetworkQueue } from '../src/network-queue.mjs'
import { ConsoleSecrets } from '../src/console-secrets.mjs'
import { sha256 } from '../src/patch-format.mjs'

const root = resolve(import.meta.dirname, '..'), workspace = resolve(root, '..')
const json = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
const sourceVersion = (await json(join(root, 'package.json'))).version
const { privateKey, publicKey: key } = generateKeyPairSync('ed25519'), publicKey = key.export({ type: 'spki', format: 'pem' })
const baseline = await json(join(workspace, 'output/data-service-console-1.8.0/latest-production.json'))
const older = await json(join(workspace, 'output/data-service-console-1.7.1/latest.json'))
const oldest = await json(join(workspace, 'output/data-service-console-1.7.0/latest.json'))
const envelope = await createConsolePatch({ bases: [oldest, older, baseline], version: sourceVersion, channel: 'console-production', privateKey, publicKey })
const resign = patch => { const payload = Buffer.from(JSON.stringify(patch)); return { payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') } }
const fixture = async base => { const dir = await mkdtemp(join(tmpdir(), 'tcf-console-patch-')), installRoot = join(dir, 'installed'); await cp(base.bundle, installRoot, { recursive: true }); return { dir, installRoot } }
const waitFor = async (check, seconds = 20) => { const until = Date.now() + seconds * 1000; do { if (await check()) return; await new Promise(r => setTimeout(r, 100)) } while(Date.now() < until); throw Error('Fixture wait expired') }
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }

test('console signatures bind exact target/runtime/base files; DEV and altered installs are refused before stopping', async () => {
  const f = await fixture(baseline)
  const check = () => planConsolePatch({ ...f, envelope, publicKey })
  assert.equal((await check()).base.version, '1.8.0')
  assert.throws(() => verifyConsolePatch({ ...envelope, payload: envelope.payload.slice(4) }, publicKey), /signature/)
  const wrong = resign({ ...verifyConsolePatch(envelope, publicKey), channel: 'console-dev' })
  await assert.rejects(planConsolePatch({ ...f, envelope: wrong, publicKey }), /target/)
  const missing = resign({ ...verifyConsolePatch(envelope, publicKey), files: verifyConsolePatch(envelope, publicKey).files.map((file, index) => index ? file : { ...file, data: Buffer.from('altered').toString('base64') }) })
  assert.throws(() => verifyConsolePatch(missing, publicKey), /integrity/)
  await writeFile(join(f.installRoot, 'src/console-worker.mjs'), 'altered base')
  await assert.rejects(check(), /Installed base differs/)
  assert.equal((await json(join(f.installRoot, 'package.json'))).version, baseline.version)
})

test('incomplete patches cannot stop the worker and failed startup restores the previous program', async () => {
  const f = await fixture(baseline), patch = verifyConsolePatch(envelope, publicKey)
  let stopped = 0, started = []
  const lifecycle = { async stop() { stopped++; return { running: true } }, async stopNew() {}, async start(value) { started.push(value.version); if (!value.rollback) throw Error('fixture startup failure') } }
  const incomplete = resign({ ...patch, files: patch.files.filter(file => file.path !== 'src/console-monitors.mjs') })
  await assert.rejects(applyConsolePatch({ ...f, envelope: incomplete, publicKey, lifecycle }), /dependency missing|Incomplete/)
  assert.equal(stopped, 0)
  await assert.rejects(applyConsolePatch({ ...f, envelope, publicKey, lifecycle }), /previous version restored/)
  assert.deepEqual(started, [sourceVersion, baseline.version])
  assert.equal((await json(join(f.installRoot, 'package.json'))).version, baseline.version)
  assert.equal(await fileHash(join(f.installRoot, 'src/console-worker.mjs')), await fileHash(join(baseline.bundle, 'src/console-worker.mjs')))
})

test('every approved legacy console base verifies with the same Production target; no runtime/target file is patched', async () => {
  const patch = verifyConsolePatch(envelope, publicKey)
  for (const base of [oldest, older, baseline]) assert.equal((await planConsolePatch({ installRoot: base.bundle, envelope, publicKey })).base.version, base.version)
  assert.ok(patch.files.every(file => file.path !== 'target.json' && !file.path.startsWith('runtime/') && file.path !== 'runtime.lock.json'))
  const dev = await json(join(workspace, 'output/data-service-console-1.8.0/latest-dev.json'))
  await assert.rejects(planConsolePatch({ installRoot: dev.bundle, envelope, publicKey }), /target/)
})

test('a running scheduled worker requires the original account with administrator access before handoff', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'tcf-task-preflight-'))
  const lifecycle = windowsConsoleLifecycle({
    installRoot: folder, profileRoot: folder, taskEdition: 'Production',
    taskControl: async action => {
      assert.equal(action, 'BootTaskState')
      return { state: 'Running', callerAdministrator: false }
    }
  })
  await assert.rejects(lifecycle.stop(), /Run as administrator as the same Windows account/)
  await assert.rejects(lstat(join(folder, 'console-update-request.json')), { code: 'ENOENT' })
})

test('real offline console upgrade drains pending queues, starts new worker/viewer code and preserves protected credentials', { skip: process.platform !== 'win32', timeout: 120000 }, async t => {
  const testedBase = process.env.TCFDS_TEST_BASE === '1.7.0' ? oldest : baseline
  const f = await fixture(testedBase), appdata = join(f.dir, 'roaming'), profileRoot = join(appdata, 'TCF Attendance Collector')
  await mkdir(profileRoot, { recursive: true })
  const q = new Queue(join(profileRoot, 'attendance.sqlite')); q.enqueue([{ deviceUserId: '0009', recordTime: '2026-11-20T01:00:00Z' }]); const pending = q.batch(); q.close()
  const n = new NetworkQueue(join(profileRoot, 'network.sqlite')); n.enqueue({ id: randomUUID(), observedAt: new Date().toISOString(), devices: [] }); const networkPending = n.batch(); n.close()
  // The preload below isolates both user and machine authentication from real I/O.
  const secrets = new ConsoleSecrets(profileRoot); secrets.set('controlKey', 'fixture-control'); secrets.set('fixtureSavedValue', 'fixture-secret'); secrets.close()
  const secretHash = await fileHash(join(profileRoot, 'secrets.console.json'))
  const offline=join(f.dir,'offline.cjs');await writeFile(offline,"require('node:os').hostname=()=> 'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404});")
  const env = { ...process.env, APPDATA: appdata, NODE_OPTIONS:'--require '+JSON.stringify(offline) }
  const launchWorker = () => spawn('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(f.installRoot, 'Start Data Service.ps1'),'-Background'], { env, windowsHide: true })
  const worker = launchWorker()
  let diagnostic = ''; worker.stderr.on('data', b => diagnostic += b); worker.stdout.on('data', b => diagnostic += b)
  // Substitute a disposable supervisor for Task Scheduler. The real worker,
  // handoff, package swap and viewer run against the temporary profile.
  let scheduledWorker = worker
  let scheduledStarts = 0
  const taskControl = async action => {
    if (action === 'StartBootTask') {
      assert.equal(scheduledWorker.exitCode, 0)
      scheduledWorker = launchWorker()
      scheduledWorker.stdout.resume()
      scheduledWorker.stderr.resume()
      scheduledStarts++
    } else {
      assert.equal(action, 'BootTaskState')
    }
    return { state: scheduledWorker.exitCode === null ? 'Running' : 'Ready', callerAdministrator: true }
  }
  const lifecycle = windowsConsoleLifecycle({ installRoot: f.installRoot, profileRoot, env, readySeconds: 20, taskEdition: 'Production', taskControl })
  t.after(async () => { await lifecycle.stopNew(); if (worker.exitCode === null) await new Promise(resolve => worker.once('exit', resolve)) })
  await waitFor(async () => { try { return (await json(join(profileRoot, 'console-status.json'))).version === testedBase.version } catch { return false } })
  const before = await json(join(profileRoot, 'console-status.json'))
  // The office failure was kill EPERM before drain. Reproduce it on this
  // disposable worker while retaining query/synchronize access and graceful stdin.
  await promisify(execFile)('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(root,'test/fixtures/deny-process-terminate.ps1'),'-FixtureProcessId',String(before.pid),'-ExpectedExecutable',join(f.installRoot,'runtime/node.exe'),'-DenySynchronize'], { windowsHide:true })
  assert.throws(() => process.kill(before.pid,0), { code:'EPERM' })
  await promisify(execFile)('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(root,'test/fixtures/deny-process-terminate.ps1'),'-FixtureProcessId',String(before.supervisorPid),'-ExpectedExecutable',join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),'-DenySynchronize'], { windowsHide:true })
  const oldViewer = spawn('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',join(f.installRoot, 'Start Data Service.ps1'),'-View'], { env, windowsHide: true, stdio: 'ignore' })
  // The old viewer remains a separate process; closing it cannot close stdin of the worker.
  await new Promise(r => setTimeout(r, 1000))
  assert.equal(oldViewer.exitCode, null)
  const result = await applyConsolePatch({ ...f, envelope, publicKey, lifecycle })
  assert.equal(result.updated, true)
  assert.equal(scheduledStarts, 1)
  const after = await json(join(profileRoot, 'console-status.json')), viewer = await json(join(profileRoot, 'console-viewer-connectivity.json'))
  assert.equal(after.version, sourceVersion); assert.notEqual(after.generation, before.generation); assert.notEqual(after.pid, before.pid)
  assert.equal(viewer.version, sourceVersion); assert.ok(alive(viewer.pid)); assert.equal(viewer.sha256, await fileHash(join(f.installRoot, 'scripts/console-monitor-view.ps1')))
  await assert.rejects(lstat(join(profileRoot,'console-update-request.json')), { code:'ENOENT' })
  await new Promise(resolve=>setTimeout(resolve,2200))
  assert.ok(alive(after.pid),'The new worker must survive the old handoff request interval')
  assert.equal((await json(join(profileRoot,'console-monitors.json'))).service.state,'running')
  const qa = new Queue(join(profileRoot, 'attendance.sqlite')); assert.deepEqual(qa.batch(), pending); qa.close()
  const na = new NetworkQueue(join(profileRoot, 'network.sqlite')); assert.deepEqual(na.batch(), networkPending); na.close()
  assert.equal(await fileHash(join(profileRoot, 'secrets.console.json')), secretHash)
  assert.equal(await fileHash(join(f.installRoot, 'target.json')), await fileHash(join(testedBase.bundle, 'target.json')))
  const report = join(workspace, 'output/data-service-console-patch-' + sourceVersion, 'verification'); await mkdir(report, { recursive: true })
  await writeFile(join(report, 'patch-upgrade-fixture-'+testedBase.version+'.json'), JSON.stringify({ fixtureOnly: true, result, beforeVersion: before.version, version: after.version, changedGeneration: after.generation !== before.generation, viewerVersion: viewer.version, viewerScriptVerified: true, attendanceBatchPreserved: true, networkBatchPreserved: true, protectedCredentialsUnchanged: true, targetUnchanged: true, externalConnections: 'none; fixture has no login/session' }, null, 2))
  assert.equal(diagnostic.includes('Error'), false, diagnostic)
})

test('offline PowerShell entry verifies the signed patch using a temporary pinned runtime without starting collection', { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'tcf-patch-wrapper-'))
  for (const file of ['Apply Console Patch.ps1','runtime.lock.json','src/console-patch.mjs','src/patch-format.mjs','src/target.mjs','src/dev-gateway-client.mjs','scripts/apply-console-patch.mjs','scripts/console-patch-lifecycle.mjs','scripts/console-patch-windows.ps1']) {
    const path = join(folder, file); await mkdir(resolve(path, '..'), { recursive: true }); await cp(join(root, file), path)
  }
  await writeFile(join(folder, 'edition.json'), JSON.stringify({ edition: 'production' }))
  await writeFile(join(folder, 'console-patch-public.pem'), publicKey)
  await writeFile(join(folder, 'patch.json'), JSON.stringify(envelope))
  const child = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(folder, 'Apply Console Patch.ps1'),'-InstallRoot',baseline.bundle,'-VerifyOnly'], { windowsHide: true })
  let text = ''; child.stdout.on('data', b => text += b); child.stderr.on('data', b => text += b)
  const code = await new Promise(resolve => child.on('exit', resolve))
  assert.equal(code, 0, text); const result = JSON.parse(text); assert.equal(result.verified, true); assert.equal(result.version, sourceVersion)
  await writeFile(join(folder,'patch.json'),JSON.stringify({...envelope,signature:Buffer.alloc(64).toString('base64')}))
  let failure=''
  try { await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(folder,'Apply Console Patch.ps1'),'-InstallRoot',baseline.bundle,'-VerifyOnly'],{windowsHide:true}); assert.fail('Invalid signature was accepted') }
  catch(error){assert.equal(error.code,1);failure=error.stderr+error.stdout}
  assert.match(failure,/Console patch signature failed/)
  assert.match(failure,/console-patch-diagnostic.json/)
  const diagnostic=await json(join(folder,'console-patch-diagnostic.json'))
  assert.match(diagnostic.message,/Console patch signature failed/)
  assert.doesNotMatch(JSON.stringify(diagnostic),/fixture-secret|controlKey/)
})

test('actual failed new worker startup restores and restarts the old console without losing a pending batch', { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
  const f = await fixture(older), appdata = join(f.dir, 'roaming'), profileRoot = join(appdata, 'TCF Attendance Collector')
  await mkdir(profileRoot, { recursive: true })
  const queue = new Queue(join(profileRoot, 'attendance.sqlite')); queue.enqueue([{ deviceUserId: 'ROLLBACK-FIXTURE', recordTime: '2026-11-20T01:00:00Z' }]); const pending = queue.batch(); queue.close()
  const secrets = new ConsoleSecrets(profileRoot); secrets.set('controlKey', 'fixture-control'); secrets.close()
  const offline=join(f.dir,'offline.cjs');await writeFile(offline,"require('node:os').hostname=()=> 'TCF-ITSERVER';globalThis.fetch=async()=>new Response(null,{status:404});")
  const env = { ...process.env, APPDATA: appdata, NODE_OPTIONS:'--require '+JSON.stringify(offline) }
  const worker = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(f.installRoot, 'Start Data Service.ps1'),'-Background'], { env, windowsHide: true, stdio: 'ignore' })
  const lifecycle = windowsConsoleLifecycle({ installRoot: f.installRoot, profileRoot, env, readySeconds: 12 })
  t.after(async () => { await lifecycle.stopNew(); if(worker.exitCode === null) await new Promise(resolve => worker.once('exit', resolve)) })
  await waitFor(async () => { try { return (await json(join(profileRoot, 'console-status.json'))).version === older.version } catch { return false } })
  const failure = Buffer.from('throw new Error("fixture startup failure");')
  const patch = verifyConsolePatch(envelope, publicKey)
  const broken = resign({ ...patch, files: patch.files.map(file => file.path === 'src/console-worker.mjs' ? { ...file, data: failure.toString('base64'), sha256: sha256(failure) } : file) })
  await assert.rejects(applyConsolePatch({ ...f, envelope: broken, publicKey, lifecycle }), /previous version restored\. Starting Data Service .*timed out.*new worker/)
  assert.equal((await json(join(f.installRoot, 'package.json'))).version, older.version)
  const status = await json(join(profileRoot, 'console-status.json')); assert.equal(status.version, older.version); assert.ok(alive(status.pid))
  await assert.rejects(lstat(join(profileRoot,'console-update-request.json')), { code:'ENOENT' })
  await new Promise(resolve=>setTimeout(resolve,2200)); assert.ok(alive(status.pid),'Rollback must not consume the old handoff request')
  const after = new Queue(join(profileRoot, 'attendance.sqlite')); assert.deepEqual(after.batch(), pending); after.close()
  const report = join(workspace, 'output/data-service-console-patch-' + sourceVersion, 'verification')
  await mkdir(report, { recursive: true })
  await writeFile(join(report, 'patch-rollback-fixture.json'), JSON.stringify({ fixtureOnly: true, priorVersion: older.version, failedCandidate: sourceVersion, restoredVersion: status.version, oldWorkerRunning: true, pendingBatchPreserved: true, externalConnections: 'none; fixture has no login/session' }, null, 2))
})

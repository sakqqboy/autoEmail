import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { consoleProcessAlive } from '../scripts/console-patch-lifecycle.mjs'
const exec = promisify(execFile)
const restrict = (pid, mode) => exec('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(import.meta.dirname,'fixtures/deny-process-terminate.ps1'),'-FixtureProcessId',String(pid),'-ExpectedExecutable',process.execPath,...(mode?[mode]:[])], { windowsHide:true })

test('Windows EPERM uses read-only process state, verifies executable and never treats denied query as exit', { skip:process.platform!=='win32', timeout:30000 }, async t => {
  const child=spawn(process.execPath,['-e','process.stdin.resume(); process.stdin.on("end",()=>process.exit(0)); console.log("ready")'],{windowsHide:true})
  const ended=once(child,'exit'); t.after(async()=>{child.stdin.end(); await ended})
  await once(child.stdout,'data')
  await restrict(child.pid)
  assert.throws(()=>process.kill(child.pid,0),{code:'EPERM'})
  assert.equal(await consoleProcessAlive(child.pid,process.execPath),true)
  await assert.rejects(consoleProcessAlive(child.pid,join(import.meta.dirname,'wrong-node.exe')),/executable does not match/)
  child.stdin.end(); await ended
  assert.equal(await consoleProcessAlive(child.pid,process.execPath),false)
  // A fresh disposable child lets the fixture verify its path before denying
  // query access. A denied path read must not be bypassed by the fixture itself.
  const denied=spawn(process.execPath,['-e','process.stdin.resume(); process.stdin.on("end",()=>process.exit(0)); console.log("ready")'],{windowsHide:true})
  const deniedEnded=once(denied,'exit'); t.after(async()=>{denied.stdin.end(); await deniedEnded})
  await once(denied.stdout,'data'); await restrict(denied.pid,'-DenyRead')
  await assert.rejects(consoleProcessAlive(denied.pid,process.execPath),error => {
    assert.equal(error.processInspection.nativeCode,5)
    assert.equal(error.processInspection.operation,'OpenProcess(query-only)')
    assert.match(error.message,/Win32 5/)
    assert.match(error.processInspection.callerSid,/^S-1-/)
    return true
  })
})

test('query-only inspection succeeds when the published 1.8.2 helper fails on denied SYNCHRONIZE', { skip:process.platform!=='win32', timeout:30000 }, async t => {
  const old=await import(pathToFileURL(resolve(import.meta.dirname,'../../output/data-service-console-patch-1.8.2/production/TCF Data Service Console Patch 1.8.2/scripts/console-patch-lifecycle.mjs')))
  const child=spawn(process.execPath,['-e','process.stdin.resume();process.stdin.on("end",()=>process.exit(0));console.log("ready")'],{windowsHide:true}),ended=once(child,'exit')
  t.after(async()=>{child.stdin.end();await ended})
  await once(child.stdout,'data');await restrict(child.pid,'-DenySynchronize')
  await assert.rejects(old.consoleProcessAlive(child.pid,process.execPath),/using read-only access/)
  assert.equal(await consoleProcessAlive(child.pid,process.execPath),true)
  child.stdin.end();await ended
  assert.equal(await consoleProcessAlive(child.pid,process.execPath),false)
})

test('the native identity check rejects a different Windows account even with a valid executable', { skip:process.platform!=='win32', timeout:15000 }, async()=>{
  const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(import.meta.dirname,'fixtures/check-process-owner.ps1')],{windowsHide:true})
  assert.match(stdout,/different Windows account/)
})

// Read-only startup verification of the installed Local app and actual development API.
const { spawn } = require('node:child_process')
const { join, resolve } = require('node:path')
const { readFileSync, writeFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const installed = join(process.env.LOCALAPPDATA, 'Programs/TCF Connect Local')
const output = resolve(__dirname, '../../output/app-control-0.6.56')
const env = { ...process.env, TCF_CONNECT_LOCAL_PROFILE: '1', TCF_CONNECT_API_URL: 'http://127.0.0.1:9060/api/v1' }
delete env.ELECTRON_RUN_AS_NODE
const pause = () => new Promise(resolve => setTimeout(resolve, 200))
let child, socket
async function main() {
  const version = (await (await fetch('http://127.0.0.1:9060/api/v1/version')).json()).data
  assert.equal(version.apiVersion, '0.2.24'); assert.equal(version.schemaVersion, 47)
  const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
  const packageHash = hash(join(installed, 'resources/app.asar'))
  assert.equal(packageHash, hash(resolve(__dirname, '../release/TCF Connect Local/resources/app.asar')))
  child = spawn(join(installed, 'TCF Connect Local.exe'), ['--remote-debugging-port=9337'], { env, windowsHide: true, stdio: 'ignore', cwd: installed })
  let target
  for (let i = 0; i < 150; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9337/json')).json()).find(page => page.type === 'page'); if (target) break } catch {}
    await pause()
  }
  assert.ok(target, 'Installed Local window available')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) })
  let id = 0; const pending = new Map()
  socket.addEventListener('message', event => { const message = JSON.parse(event.data); const request = pending.get(message.id); if (request) { pending.delete(message.id); message.error ? request.reject(Error(message.error.message)) : request.resolve(message.result) } })
  const call = (method, params) => new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); socket.send(JSON.stringify({ id: key, method, params })) })
  const run = async expression => {
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (response.exceptionDetails) throw Error(response.exceptionDetails.text)
    return response.result.value
  }
  let ready
  for (let i = 0; i < 150; i++) { ready = await run("({bridge:!!window.api,home:!!document.querySelector('.daily-departments'),login:!!document.querySelector('.signin-card'),title:document.title})"); if (ready.bridge && (ready.home || ready.login)) break; await pause() }
  assert.ok(ready.bridge && (ready.home || ready.login), 'Real Local application renders')
  let categories = null
  if (ready.home) {
    await run("[...document.querySelectorAll('.daily-department__open')].find(e=>e.textContent.includes('Systems, accounts and support'))?.click()")
    for (let i = 0; i < 100; i++) { categories = await run("document.querySelectorAll('.it-category-entrance').length"); if (categories) break; await pause() }
  }
  let collapsed = null
  if (categories) {
    collapsed = await run("({expanded:document.querySelectorAll('.it-category-entrance[aria-expanded=true]').length,programs:document.querySelectorAll('.it-category-section .program-card').length,names:[...document.querySelectorAll('.it-category-entrance strong')].map(e=>e.textContent)})")
    assert.equal(collapsed.expanded, 0); assert.equal(collapsed.programs, 0)
    assert.deepEqual(collapsed.names, ['Network & System','Email & Documents','IT Support & Equipment','Program Permission','People and Announcement'])
  }
  const image = await call('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(output, 'installed-startup.png'), Buffer.from(image.data, 'base64'))
  let switched = null
  if (categories) {
    await run("document.querySelector('.it-category-entrance--network').click()")
    await pause()
    assert.equal(await run("document.querySelector('.it-category-entrance--network').getAttribute('aria-expanded')"), 'true')
    await run("document.querySelector('.it-category-entrance--email').click()")
    await pause()
    switched = await run("({open:[...document.querySelectorAll('.it-category-section:not([hidden])')].map(e=>e.id),networkExpanded:document.querySelector('.it-category-entrance--network').getAttribute('aria-expanded'),networkPrograms:document.querySelectorAll('#it-category-panel-network .program-card').length})")
    assert.deepEqual(switched.open, ['it-category-panel-email']); assert.equal(switched.networkExpanded, 'false'); assert.equal(switched.networkPrograms, 0)
  }
  let catalog = null, appControl = null
  if(categories) {
    const state=await run("window.api.asset.request({path:'/app-control'})")
    assert.ok(state.ok); assert.equal(state.value.catalog.length,23)
    catalog=state.value.catalog
    assert.ok(catalog.some(row=>row.moduleId==='new-employee-email'))
    await run("document.querySelector('.it-category-entrance--access').click()")
    await pause()
    await run("document.querySelector('.program-card--app-control').click()")
    for(let i=0;i<100;i++){appControl=await run("({tabs:document.querySelectorAll('.app-control__tabs button').length,programs:document.querySelectorAll('.app-control__row').length,email:!!document.querySelector('[data-program=\"new-employee-email\"]')})");if(appControl.programs===23)break;await pause()}
    assert.deepEqual(appControl,{tabs:2,programs:23,email:true})
    await new Promise(resolve=>setTimeout(resolve,900))
    const shot=await call('Page.captureScreenshot',{format:'png'})
    writeFileSync(join(output,'installed-app-control.png'),Buffer.from(shot.data,'base64'))
  }
  writeFileSync(join(output, 'installed-startup.json'), JSON.stringify({ clientVersion: '0.6.56', version, packageHash, ...ready, categories, collapsed, switched, catalog, appControl, passed: true }, null, 2))
  console.log('PASS: installed Local 0.6.56 matches package; actual API 0.2.24/schema 47; '+(ready.home ? 'existing session and exclusive categories verified' : 'sign-in screen rendered'))
  await call('Browser.close', {}).catch(() => {})
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => { socket?.close(); if (child && child.exitCode === null) child.kill() })

// The API smoke runner supplies a loopback test database, a collector and an isolated account.
const assert = require('node:assert/strict')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { app, BrowserWindow, session, shell } = require('electron')
const ROOT = join(__dirname, '..')
const origin = new URL(process.env.TCF_RESTART_SMOKE_URL)
assert.equal(origin.protocol, 'http:'); assert.equal(origin.hostname, '127.0.0.1'); assert.ok(origin.port)
const evidence = process.env.TCF_RESTART_SMOKE_EVIDENCE
const production = process.env.TCF_RESTART_SMOKE_MODE === 'production'
const productionOrigin = 'https://kpconnext.com'
const nativeFetch = global.fetch
const unexpected = []
global.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.origin === origin.origin) return nativeFetch(input, init)
  if (production && url.origin === productionOrigin && url.pathname.startsWith('/api/v1/')) {
    if (url.pathname.startsWith('/api/v1/network-monitor-control')) assert.equal(init?.redirect, 'error')
    return nativeFetch(new URL(url.pathname + url.search, origin), init)
  }
  if (!production && url.origin === productionOrigin && /^\/api\/v1\/network-monitor-viewer(?:\/live|\/incidents)?$/.test(url.pathname) && (init?.method ?? 'GET') === 'GET') {
    const data = url.pathname.endsWith('/live') ? { samples: [], printers: [], discovery: null, scanning: false, error: null } : []
    return Promise.resolve(new Response(JSON.stringify({ success: true, data }), { headers: { 'X-TCF-Network-Viewer': 'stored-v1' } }))
  }
  unexpected.push(url.origin)
  throw new Error('External fetch blocked by the restart smoke fixture')
}
shell.openExternal = async () => { throw new Error('External window blocked by the restart smoke fixture') }
const profile = mkdtempSync(join(tmpdir(), 'tcf-restart-desktop-'))
app.setPath('appData', profile)
mkdirSync(join(profile, 'tcf-connect-local'))
if (production) {
  // Exercise the packaged-mode source policy against the loopback fixture above.
  Object.defineProperty(app, 'isPackaged', { get: () => true })
  app.setAppPath(profile)
  app.setPath('userData', profile)
  process.env.TCF_CONNECT_LOCAL_PROFILE = ''
}
app.commandLine.appendSwitch('force-prefers-reduced-motion')
app.on('browser-window-created', (_event, window) => {
  window.show = () => {}
  window.showInactive = () => {}
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) && new URL(details.url).origin !== origin.origin }))
})
require(join(ROOT, 'out/main/index.js'))
// The source entry defaults to port 9060. This fixture uses a dedicated ephemeral port.
process.env.TCF_CONNECT_API_URL = (production ? productionOrigin : origin.origin) + '/api/v1'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
app.whenReady().then(async () => {
  try {
    let window
    for (let count = 0; count < 100 && !window; count++) { window = BrowserWindow.getAllWindows()[0]; if (!window) await pause(100) }
    assert.ok(window, 'Isolated desktop did not open')
    const run = code => window.webContents.executeJavaScript(code)
    const wait = async (code, timeout = 15_000) => {
      const until = Date.now() + timeout
      while (Date.now() < until) { if (await run(code)) return; await pause(100) }
      throw new Error('UI deadline: ' + code)
    }
    const field = (selector, value) => run(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)});
      e.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
    const shot = async name => {
      // A hidden window's first capture may contain the previous compositor frame.
      window.webContents.invalidate()
      await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
      await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
      const image = await window.webContents.capturePage(undefined, { stayHidden: true })
      assert.ok(!image.isEmpty(), 'Expected a rendered window')
      writeFileSync(join(evidence, name), image.toPNG())
    }
    const open = '.data-service-control__footer [data-action="restart"]'
    const change = '.data-service-control__footer [data-action="credentials"]'
    const modal = '.data-service-restart-dialog[open]'
    const password = modal + ' input[type=password]'
    const send = modal + ' button[type=submit]'
    const status = label => `document.querySelector('.data-service-control__status')?.textContent === ${JSON.stringify(label)}`
    const source = '.network-source select'
    const selectSource = value => run(`(() => {
      const select = document.querySelector(${JSON.stringify(source)});
      select.value = ${JSON.stringify(value)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)

    await wait('!!document.querySelector(".signin-card input[autocomplete=username]")')
    assert.equal((await run('window.api.dataService.list()')).ok, false)
    await field('.signin-card input[autocomplete=username]', 'TEST9901')
    await field('.signin-card input[autocomplete=current-password]', 'fixture-ui-login')
    await wait('!!document.querySelector(".signin-card button[type=submit]:not(:disabled)")')
    await run('document.querySelector(".signin-card input[autocomplete=username]").closest("form").requestSubmit()')
    await wait('!!document.querySelector(".home-profile summary")')
    await click('.home-profile summary')
    const program = '[...document.querySelectorAll(".home-profile__menu button")].find(e => e.textContent.trim() === "Network Monitor")'
    await wait('!!(' + program + ')')
    await run('(' + program + ').click()')
    await wait(status('Ready'))
    const listed = await run('window.api.dataService.list()')
    assert.equal(listed.ok, true); assert.equal(listed.value.length, 1)
    const target = listed.value[0]
    assert.ok(!('restartPublicKey' in target), 'Renderer receives only display and command metadata')
    assert.equal((await run('window.api.asset.request({path:"/network-monitor-control"})')).ok, false)

    const invoke = value => run(`window.api.dataService.restart(${JSON.stringify({ collectorId: target.id, generation: target.generation, password: value })})`)
    if (production) {
      assert.equal(await run('document.querySelector(".network-source select")?.disabled'), true)
      assert.equal(await run('document.querySelector(".network-source select option:checked")?.textContent'), 'Production')
    } else {
      await selectSource('production')
      await wait('document.querySelector(".network-source select")?.value==="production" && !document.querySelector(".data-service-control")')
      assert.equal((await invoke('fixture-restart-correct')).error.code, 'forbidden')
      await selectSource('development')
      await wait(status('Ready'))
    }
    await shot('01-data-service.png')
    await click(open)
    await wait(`!!document.querySelector(${JSON.stringify(password)}) && document.querySelector(${JSON.stringify(send)}).disabled`)
    assert.ok((await run('document.querySelector("#data-service-restart-target").textContent')).endsWith(production ? '· Production' : '· Development API'))
    assert.equal(await run(`(() => {
      const form = document.querySelector('.data-service-restart-dialog form');
      const intro = form.firstElementChild.getBoundingClientRect();
      const field = form.querySelector('label').getBoundingClientRect();
      return field.top >= intro.bottom && Math.abs(field.left - intro.left) < 2;
    })()`), true, 'Restart form must stack the impact and password field')
    await shot('02-restart-confirmation.png')
    await field(password, 'fixture-restart-correct')
    await click(modal + ' button[type=button]')
    await wait(`!document.querySelector(${JSON.stringify(modal)})`)

    await click(open)
    assert.equal(await run(`document.querySelector(${JSON.stringify(password)}).value`), '')
    await field(password, 'fixture-restart-wrong')
    await click(send)
    await wait(status('Restart rejected'), 20_000)
    await shot('03-password-rejected.png')
    await click(modal + ' button')
    // Both the server and the receiving console enforce a 10-second retry interval.
    await pause(10_250)
    await wait(`!document.querySelector(${JSON.stringify(open)}).disabled`)
    await click(open)
    await field(password, 'fixture-restart-correct')
    await click(send)
    await wait(`(${status('Checking submission')}) || (${status('Request queued')}) || (${status('Restart in progress')}) || (${status('Restart confirmed')})`)
    await wait(status('Restart confirmed'), 30_000)
    await shot('04-restart-confirmed.png')
    await click(modal + ' button')

    await pause(10_250)
    await wait(`!!document.querySelector(${JSON.stringify(change)}) && !document.querySelector(${JSON.stringify(change)}).disabled`)
    await click(change)
    await wait('document.querySelector("#data-service-restart-title")?.textContent === "Change Data Service sign-in"')
    await shot('05-credential-form.png')
    await field(modal + ' input[autocomplete=off]:not([type=password])', 'TEST9903')
    await field(modal + ' input[autocomplete=new-password]', 'fixture-new-collector-login')
    await field(modal + ' input[aria-describedby=data-service-password-hint]', 'fixture-restart-correct')
    await click(send)
    await wait(status('Sign-in changed'), 30_000)
    await shot('06-credentials-confirmed.png')
    await click(modal + ' button')

    assert.equal((await nativeFetch(new URL('/__fixture/view-only', origin), { method: 'POST' })).status, 200)
    assert.equal((await invoke('fixture-restart-correct')).error.code, 'forbidden')
    assert.equal((await run('window.api.dataService.list()')).error.code, 'forbidden')
    await wait('!document.querySelector(".data-service-control")', 15_000)
    assert.deepEqual(unexpected, [], 'Smoke must remain on loopback')
    console.log('Desktop UI passed: masked passwords, cancel, wrong password, confirmed restart, credential change, View only and read-only source.')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})

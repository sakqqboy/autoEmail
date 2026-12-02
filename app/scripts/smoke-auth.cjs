/** Visual and functional smoke test for the TCG Workspace login gate. */
const { mkdtempSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
const profile = mkdtempSync(join(tmpdir(), 'tcf-connect-auth-smoke-'))
const loginShot = join(root, 'out', 'login-smoke.png')
const homeShot = join(root, 'out', 'login-success-smoke.png')
const directoryShot = join(root, 'out', 'login-directory-smoke.png')
let loginRequests = 0
let loginDelayMs = 0
let directorySynced = false
app.setPath('userData', profile)

const token = [
  Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ eid: 'TH5002', role: 'HR', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url'),
  'smoke-signature'
].join('.')

const server = createServer((request, response) => {
  if (request.method === 'POST' && request.url === '/api/v1/workspace/directory/sync-tcg') {
    directorySynced = true
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ success: true, data: { runId: 'smoke-sync', startedAt: new Date().toISOString(), completedAt: new Date().toISOString(), received: 1, inserted: 1, updated: 0, unchanged: 0, deactivated: 0, failed: 0, resolvedAssignments: 1, partialAssignments: 0, unresolvedAssignments: 0 } }))
    return
  }
  if (request.method === 'GET' && request.url?.startsWith('/api/v1/')) {
    const path = request.url.slice('/api/v1'.length).split('?')[0]
    const required = new Set(['/health', '/version', '/auth/me', '/workspace/directory/employees', '/workspace/directory/catalog', '/workspace/directory/summary', '/mail-jobs/settings'])
    if (required.has(path) || path === '/app-control') {
      const employee = { id: 'smoke-employee', externalId: 'smoke-employee', employeeCode: 'TH5002', fullName: 'Surasak Nakngam', firstName: 'Surasak', lastName: 'Nakngam', nickname: null, email: 'smoke@example.com', status: 'Active', employmentStatus: 'Permanent', organizationUnitId: null, organizationUnitName: null, organizationUnitType: null, positionCode: null, positionName: 'IT Senior', assignmentResolution: 'RESOLVED', assignmentSource: 'API', externalEntityId: 'entity_tcf', externalDepartment: 'IT', externalTeamId: null, externalPosition: 'IT Senior', managerId: null, managerName: null, isActive: true, lastSyncedAt: new Date().toISOString() }
      const data = path === '/app-control' ? { disabled: [], enabled: [], canManage: true }
        : path === '/workspace/directory/employees' ? (directorySynced ? [employee] : [])
        : path === '/workspace/directory/catalog' ? { units: [], positions: [] }
        : path === '/workspace/directory/summary' ? { databasePath: 'smoke', schemaVersion: 5, employees: { total: directorySynced ? 1 : 0, active: directorySynced ? 1 : 0, inactive: 0, withEmail: directorySynced ? 1 : 0 }, assignments: { RESOLVED: directorySynced ? 1 : 0, PARTIAL: 0, UNRESOLVED: 0 }, lastSync: null }
        : {}
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ success: true, data }))
    } else response.writeHead(404).end()
    return
  }
  if (request.method === 'GET' && request.url === '/api/items/employees') {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end()
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify([{ id: 'smoke-employee', eid: 'TH5002', name: 'Surasak Nakngam', email: 'smoke@example.com', status: 'Active', employmentStatus: 'Permanent', entityId: 'entity_tcf', department: 'IT', designation: 'Senior' }]))
    return
  }

  if (request.method !== 'POST' || request.url !== '/api/auth/login') {
    response.writeHead(404).end()
    return
  }

  let body = ''
  request.on('data', (chunk) => { body += chunk })
  request.on('end', () => {
    loginRequests += 1
    const credentials = JSON.parse(body)
    setTimeout(() => {
    if (credentials.username !== '5002' || credentials.password !== 'smoke-password') {
      response.writeHead(401, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ error: 'Invalid username or password' }))
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({
      token,
      user: {
        id: 'smoke-employee',
        name: 'Surasak Nakngam',
        eid: 'TH5002',
        username: 'th5002',
        designation: 'IT Senior',
        role: 'HR',
        status: 'Active',
        email: 'smoke@example.com',
        entityId: 'entity_tcf'
      }
    }))
    }, loginDelayMs)
  })
})

server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Mock login server did not start.')
  process.env.TCG_WORKSPACE_API_URL = `http://127.0.0.1:${address.port}`
  process.env.TCF_CONNECT_API_URL = `http://127.0.0.1:${address.port}/api/v1`
  require(join(root, 'out', 'main', 'index.js'))

  app.whenReady().then(async () => {
    await new Promise((done) => setTimeout(done, 900))
    const window = BrowserWindow.getAllWindows()[0]
    let smokeStage = 'startup'
    window.webContents.on('console-message', (_event, _level, message) => {
      if (/error|exception|failed/i.test(message)) console.error('RENDERER:', message)
    })
    const waitFor = async (expression) => {
      const deadline = Date.now() + 12000
      while (Date.now() < deadline) {
        if (await window.webContents.executeJavaScript(expression)) return
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
      throw new Error('Timed out: ' + expression)
    }
    const enterCredentials = async (password) => {
      await window.webContents.executeJavaScript(`(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        for (const [selector, value] of [ ['input[autocomplete="username"]', '5002'], ['input[autocomplete="current-password"]', ${JSON.stringify(password)}] ]) {
          const input = document.querySelector(selector)
          set.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
      })()`)
      await window.webContents.executeJavaScript(`document.querySelector('.signin-card').requestSubmit()`)
    }
    try {
      await waitFor(`document.querySelector('.signin-title')?.textContent === 'Welcome back'`)
      const login = await window.webContents.executeJavaScript(`({
        title: document.querySelector('.signin-title')?.textContent,
        employeeLabel: document.querySelector('.signin-field span')?.textContent,
        passwordType: document.querySelector('input[autocomplete="current-password"]')?.type
      })`)
      writeFileSync(loginShot, (await window.webContents.capturePage()).toPNG())
      if (login.title !== 'Welcome back' || login.employeeLabel !== 'Employee ID' || login.passwordType !== 'password') {
        throw new Error(`Login screen was not ready: ${JSON.stringify(login)}`)
      }

      // A slow failure must keep the complete logo on screen, then reverse the
      // camera and restore a usable form. Repeated submissions must send once.
      loginDelayMs = 2400
      await enterCredentials('incorrect-smoke-password', true)
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'sliding'`)
      await window.webContents.executeJavaScript(`document.querySelector('.signin-card').requestSubmit()`)
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'verifying'`)
      const zoom = await window.webContents.executeJavaScript(`(() => {
        const image = document.querySelector('.login-page__photo')
        const box = image.getBoundingClientRect()
        const scale = box.width / 1672
        return { left: box.left + 390 * scale, right: box.left + 850 * scale,
          top: box.top + 100 * scale, bottom: box.top + 400 * scale,
          width: innerWidth, height: innerHeight, hidden: getComputedStyle(document.querySelector('.signin-card')).opacity === '0' }
      })()`)
      if (zoom.left < 0 || zoom.right > zoom.width || zoom.top < 0 || zoom.bottom > zoom.height || !zoom.hidden) {
        throw new Error('Logo is clipped or form still visible: ' + JSON.stringify(zoom))
      }
      writeFileSync(join(root, 'out', 'login-logo-zoom.png'), (await window.webContents.capturePage()).toPNG())
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'idle'`)
      const restored = await window.webContents.executeJavaScript(`({
        error: !!document.querySelector('.banner'),
        enabled: !document.querySelector('input[autocomplete="current-password"]').disabled,
        empty: document.querySelector('input[autocomplete="current-password"]').value === '',
        visible: getComputedStyle(document.querySelector('.signin-card')).opacity === '1',
        camera: getComputedStyle(document.querySelector('.login-page__photo')).transform,
        cameraAtRest: Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.login-page__photo')).transform).a - new DOMMatrix(document.querySelector('.login-page__photo').dataset.restTransform).a) < 0.00001,
        home: !!document.querySelector('.profile-card__welcome')
      })`)
      if (!restored.error || !restored.enabled || !restored.empty || !restored.visible || restored.home ||
          !restored.cameraAtRest || loginRequests !== 1) throw new Error('Failure did not restore sign-in: ' + JSON.stringify(restored))
      writeFileSync(join(root, 'out', 'login-failure-restored.png'), (await window.webContents.capturePage()).toPNG())
      loginDelayMs = 0

      await window.webContents.executeJavaScript(`
        (() => {
          const employee = document.querySelector('input[autocomplete="username"]')
          const password = document.querySelector('input[autocomplete="current-password"]')
          const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setValue.call(employee, '5002')
          employee.dispatchEvent(new Event('input', { bubbles: true }))
          setValue.call(password, 'smoke-password')
          password.dispatchEvent(new Event('input', { bubbles: true }))
        })()
      `)
      await window.webContents.executeJavaScript(`document.querySelector('.signin-card').requestSubmit()`)
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'zooming'`)
      if (await window.webContents.executeJavaScript(`!!document.querySelector('.profile-card__welcome')`)) throw new Error('Home mounted before the camera completed')
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'leaving'`)
      await waitFor(`!!document.querySelector('.auth-page--arriving')`)
      await waitFor(`!!document.querySelector('.profile-card__welcome') && !document.querySelector('.auth-page--arriving')`)

      const authenticated = await window.webContents.executeJavaScript(`(async () => ({
        title: document.querySelector('.profile-card__welcome')?.textContent,
        identity: document.querySelector('.home-profile__menu')?.textContent,
        hasPasswordField: Boolean(document.querySelector('input[type="password"]')),
        session: await window.api.auth.session()
      }))()`)
      writeFileSync(homeShot, (await window.webContents.capturePage()).toPNG())
      if (
        !authenticated.title?.includes('Welcome, Surasak Nakngam') ||
        !authenticated.identity.includes('TH5002') ||
        authenticated.hasPasswordField ||
        !authenticated.session.ok ||
        'token' in authenticated.session.value
      ) {
        throw new Error(`Authenticated home was not safe: ${JSON.stringify(authenticated)}`)
      }

      smokeStage = 'open departments'
      await window.webContents.executeJavaScript("document.querySelector('.daily-block--tools .daily-link').click()")
      await waitFor("!!document.querySelector('.daily-programs-dialog[open]')")
      await window.webContents.executeJavaScript(`
        [...document.querySelectorAll('button')].find(button => button.textContent.includes('View all departments')).click()
      `)
      await waitFor(`!!document.querySelector('[aria-label="Use HR services"]')`)
      await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Use HR services"]').click()`)
      await waitFor(`!!document.querySelector('.program-grid')`)
      smokeStage = 'open employee directory'
      await window.webContents.executeJavaScript(`
        [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Employee Directory')).click()
      `)
      await new Promise((done) => setTimeout(done, 250))
      await window.webContents.executeJavaScript(`
        [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Sync from TCG Workspace')).click()
      `)
      await new Promise((done) => setTimeout(done, 80))
      await window.webContents.executeJavaScript(`
        [...document.querySelectorAll('button')].find((button) => button.textContent.includes('Sync now')).click()
      `)
      await new Promise((done) => setTimeout(done, 450))
      const directory = await window.webContents.executeJavaScript(`({
        title: document.querySelector('.directory-title-row h1')?.textContent,
        rows: document.querySelectorAll('.directory-table tbody tr').length,
        result: document.querySelector('.sync-result')?.textContent
      })`)
      writeFileSync(directoryShot, (await window.webContents.capturePage()).toPNG())
      if (directory.title !== 'Employee Directory' || directory.rows !== 1 || !directory.result.includes('Directory synced')) {
        throw new Error(`Session-backed employee sync failed: ${JSON.stringify(directory)}`)
      }

      await window.webContents.executeJavaScript("document.querySelector('.directory-back').click()")
      await new Promise((done) => setTimeout(done, 80))
      await window.webContents.executeJavaScript("document.querySelector('.page__back').click()")
      await new Promise((done) => setTimeout(done, 80))

      await window.webContents.executeJavaScript(`(() => {
        window.__logoutPhases = []
        window.__logoutObserver = new MutationObserver(() => {
          const phase = document.querySelector('.login-page')?.dataset.phase
          if (phase && window.__logoutPhases.at(-1) !== phase) window.__logoutPhases.push(phase)
        })
        window.__logoutObserver.observe(document.getElementById('root'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] })
        document.querySelector('.home-profile').open = true; document.querySelector('.home-profile__signout').click()
      })()`)
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'logout-hold'`)
      const logoutStart = await window.webContents.executeJavaScript(`({
        hidden: getComputedStyle(document.querySelector('.signin-card')).opacity === '0',
        zoomed: document.querySelector('.login-page__photo').dataset.zoomed === 'true',
        inert: document.querySelector('.signin-card').inert,
        scale: new DOMMatrix(getComputedStyle(document.querySelector('.login-page__photo')).transform).a,
        source: document.querySelector('.login-page__photo').src
      })`)
      if (!logoutStart.hidden || !logoutStart.zoomed || !logoutStart.inert || logoutStart.scale > 1.00001 || !logoutStart.source.includes('login-photo-sharp')) throw new Error('Sign out did not start at the sharp zoomed wall: ' + JSON.stringify(logoutStart))
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'idle'`)
      const rememberedUsername = await window.webContents.executeJavaScript(`document.querySelector('input[autocomplete="username"]')?.value`)
      if (rememberedUsername !== '5002') throw new Error('The login screen did not remember the supplied username.')
      const removed = await window.webContents.executeJavaScript(`({ helper: !!window.api.passwordHelper, prompt: !!document.querySelector('.signin-helper-dialog'), password: document.querySelector('input[autocomplete="current-password"]')?.value })`)
      if (removed.helper || removed.prompt || removed.password) throw new Error('TCF Connect still exposes the extracted password helper.')
      const logoutPhases = await window.webContents.executeJavaScript(`(() => { window.__logoutObserver.disconnect(); return window.__logoutPhases })()`)
      if (logoutPhases.join(',') !== 'logout-hold,logout-returning,logout-reveal,idle') throw new Error('Wrong sign-out sequence: ' + logoutPhases)
      writeFileSync(join(root, 'out', 'logout-restored.png'), (await window.webContents.capturePage()).toPNG())
      const signedOut = await window.webContents.executeJavaScript("document.querySelector('.signin-title')?.textContent")
      if (signedOut !== 'Welcome back') throw new Error('Sign out did not return to the login screen.')

      window.webContents.debugger.attach('1.3')
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
      await enterCredentials('incorrect-smoke-password')
      await waitFor(`document.querySelector('.login-page')?.dataset.phase === 'idle' && !!document.querySelector('.banner')`)
      await enterCredentials('smoke-password')
      await waitFor(`!!document.querySelector('.profile-card__welcome') && !document.querySelector('.auth-page--arriving')`)
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
      window.webContents.debugger.detach()

      console.log('login:', JSON.stringify(login))
      console.log('authenticated:', JSON.stringify(authenticated))
      console.log('directory:', JSON.stringify(directory))
      console.log('screenshots:', loginShot, homeShot, directoryShot)
      console.log('AUTH SMOKE TEST PASSED')
      console.log('Camera framing, slow failure reversal, duplicate-submit guard, fast success arrival and reduced motion passed.')
      console.log('Sharp PNG and sign-out camera/card sequence passed:', logoutPhases)
      for (const openWindow of BrowserWindow.getAllWindows()) openWindow.destroy()
      server.close(() => app.quit())
    } catch (error) {
      console.error('AUTH SMOKE TEST FAILED AT', smokeStage, error)
      try {
        console.error('UI STATE:', await window.webContents.executeJavaScript(`({ phase: document.querySelector('.login-page')?.dataset.phase, dialog: document.querySelector('.signin-helper-dialog')?.textContent, error: document.querySelector('.banner')?.textContent, status: document.querySelector('.login-transition-status')?.textContent })`))
        writeFileSync(join(root, 'out', 'login-smoke-failed.png'), (await window.webContents.capturePage()).toPNG())
      } catch { /* The window may already be gone. */ }
      server.close(() => app.exit(1))
    }
  })
})

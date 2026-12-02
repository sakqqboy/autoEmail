/** Headless Electron verification against the production renderer. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const root = join(__dirname, '..')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'tcf-portal-')))
app.commandLine.appendSwitch('force-prefers-reduced-motion')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1672, height: 941, useContentSize: true, show: false,
    webPreferences: { preload: join(__dirname, 'smoke-portal-preload.cjs'), contextIsolation: true, sandbox: true, offscreen: true } })
  const errors = []
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message) })
  const evaluate = (code) => win.webContents.executeJavaScript(code)
  const waitFor = async (code) => {
    const end = Date.now() + 15000
    while (Date.now() < end) {
      if (await evaluate(code)) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('Timed out: ' + code)
  }
  const assert = async (code, message) => { if (!await evaluate(code)) throw new Error(message) }
  const click = async (selector) => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await new Promise((resolve) => setTimeout(resolve, 80)) }
  const search = async (value) => {
    await evaluate(`(() => { const input = document.querySelector('.home-search input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await new Promise((resolve) => setTimeout(resolve, 80))
  }
  try {
    await win.loadFile(join(root, 'out/renderer/index.html'))
    await waitFor(`!!document.querySelector('.signin-card')`)
    await assert(`!document.querySelector('.home')`, 'Portal is visible before sign-in')
    await evaluate(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; for (const [selector, value] of [['input[autocomplete="username"]', 'TEST001'], ['input[autocomplete="current-password"]', 'test-only']]) { const input = document.querySelector(selector); set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) } })()`)
    await evaluate(`document.querySelector('.signin-card').requestSubmit()`)
    await waitFor(`document.querySelectorAll('.dept').length === 5 && !document.querySelector('.auth-page--arriving')`)
    await evaluate(`document.fonts.ready.then(() => true)`)
    await waitFor(`[...document.querySelectorAll('.dept__badge')].every(image => image.complete && image.naturalWidth > 0)`)
    await assert(`!/[\u0E00-\u0E7F]/.test(document.querySelector('.home').innerText)`, 'Portal contains Thai UI text')
    for (const [width, height, name] of [[1672,941,'desktop'], [1280,800,'window'], [390,844,'mobile']]) {
      win.setContentSize(width, height)
      await new Promise((resolve) => setTimeout(resolve, 400))
      await assert(`document.querySelector('.home').scrollWidth <= innerWidth`, 'Horizontal overflow at ' + width)
      await assert(`[...document.querySelectorAll('.dept__actions button')].every(button => { const a=button.getBoundingClientRect(); const b=button.closest('.dept').getBoundingClientRect(); return a.left >= b.left && a.right <= b.right })`, 'Buttons escape their cards at ' + width)
      if (width >= 1280) await assert(`(() => { const cards = [...document.querySelectorAll('.dept')].map(card => card.getBoundingClientRect()); return cards[0].top === cards[2].top && cards[3].top === cards[4].top && cards[3].top > cards[0].top && cards[4].bottom < innerHeight })()`, 'Desktop layout is not 3 + 2 or clips cards')
      if (width >= 1280) await assert(`document.querySelector('.home-footer').getBoundingClientRect().bottom <= innerHeight + 1`, 'Footer is clipped at ' + width)
      writeFileSync(join(root, 'out', `portal-${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    win.setContentSize(1280, 800)
    await search('attendance')
    await assert(`document.querySelectorAll('.dept').length === 1 && document.querySelector('.dept__name').textContent === 'HR'`, 'Service search failed')
    await search('tax')
    await assert(`document.querySelector('.dept__name')?.textContent === 'Accounting'`, 'Description search failed')
    await search('zz-no-match')
    await assert(`!!document.querySelector('.home-empty')`, 'Missing empty search state')
    await click('.home-empty button')
    await click('[aria-label="Contact HR"]')
    await waitFor(`document.querySelector('.home-contact-list')?.textContent.includes('team@example.com')`)
    await click('[aria-label="Close contacts"]')
    await click('[aria-label="Contact Accounting"]')
    await waitFor(`document.querySelector('dialog[open]')?.textContent.includes('No contacts are listed')`)
    await click('[aria-label="Close contacts"]')
    await click('.home-nav button:last-child')
    await assert(`document.querySelectorAll('.home-service-list button').length === 4`, 'My Services missing tools')
    await click('[aria-label="Close dialog"]')
    await click('[aria-label="Notifications"]')
    await assert(`document.querySelector('dialog[open]')?.textContent.includes("caught up")`, 'Notifications failed')
    await click('[aria-label="Close dialog"]')
    await click('[aria-label="Use Accounting services"]')
    await waitFor(`!!document.querySelector('.tools__empty')`)
    await click('.page__back')
    await click('[aria-label="Use HR services"]')
    await waitFor(`document.querySelectorAll('.tool').length === 4`)
    await click('.page__back')
    await click('.home-profile summary')
    await click('.home-profile__menu button')
    await waitFor(`!!document.querySelector('.signin-card') && !document.querySelector('.home')`)
    if (errors.length) throw new Error(errors.join('\n'))
    console.log('PASS: sign-in gate, English UI, 3+2 layout, responsive bounds, service search, contacts, empty states, My Services, notifications, department navigation, sign-out. Screenshots: out/portal-{desktop,window,mobile}.png')
    app.exit(0)
  } catch (error) {
    console.error(error)
    writeFileSync(join(root, 'out', 'portal-failure.png'), (await win.webContents.capturePage()).toPNG())
    app.exit(1)
  }
})

/** Isolated daily-home regression test. Requires npm run dev:web; uses its fixture API only. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdir, writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

app.setPath('userData', join(app.getPath('temp'), `tcf-home-smoke-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 1400, show: false, webPreferences: { offscreen: true, contextIsolation: true, sandbox: true } })
  const errors = []
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message) })
  const run = (source) => win.webContents.executeJavaScript(source)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
  const waitFor = async (selector) => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return
      await settle()
    }
    throw new Error(`Timed out waiting for ${selector}: ${await run('document.body.innerText.slice(0, 1000)')}`)
  }
  const click = async (selector) => {
    await run(`document.querySelector(${JSON.stringify(selector)}).click()`)
    await settle()
  }
  const fill = async (selector, value, tag = 'input') => {
    await run(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(${tag === 'textarea' ? 'HTMLTextAreaElement' : 'HTMLInputElement'}.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`)
    await settle()
  }
  const signIn = async () => {
    await waitFor('input')
    await run(`(async () => { const { useAuth } = await import('/src/state/auth.ts'); await useAuth.getState().login('HOME-QA', 'fixture-only'); })()`)
    await waitFor('.daily-tool')
  }
  const screenshot = async (name) => {
    await run('document.fonts.ready.then(() => true)')
    await settle()
    await writeFile(join(__dirname, '../out', name), (await win.webContents.capturePage()).toPNG())
  }
  try {
    await mkdir(join(__dirname, '../out'), { recursive: true })
    await win.loadURL('http://127.0.0.1:5199/')
    await waitFor('.signin-card')
    await screenshot('scene-login.png')
    await signIn()
    const audioProbe = await run(`(async () => {
      const { scheduleInterfaceClick } = await import('/src/state/interactionFeedback.ts');
      const audio = new OfflineAudioContext(1, 8820, 44100);
      scheduleInterfaceClick(audio);
      const buffer = await audio.startRendering(); const samples = buffer.getChannelData(0);
      return { peak: Math.max(...samples.map(Math.abs)), tail: samples.slice(4410).some(value => value !== 0) };
    })()`)
    assert.ok(audioProbe.peak > .02 && audioProbe.peak <= .036)
    assert.equal(audioProbe.tail, false)
    assert.equal(await run('document.querySelectorAll(".daily-tool").length'), 3)
    assert.equal(await run('document.querySelectorAll(".daily-department").length'), 5)
    await screenshot('home-desktop.png')
    await run(`(async () => { const { useSession } = await import('/src/state/session.ts'); useSession.setState({ runUnsaved: true }); })()`)
    await click('[aria-label="Notifications"]')
    assert.equal(await run('document.querySelector(".home-dialog[open] .home-notification-list button").textContent.trim()'), 'Save your Attendance Mail Sender report')
    assert.deepEqual(await run(`(() => {
      const action = document.querySelector('.home-dialog[open] .home-notification-list button');
      const close = document.querySelector('.home-dialog[open] .home-dialog__head button');
      return { action: action ? getComputedStyle(action).color : null, close: close ? getComputedStyle(close).color : null };
    })()`), { action: 'rgb(255, 255, 255)', close: 'rgb(255, 255, 255)' })
    await screenshot('notification-colors.png')
    await click('.home-dialog[open] .home-dialog__head button')
    await run(`(async () => { const { useSession } = await import('/src/state/session.ts'); useSession.setState({ runUnsaved: false }); })()`)
    if (process.env.SMOKE_NOTIFICATIONS_ONLY === '1') {
      console.log('PASS: notification action and close text are legible. Screenshot: out/notification-colors.png')
      app.exit(0)
      return
    }
    win.setSize(1280, 800)
    await screenshot('home-1280.png')
    const assertFits = async () => {
      assert.deepEqual(await run(`(() => {
        const home = document.querySelector('.home');
        const elements = [...document.querySelectorAll('.daily-tool, .daily-department, .daily-panel, .daily-announcements, .daily-help')];
        return { scroll: home.scrollHeight > home.clientHeight + 1 || home.scrollWidth > home.clientWidth + 1,
          outside: elements.some(element => { const box = element.getBoundingClientRect(); return box.bottom > innerHeight || box.top < 0 || box.right > innerWidth; }) };
      })()`), { scroll: false, outside: false })
    }
    await assertFits()
    await click('.daily-block--tools .daily-link')
    assert.equal(await run('document.querySelectorAll(".daily-tool").length'), 3)
    await click('[aria-label="Next programs"]')
    assert.equal(await run('document.querySelector(".daily-tool h3").textContent'), 'Employee Directory')
    await assertFits()
    await click('.daily-block--tools .daily-link')
    assert.equal(await run('document.querySelector(".globe-backdrop__home-globe")'), null)
    assert.equal(await run('document.querySelector(".home-infinity")'), null)
    await waitFor('.daily-cosmic-logo video')
    assert.deepEqual(await run(`(() => {
      const video = document.querySelector('.daily-cosmic-logo video');
      return { ready: video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, width: video.videoWidth, height: video.videoHeight,
        muted: video.muted, loop: video.loop, autoplay: video.autoplay, paused: video.paused };
    })()`), { ready: true, width: 3840, height: 1950, muted: true, loop: true, autoplay: true, paused: false })
    const videoTime = await run('document.querySelector(".daily-cosmic-logo video").currentTime')
    await settle()
    assert.ok(await run('document.querySelector(".daily-cosmic-logo video").currentTime') > videoTime)
    await click('.home-profile summary')
    await click('[aria-label="Mute interface sounds"]')
    assert.equal(await run('localStorage.getItem("tcf-connect:interface-sound")'), 'off')
    await click('.home-profile summary')

    await fill('.home-topbar input[type="search"]', 'แจ้งปัญหาไอที')
    assert.equal(await run('document.querySelectorAll(".daily-tool").length'), 1)
    await fill('.home-topbar input[type="search"]', 'zz-no-match')
    assert.equal(await run('document.querySelectorAll(".daily-tool").length'), 0)
    await fill('.home-topbar input[type="search"]', '')
    await click('.daily-pin')
    assert.equal(await run('document.querySelectorAll(".daily-tool").length'), 2)
    await win.reload()
    await settle()
    await signIn()
    assert.equal(await run('document.querySelectorAll(".daily-tool").length'), 2)
    assert.equal(await run('document.querySelector(".home-sound").getAttribute("aria-pressed")'), 'false')
    await click('.home-profile summary')
    await click('[aria-label="Enable interface sounds"]')
    await click('.home-profile summary')

    await click('.daily-panel .daily-primary')
    assert.equal(await run('document.querySelector(".daily-dialog").open'), true)
    assert.equal(await run('document.querySelector(".daily-dialog [type=submit]").disabled'), true)
    await fill('.daily-dialog input', 'Employment certificate')
    await fill('.daily-dialog textarea', 'Please prepare an employment certificate.', 'textarea')
    await click('.daily-dialog [type=submit]')
    assert.equal(await run('document.querySelectorAll(".daily-request-list button").length'), 1)
    await click('.daily-request-list button')
    assert.equal(await run('document.querySelector(".daily-dialog textarea").value'), 'Please prepare an employment certificate.')
    await fill('.daily-dialog textarea', 'Please include my current job title.', 'textarea')
    await click('.daily-dialog [type=submit]')
    await win.reload()
    await settle()
    await signIn()
    assert.equal(await run('document.querySelectorAll(".daily-request-list button").length'), 1)
    await click('.daily-request-list button')
    assert.equal(await run('document.querySelector(".daily-dialog textarea").value'), 'Please include my current job title.')
    await click('.daily-dialog .home-dialog__head button')
    for (const title of ['System access request', 'Equipment support']) {
      await click('.daily-panel .daily-primary')
      await fill('.daily-dialog input', title)
      await fill('.daily-dialog textarea', 'Prepared for the department contact.', 'textarea')
      await click('.daily-dialog [type=submit]')
    }
    assert.equal(await run('document.querySelectorAll(".daily-request-list button").length'), 2)
    await click('[aria-label="Next requests"]')
    assert.equal(await run('document.querySelectorAll(".daily-request-list button").length'), 1)
    await click('[aria-label="Previous requests"]')
    await assertFits()

    await click('.home-navigation summary')
    await click('.home-nav button:nth-child(2)')
    assert.equal(await run('document.querySelectorAll(".dept").length'), 5)
    await screenshot('scene-departments.png')
    await click('.home-navigation summary')
    await click('.home-nav button:first-child')
    await click('.daily-department:nth-child(2) .daily-department__open')
    // The department opens on its category grid; HR seeds a single General
    // category holding all four tools, so open it before counting them.
    await waitFor('.dept-tile')
    await click('.dept-tile')
    await waitFor('.tool')
    assert.equal(await run('document.querySelectorAll(".tool").length'), 4)
    assert.equal(await run('document.querySelector(".daily-cosmic-logo")'), null)
    await screenshot('scene-hr.png')
    await run(`(async () => { const { useNavigation } = await import('/src/state/navigation.ts'); useNavigation.getState().goHome(); })()`)
    await settle()
    await waitFor('.daily-cosmic-logo video')
    await click('.daily-help')
    assert.equal(await run('document.querySelectorAll(".daily-dialog .home-service-list button").length'), 5)
    await click('.daily-dialog .home-dialog__head button')
    await click('.daily-block--tools .daily-link')
    await click('[aria-label="Pin Attendance Record"]')
    await click('.daily-block--tools .daily-link')
    for (let attempt = 0; attempt < 40 && await run('!!document.querySelector(".daily-feedback").textContent'); attempt++) await settle()
    win.setSize(1120, 720)
    await screenshot('home-minimum.png')
    await assertFits()
    win.setSize(1440, 900)
    await screenshot('home-neon.png')
    await assertFits()
    assert.deepEqual(errors, [])
    console.log('PASS: search, program pagination, pins across reload, draft validation/create/edit/reload, departments, help, sound preference, smooth 4K home logo playback, no scroll/overflow at desktop sizes. Screenshots: out/home-neon.png, out/home-minimum.png')
    app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
})

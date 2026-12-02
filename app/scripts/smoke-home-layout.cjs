/** Isolated visual/layout check. HOME_QA_RENDERER selects a built renderer; otherwise uses dev:web. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdir, writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

app.setPath('userData', join(app.getPath('temp'), `tcf-home-layout-${Date.now()}`))
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const renderer = process.env.HOME_QA_RENDERER
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { offscreen: true, contextIsolation: true, sandbox: true, ...(renderer ? { preload: join(__dirname, 'smoke-ui-preload.cjs') } : {}) } })
  const run = (source) => win.webContents.executeJavaScript(source)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 180))
  const waitFor = async (selector) => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return
      await settle()
    }
    throw new Error(`Timed out waiting for ${selector}`)
  }
  const capture = async (name) => {
    await run('document.fonts.ready.then(() => true)')
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await run("document.querySelector('.daily-cosmic-logo video')?.readyState >= 2")) break
      await settle()
    }
    const video = await run(`(() => { const v = document.querySelector('.daily-cosmic-logo video'); return { ready: v.readyState, time: v.currentTime, error: v.error?.message || null }; })()`)
    console.log('Globe video:', video)
    assert.ok(video.ready >= 2 && !video.error, JSON.stringify(video))
    await new Promise((resolve) => setTimeout(resolve, 700))
    await writeFile(join(__dirname, '../out', name), (await win.webContents.capturePage()).toPNG())
  }
  const assertFits = async () => {
    const finish = await run(`(() => {
      const video = getComputedStyle(document.querySelector('.daily-cosmic-logo video'));
      const colors = selector => [...document.querySelectorAll(selector)].map(card => getComputedStyle(card).borderTopColor);
      return { blend: video.mixBlendMode, filter: video.filter,
        halo: getComputedStyle(document.querySelector('.daily-cosmic-logo'), '::before').content,
        programs: colors('.daily-tool'), departments: colors('.daily-department') };
    })()`)
    assert.equal(finish.blend, 'normal')
    assert.equal(finish.halo, 'none')
    assert.ok(finish.filter.includes('brightness(0.82)') && !finish.filter.includes('drop-shadow'), finish.filter)
    assert.equal(new Set(finish.programs).size, 1, 'Frequently used cards should share the Document Request border colour')
    assert.ok(finish.departments.every((color) => color !== 'rgba(0, 0, 0, 0)'), 'department borders should remain visible')
    assert.equal(await run("document.querySelectorAll('.daily-card__arrow').length"), 0)
    assert.equal(await run(`(() => [...document.querySelectorAll('.daily-tool__open')].some(card => {
      const box = card.getBoundingClientRect();
      return [...card.children].some(child => { const part = child.getBoundingClientRect(); return part.left < box.left - 1 || part.right > box.right + 1 || part.bottom > box.bottom + 1 || part.top < box.top - 1; });
    }))()`), false, 'program artwork and labels must stay inside their cards')
    assert.deepEqual(await run(`(() => {
      const home = document.querySelector('.home');
      const elements = [...document.querySelectorAll('.daily-hero, .daily-tool, .daily-department, .daily-panel, .daily-announcements, .daily-help')];
      return { scroll: home.scrollHeight > home.clientHeight + 1 || home.scrollWidth > home.clientWidth + 1,
        outside: elements.some(element => { const box = element.getBoundingClientRect(); return box.bottom > innerHeight || box.top < 0 || box.right > innerWidth || box.left < 0; }) };
    })()`), { scroll: false, outside: false })
    const alignment = await run(`(() => {
      const heading = document.querySelector('.profile-card__welcome').getBoundingClientRect();
      const tagline = document.querySelector('.profile-card__promise').getBoundingClientRect();
      const frame = document.querySelector('.daily-cosmic-logo').getBoundingClientRect();
      const anchor = document.querySelector('.daily-hero__motto span').getBoundingClientRect();
      const pictureWidth = Math.min(frame.width, frame.height * 3840 / 1950);
      const orbitX = frame.left + (frame.width - pictureWidth) / 2 + pictureWidth * .975;
      return { taglineDifference: Math.abs(heading.width - tagline.width), orbitDifference: Math.abs(orbitX - anchor.left - anchor.width / 2), underline: getComputedStyle(document.querySelector('.profile-card__brandline'), '::after').content };
    })()`)
    assert.ok(alignment.taglineDifference < 1, JSON.stringify(alignment))
    assert.ok(alignment.orbitDifference < 1, JSON.stringify(alignment))
    assert.equal(alignment.underline, 'none')
    console.log('Alignment:', alignment)
  }
  try {
    await mkdir(join(__dirname, '../out'), { recursive: true })
    if (renderer) await win.loadFile(renderer)
    else {
      await win.loadURL('http://127.0.0.1:5199/')
      await waitFor('.signin-card')
      await run(`(async () => { const { useAuth } = await import('/src/state/auth.ts'); await useAuth.getState().login('HOME-LAYOUT-QA', 'fixture-only'); })()`)
    }
    await waitFor('.daily-hero')
    win.setSize(1441, 900)
    await settle()
    win.setSize(1440, 900)
    await capture('home-layout-1440.png')
    await assertFits()
    assert.deepEqual(await run(`([...document.querySelectorAll('.daily-tool h3')].map((title) => title.textContent.trim()))`), [
      'Document Request', 'IT Issue Case Report', 'HR ASSET'
    ])
    assert.equal(await run(`(() => {
      const cards = [...document.querySelectorAll('.daily-tool')]
      const source = (name) => cards.find((card) => card.textContent.includes(name))?.querySelector('.service-artwork')?.getAttribute('src') || ''
      return source('Document Request').includes('program-document-request') &&
        source('IT Issue Case Report').includes('program-it-issue-report') &&
        source('HR ASSET').includes('program-asset')
    })()`), true)
    await run(`([...document.querySelectorAll('.daily-block--tools .daily-link')].find((button) => button.textContent.includes('View all'))).click()`)
    await waitFor('.daily-programs-dialog[open]')
    assert.equal(await run("document.querySelectorAll('.daily-programs-dialog__group').length"), 5)
    assert.equal(await run("document.querySelectorAll('.daily-program-card').length"), 19)
    await new Promise((resolve) => setTimeout(resolve, 300))
    win.webContents.invalidate()
    await writeFile(join(__dirname, '../out/home-all-programs.png'), (await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.daily-programs-dialog [aria-label=\"Close all programs\"]').click()")
    await settle()
    await run("document.querySelector('.daily-tool__open').click()")
    await waitFor('.daily-dialog[open]')
    assert.equal(await run("document.querySelector('.daily-dialog input')?.value"), 'Document request')
    await run("document.querySelector('.daily-dialog [aria-label=\"Close dialog\"]').click()")
    await settle()
    await run(`import('/src/state/navigation.ts').then(({ useNavigation }) => useNavigation.getState().openModule('asset-hr'))`)
    await settle()
    await settle()
    await run(`import('/src/state/navigation.ts').then(({ useNavigation }) => useNavigation.getState().goHome())`)
    await waitFor('.daily-tool')
    assert.equal(await run("document.querySelector('.daily-tool h3').textContent.trim()"), 'HR ASSET')
    win.setSize(1120, 720)
    await capture('home-layout-1120.png')
    await assertFits()
    console.log('PASS: home fits at 1440x900 and 1120x720')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})

const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

process.env.SMOKE_NEW_STARTER = '1'
app.disableHardwareAcceleration()
app.setPath('userData', join(app.getPath('temp'), `tcf-welcome-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1120, height: 800, show: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true,
      sandbox: true, preload: join(__dirname, 'smoke-ui-preload.cjs') } })
  const run = (source) => win.webContents.executeJavaScript(source)
  const wait = async (source) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(source)) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Timed out: ${source}`)
  }
  try {
    await win.loadFile(join(__dirname, '../out/renderer/index.html'))
    await wait("document.querySelector('.new-starter-welcome[open]')?.textContent.includes('Emily Chen')")
    const welcome = await run("document.querySelector('.new-starter-welcome').textContent")
    assert.match(welcome, /Welcome to TCF/)
    assert.match(welcome, /Marketing Specialist/)
    assert.match(welcome, /Marketing Department/)
    const announcements = await run("[...document.querySelectorAll('.daily-announcements__ticker')].map(node=>node.textContent)")
    assert.equal(announcements.length, 1)
    assert.match(announcements[0], /Welcome to TCF/)
    await new Promise((resolve) => setTimeout(resolve, 600))
    win.webContents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 250))
    await writeFile(join(__dirname, '../out/new-starter-welcome.png'), (await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.new-starter-welcome__hello').click()")
    await wait("document.querySelector('.chat-dock.is-open.has-thread')?.textContent.includes('Emily Chen')")
    await win.webContents.reload()
    await wait("document.querySelector('.daily-announcements__ticker')")
    assert.equal(await run("Boolean(document.querySelector('.new-starter-welcome[open]'))"), false)
    console.log('PASS: first opening shows welcome; real department announcement remains; Say hello opens chat; welcome stays closed on same-day reload.')
    app.quit()
  } catch (error) { console.error(error); app.exit(1) }
})

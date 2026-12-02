/** Visual and interaction check for Attendance Record. Requires npm run dev:web. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdir, writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

app.setPath('userData', join(app.getPath('temp'), `tcf-attendance-smoke-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true, contextIsolation: true, sandbox: true } })
  const errors = []
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message) })
  const run = (source) => win.webContents.executeJavaScript(source)
  const waitFor = async (selector) => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Timed out waiting for ${selector}`)
  }
  try {
    await win.loadURL('http://127.0.0.1:5199/')
    await waitFor('.signin-card')
    await run(`(async () => { const { useAuth } = await import('/src/state/auth.ts'); await useAuth.getState().login('TH5002', 'fixture-only'); })()`)
    await waitFor('.daily-tool')
    await run(`([...document.querySelectorAll('.daily-tool')].find(card => card.textContent.includes('Attendance Record'))?.querySelector('.daily-tool__open')).click()`)
    await waitFor('.attendance-record__table')
    assert.equal(await run(`document.querySelector('.daily-dialog').open`), true)
    assert.equal(await run(`document.querySelectorAll('.attendance-record__filters select')[1].options.length`), 2)
    assert.equal(await run(`document.querySelectorAll('.attendance-record__table tbody tr').length`), 30)
    assert.match(await run(`document.querySelector('.attendance-record__person strong').textContent`), /Preview User/)
    const rect = await run(`(() => { const box = document.querySelector('.daily-dialog').getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height, viewportWidth: innerWidth, viewportHeight: innerHeight, display: getComputedStyle(document.querySelector('.daily-dialog')).display }; })()`)
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= rect.viewportWidth && rect.y + rect.height <= rect.viewportHeight, JSON.stringify(rect))
    await run(`document.querySelector('.daily-dialog').style.animation = 'none'`)
    await new Promise((resolve) => setTimeout(resolve, 500))
    await mkdir(join(__dirname, '../out'), { recursive: true })
    await writeFile(join(__dirname, '../out/attendance-record.png'), (await win.webContents.capturePage()).toPNG())
    assert.deepEqual(errors, [])
    console.log('PASS: current 21-20 period, authorized employee selector, daily rows and attendance summary. Screenshot: out/attendance-record.png')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})

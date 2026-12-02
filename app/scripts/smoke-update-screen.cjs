const { app, BrowserWindow, ipcMain } = require('electron')
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const assert = require('node:assert/strict')
app.setPath('userData', join(app.getPath('temp'), 'tcf-update-screen-' + Date.now()))
let state = { phase: 'downloading', message: 'Downloading the required update…', progress: 48, version: '0.6.7' }
ipcMain.handle('update:status', () => state)
ipcMain.handle('update:retry', () => { state = { phase: 'checking', message: 'Checking for updates…', progress: null } })
ipcMain.handle('update:quit', () => app.quit())
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1120, height: 720, show: false, webPreferences: {
    offscreen: true, preload: join(__dirname, '../out/preload/index.js'), sandbox: true, contextIsolation: true
  } })
  try {
    await win.loadFile(join(__dirname, '../release/TCF Connect/resources/app.asar/out/renderer/index.html'), { query: { startupUpdate: '1' } })
    const run = (script) => win.webContents.executeJavaScript(script)
    const until = async (script) => {
      for (let i = 0; i < 60; i++) { if (await run(script)) return; await new Promise((resolve) => setTimeout(resolve, 150)) }
      throw new Error('Screen did not reach expected state')
    }
    await until("document.body.innerText.includes('48%')")
    assert.equal(await run("document.querySelectorAll('input').length"), 0)
    assert.equal(await run('document.documentElement.scrollWidth > innerWidth'), false)
    await run('document.fonts.ready.then(() => true)')
    await new Promise((resolve) => setTimeout(resolve, 1200))
    win.webContents.invalidate()
    writeFileSync(join(__dirname, '../out/update-downloading.png'), (await win.webContents.capturePage()).toPNG())
    state = { phase: 'error', message: 'The downloaded update failed its integrity check. Try again.', progress: null }
    await until("document.body.innerText.includes('Update required')")
    assert.equal(await run("document.querySelectorAll('input').length"), 0)
    await run("[...document.querySelectorAll('button')].find((button) => button.textContent === 'Try again').click()")
    await until("document.body.innerText.includes('Checking for updates')")
    console.log('PASS: update progress, blocked sign-in, error and explicit retry.')
    app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
})

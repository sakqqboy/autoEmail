// Exercise the real main/preload bundle with an empty, isolated local profile.
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdirSync } = require('node:fs')
const assert = require('node:assert/strict')
const root = join(app.getPath('temp'), `tcf-background-smoke-${Date.now()}`)
mkdirSync(root, { recursive: true })
app.setPath('appData', root)
app.setPath('userData', join(root, 'profile'))
process.env.TCF_CONNECT_LOCAL_PROFILE = '0'
process.env.TCF_CONNECT_API_URL = 'http://127.0.0.1:9060/api/v1'
delete process.env.ELECTRON_RENDERER_URL
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const timeout = setTimeout(() => { console.error('FAIL: Background smoke timed out'); app.exit(1) }, 50000)
app.on('browser-window-created', (_event, window) => {
  window.webContents.on('did-fail-load', (_event, code, message) => console.error('Load failed', code, message))
  window.webContents.on('render-process-gone', (_event, details) => console.error('Renderer gone', details.reason))
})
require('../out/main/index.js')
app.whenReady().then(async () => {
  try {
    let win
    for (let n = 0; n < 150; n++) {
      win = BrowserWindow.getAllWindows()[0]
      if (win && win.webContents.getURL() && !win.webContents.isLoading()) break
      await pause(100)
    }
    // The harness is launched with SW_HIDE. Exercise the normal reopen handler
    // to make the window visible after that first OS-hidden show call.
    app.emit('second-instance')
    await pause(300)
    assert.ok(win && win.isVisible(), 'main window opened: ' + JSON.stringify(BrowserWindow.getAllWindows().map(w => ({ visible: w.isVisible(), url: w.webContents.getURL(), loading: w.webContents.isLoading() }))))
    await win.webContents.executeJavaScript('window.backgroundSmokeTicks = 0; setInterval(() => window.backgroundSmokeTicks++, 50)')
    win.close()
    await pause(300)
    assert.equal(win.isDestroyed(), false, 'X preserves the running window')
    assert.equal(win.isVisible(), false, 'X hides the window')
    assert.ok(await win.webContents.executeJavaScript('window.backgroundSmokeTicks >= 3'), 'hidden renderer timers continue')
    app.emit('second-instance')
    await pause(100)
    assert.equal(win.isVisible(), true, 'opening the app restores the existing window')
    assert.equal(BrowserWindow.getAllWindows().length, 1)
    clearTimeout(timeout)
    app.once('will-quit', () => console.log('PASS: real tray/main; X hides; hidden timers run; reopen restores; explicit quit exits. Isolated local profile.'))
    app.quit()
  } catch (error) { console.error(error); app.exit(1) }
})

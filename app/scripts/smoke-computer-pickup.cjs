const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')
app.disableHardwareAcceleration()
process.env.SMOKE_VIEWER = 'hr'
process.env.SMOKE_COMPUTER_DEMO = '1'
process.env.SMOKE_COMPUTER_HR = '1'
app.setPath('userData', join(app.getPath('temp'), `tcf-pickup-smoke-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 900, show: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required', preload: join(__dirname, 'smoke-ui-preload.cjs') } })
  const run = source => win.webContents.executeJavaScript(source)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const wait = async source => { for (let n=0;n<80;n++) { if(await run(source)) return; await pause(250) } throw Error('Timed out: '+source) }
  const capture = async name => { win.webContents.invalidate(); await pause(250); await writeFile(join(__dirname,'../out',name),(await win.webContents.capturePage()).toPNG()) }
  try {
    await win.loadFile(join(__dirname,'../out/renderer/index.html'))
    await wait("!!document.querySelector('.daily-department__open')")
    await pause(1500)
    assert.equal(await run("document.querySelectorAll('.computer-notification').length"),0)
    await run("window.pickupSounds=[]; const originalSound=AudioParam.prototype.setValueAtTime; AudioParam.prototype.setValueAtTime=function(value,time){window.pickupSounds.push(value);return originalSound.call(this,value,time)}; true")
    await run('window.computerSmoke.ready(1)')
    await wait("document.querySelector('.computer-notification')?.textContent.includes('READY FOR PICKUP')")
    const message = await run("document.querySelector('.computer-notification').textContent")
    assert.ok(message.includes('Narin Sample (computer.demo01@example.invalid)'))
    assert.ok(message.includes('Please collect it from the IT department.'))
    assert.ok(!message.includes('DemoOnly!'))
    await wait('[523,659,784].every(note=>window.pickupSounds.includes(note))')
    await wait('window.computerSmoke.nativeNotices().includes(1)')
    await pause(1400)
    assert.equal(await run("(() => { const r=document.querySelector('.computer-notification').getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth })()"),true)
    assert.equal(await run("(() => { const e=document.querySelector('.computer-notification__open'); const r=e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x+20,r.y+20)) })()"),true)
    await capture('hr-computer-pickup-notification.png')
    await run("document.querySelector('.computer-notification__open').click()")
    await wait("!!document.querySelector('.computer-pickup-dialog[open]')")
    assert.equal(await run("!!document.querySelector('.computer-workspace')"),false)
    await capture('hr-computer-pickup-details.png')
    await run("document.querySelector('[aria-label=\"Close pickup details\"]').click(); window.computerSmoke.openNative()")
    await wait("!!document.querySelector('.computer-pickup-dialog[open]')")
    await run('window.computerSmoke.offline(true)')
    await pause(800)
    await run('window.computerSmoke.offline(false)')
    await pause(1700)
    assert.equal(await run('window.computerSmoke.nativeNotices().length'),1)
    await run('window.computerSmoke.complete(1)')
    await wait("document.querySelector('.computer-pickup-dialog').textContent.includes('No computers are currently waiting')")
    console.log('PASS: HR receives English name/email pickup notice and configured sound; desktop delivery requested; opens safe HR details; no duplicates on reconnect; completion removes pickup.')
    app.quit()
  } catch(error) { console.error(error); app.exit(1) }
})

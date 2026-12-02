const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')
app.disableHardwareAcceleration()
process.env.SMOKE_VIEWER = 'it'
process.env.SMOKE_COMPUTER_DEMO = '1'
process.env.SMOKE_NOTIFICATION_BADGES = '1'
app.setPath('userData', join(app.getPath('temp'), `tcf-badges-smoke-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 1000, show: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, sandbox: true,
      preload: join(__dirname, 'smoke-ui-preload.cjs') } })
  const run = source => win.webContents.executeJavaScript(source)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const wait = async source => { for(let n=0;n<100;n++){if(await run(source))return;await pause(200)}throw Error('Timed out: '+source) }
  const count = label => `Number(document.querySelector('[aria-label${label === 'Chat' ? '^' : ''}="${label}"] .home-badge')?.textContent || 0)`
  const chat = count('Chat'), bell = count('Notifications')
  try {
    await win.loadFile(join(__dirname, '../out/renderer/index.html'))
    await wait(`${chat} === 2 && ${bell} === 11`)
    await pause(1000)
    win.webContents.invalidate(); await pause(250)
    await writeFile(join(__dirname,'../out/notification-header-badges.png'),(await win.webContents.capturePage()).toPNG())
    assert.equal(await run("localStorage.getItem('tcf-connect:interface-sound')"),'off')
    await run("document.querySelector('[aria-label=Notifications]').click()")
    await wait("document.querySelectorAll('.service-notifications__item').length === 11")
    assert.ok(await run("document.querySelector('.service-notifications').textContent.includes('Narin Sample')"))
    assert.equal(await run("document.querySelector('.service-notifications').textContent.includes('DemoOnly!')"),false)
    await pause(800)
    win.webContents.invalidate(); await pause(250)
    await writeFile(join(__dirname,'../out/notification-badges.png'),(await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.service-notifications__read').click()")
    await wait(`${bell} === 0`)
    assert.equal(await run(chat),2)
    await run("document.querySelector('[aria-label=\"Close dialog\"]').click(); window.computerSmoke.arrive()")
    await wait(`${bell} === 1`)
    await run("[...document.querySelectorAll('.daily-department__open')].find(el=>el.textContent.includes('Systems, accounts and support')).click()")
    await wait("!!document.querySelector('.portal-header')")
    assert.equal(await run(bell),1)
    assert.equal(await run(chat),2)
    await run("document.querySelector('[aria-label^=Chat]').click()")
    await wait("!!document.querySelector('.chat-people button')")
    // This isolated window is hidden; emulate foreground focus for the read receipt.
    await run("document.hasFocus=()=>true; Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'}); true")
    await run("document.querySelector('.chat-people button').click()")
    await wait(`${chat} === 0`)
    assert.equal(await run(bell),1)
    await run("document.querySelector('[aria-label=\"Close chats\"]').click(); document.querySelector('[aria-label=Notifications]').click()")
    await wait("!!document.querySelector('.home-dialog[open] .service-notifications__read')")
    await run("[...document.querySelectorAll('.service-notifications__item')].find(el=>el.textContent.includes('New Arrival Sample')).click()")
    await wait("!!document.querySelector('.computer-workspace')")
    await wait(`${bell} === 0`)
    console.log('PASS: chat counts unread messages, bell counts service updates independently on home/department/tool; works muted; read acknowledgement and new arrival update counts; reading chat leaves bell unchanged; bell opens computer queue.')
    app.quit()
  } catch(error){console.error(error);app.exit(1)}
})

/** Exercise the rendered cards, profile change event and placement under Chat. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')
app.setPath('userData', join(app.getPath('temp'), `tcf-members-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: {
    offscreen: true, backgroundThrottling: false, contextIsolation: true, sandbox: true,
    preload: join(__dirname, 'smoke-ui-preload.cjs')
  } })
  const run = (code) => win.webContents.executeJavaScript(code)
  const waitFor = async (code) => {
    for (let n = 0; n < 80; n++) {
      if (await run(code)) return
      await new Promise((done) => setTimeout(done, 100))
    }
    throw new Error(`Timed out: ${code}`)
  }
  try {
    await win.loadFile(join(__dirname, '../out/renderer/index.html'))
    await waitFor("[...document.querySelectorAll('.daily-department__open')].some(b => b.textContent.includes('People, attendance and announcements'))")
    for (let attempt = 0; attempt < 4; attempt++) {
      await run("[...document.querySelectorAll('.daily-department__open')].find(b => b.textContent.includes('People, attendance and announcements')).click()")
      await new Promise((done) => setTimeout(done, 800))
      if (await run("Boolean(document.querySelector('.member-card'))")) break
    }
    await waitFor("document.querySelectorAll('.member-card__attendance-label').length === 6 && !document.querySelector('.member-presence-dot.is-unknown')")
    await new Promise((done) => setTimeout(done, 600))
    const inspect = () => run(`(() => ({
      legend: document.querySelector('.member-presence-legend').textContent,
      rows: [...document.querySelectorAll('.member-card')].map(card => {
        const chat = card.querySelector('.member-card__message').getBoundingClientRect()
        const label = card.querySelector('.member-card__attendance-label')
        const text = label.getBoundingClientRect()
        const avatar = card.querySelector('.member-card__avatar')
        return { name: card.querySelector('strong').textContent, label: label.textContent,
          presence: avatar.getAttribute('aria-label'),
          color: getComputedStyle(card.querySelector('.member-card__presence')).backgroundColor,
          belowChat: text.top >= chat.bottom, centered: Math.abs((text.left + text.right) / 2 - (chat.left + chat.right) / 2) < 1,
          noOverflow: card.scrollWidth <= card.clientWidth + 1 }
      })
    }))()`)
    const before = await inspect()
    assert.equal(before.rows.length, 6)
    assert.deepEqual([...new Set(before.rows.map(r => r.label))].sort(), ['At office', 'Leave', 'No record'])
    assert(before.rows.every(row => row.belowChat && row.centered && row.noOverflow))
    assert(before.legend.includes('Available / Online') && before.legend.includes('Busy') && before.legend.includes('Offline'))
    const leave = before.rows.find(row => row.label === 'Leave')
    assert(leave.presence.includes('Busy'), 'Leave must not override a chosen Busy profile status')
    await run(`(() => {
      document.querySelector('.home-profile').open = true
      const select = document.querySelector('select[aria-label="Presence status"]')
      select.value = 'offline'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await waitFor("[...document.querySelectorAll('.member-card__avatar')].some(a => a.getAttribute('aria-label') === 'Piyatida Kalaboot, profile status: Offline')")
    const after = await inspect()
    const own = after.rows.find(row => row.name === 'Piyatida Kalaboot')
    assert.equal(own.label, 'At office', 'Changing profile status must not change attendance')
    const profileColor = await run("getComputedStyle(document.querySelector('.home-avatar .home-presence-light')).backgroundColor")
    assert.equal(own.color, profileColor)
    await run("document.querySelector('.home-profile').open = false")
    await writeFile(join(__dirname, '../out/department-members-1280.png'), (await win.webContents.capturePage()).toPNG())
    win.setSize(1000, 720)
    await new Promise((done) => setTimeout(done, 250))
    assert((await inspect()).rows.every(row => row.belowChat && row.centered && row.noOverflow))
    await writeFile(join(__dirname, '../out/department-members-1000.png'), (await win.webContents.capturePage()).toPNG())
    console.log('DEPARTMENT MEMBERS SMOKE PASSED: 3 attendance states, matching profile colors, immediate profile update, labels below Chat at 1280px and 1000px.')
    app.quit()
  } catch (error) { console.error(error); app.exit(1) }
})

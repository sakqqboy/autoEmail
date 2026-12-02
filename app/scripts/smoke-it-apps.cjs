/** UI regression check for the IT department's View all apps button. Requires npm run dev:web. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')

const root = join(__dirname, '..')

app.setPath('userData', join(app.getPath('temp'), `tcf-it-apps-smoke-${Date.now()}`))
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { offscreen: true, contextIsolation: true, sandbox: true } })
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
    await run(`(async () => {
      const originalEmployees = window.api.organization.employees
      window.api.organization.employees = async () => {
        const result = await originalEmployees()
        if (!result.ok) return result
        return { ...result, value: result.value.map((person) => ({
          ...person,
          organizationUnitId: null,
          organizationUnitName: 'Information Technology',
          organizationUnitType: 'DEPARTMENT',
          externalDepartment: 'Information Technology',
          externalTeamId: null
        })) }
      }
      const { useAuth } = await import('/src/state/auth.ts')
      await useAuth.getState().login('TH5002', 'fixture-only')
      const { useNavigation } = await import('/src/state/navigation.ts')
      useNavigation.getState().openDepartment('it')
    })()`)
    await waitFor('.programs-panel__all')
    assert.equal(await run(`document.querySelector('.programs-panel__all').textContent.trim()`), 'View all apps')
    await run(`document.querySelector('.programs-panel__all').click()`)
    await waitFor('.department-apps-dialog[open]')
    assert.equal(await run(`document.querySelector('#department-apps-title').textContent.trim()`), 'All system apps')
    assert.equal(await run(`document.querySelectorAll('.department-apps-dialog__group').length`), 5)
    assert.equal(await run(`document.querySelectorAll('.department-apps-dialog__grid .program-card').length`), 16)
    assert.equal(await run(`document.querySelectorAll('.department-apps-dialog .program-card.is-locked').length`), 0)
    assert.match(await run(`document.querySelector('.department-apps-dialog header p').textContent`), /16 apps across all departments/)
    assert.equal(await run(`(() => {
      const grid = document.querySelector('.department-apps-dialog__grid')
      return getComputedStyle(grid).gridTemplateColumns.split(' ').length
    })()`), 1)
    assert.equal(await run(`(() => {
      const cards = [...document.querySelectorAll('.department-apps-dialog__grid .program-card')]
      return cards.every((card) => {
        const image = card.querySelector('.program-card__icon img')
        const name = card.querySelector('.program-card__body > strong')?.textContent.trim()
        const summary = card.querySelector('.program-card__summary')?.textContent.trim()
        return image?.complete && image.naturalWidth > 0 && Boolean(name) && Boolean(summary)
      })
    })()`), true)
    assert.equal(await run(`(() => {
      const card = [...document.querySelectorAll('.department-apps-dialog .program-card')]
        .find((item) => item.textContent.includes('Attendance Mail Sender'))
      return Boolean(card && !card.classList.contains('is-locked') && !card.disabled)
    })()`), true)
    assert.equal(await run(`(() => {
      const card = [...document.querySelectorAll('.department-apps-dialog .program-card')]
        .find((item) => item.textContent.includes('Email for New Employee'))
      return Boolean(card && !card.classList.contains('is-locked') && !card.disabled &&
        card.querySelector('.program-card__summary')?.textContent.includes('mailbox'))
    })()`), true)
    await new Promise((resolve) => setTimeout(resolve, 300))
    win.webContents.invalidate()
    mkdirSync(join(root, 'out'), { recursive: true })
    writeFileSync(join(root, 'out', 'all-system-apps.png'), (await win.webContents.capturePage()).toPNG())
    console.log('PASS: all 16 system apps render as full-width rows with artwork, names and descriptions. Screenshot: out/all-system-apps.png')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})

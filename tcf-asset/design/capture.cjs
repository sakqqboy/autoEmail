// Screenshots of the prototype, with the same Chromium TCF Connect runs on.
//
//   cd ../../app && npx electron ../tcf-asset/design/capture.cjs [name ...]
//   (clear ELECTRON_RUN_AS_NODE first — see CLAUDE.md)
//
// Writes docs/ui/<name>.png and fails if the page logged an error (a missing
// icon, a script error) or scrolls sideways.
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { mkdirSync, writeFileSync } = require('node:fs')
const { pathToFileURL } = require('node:url')

const PAGE = pathToFileURL(join(__dirname, 'prototype.html')).href
const OUT = join(__dirname, '..', 'docs', 'ui')

const SHOTS = {
  '00-department-page-it': 'screen=entry&dept=it',
  '00-department-page-hr': 'screen=entry&dept=hr',
  '00-department-page-accounting': 'screen=entry&dept=accounting',
  '01-dashboard': 'screen=dashboard',
  '02-my-store': 'screen=store',
  '03-request-items': 'screen=catalogue',
  '04-my-requisitions': 'screen=requisitions',
  '05-approvals': 'screen=approvals',
  '06-to-issue': 'screen=issue&frozen=no',
  '07-documents': 'screen=documents&frozen=no',
  '08-new-receipt': 'screen=documents&view=new&frozen=no',
  '09-post-review-dialog': 'screen=documents&view=new&frozen=no&dialog=post',
  '10-count-counting': 'screen=counts',
  '11-count-review': 'screen=counts&view=review',
  '12-count-history': 'screen=counts&view=history',
  '13-item-stock-card': 'screen=item',
  '14-reports': 'screen=reports',
  '15-report-low-stock': 'screen=reports&view=low',
  '16-settings-people': 'screen=settings&view=people',
  '17-settings-system': 'screen=settings&view=system',
  '18-settings-audit': 'screen=settings&view=audit',
  '20-state-loading': 'screen=store&state=loading',
  '21-state-empty': 'screen=requisitions&state=empty',
  '22-state-empty-good': 'screen=approvals&state=empty',
  '23-state-error': 'screen=store&state=error',
  '24-state-no-permission': 'screen=approvals&role=STAFF',
  '25-state-offline': 'screen=dashboard&state=offline',
  '26-state-outdated': 'screen=dashboard&state=outdated',
  '27-state-saving': 'screen=documents&view=new&frozen=no&dialog=post&state=saving',
  '28-dialog-reject': 'screen=approvals&dialog=reject',
  '29-dialog-close-count': 'screen=counts&view=review&dialog=close-count',
  '30-staff-view': 'screen=dashboard&role=STAFF',
  '31-asset-artwork': 'screen=art',
  '32-hr-asset-from-it': 'screen=catalogue&dept=hr&viewer=visitor'
}

const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-') && !arg.endsWith('.cjs'))
const shots = Object.entries(SHOTS).filter(([name]) => !wanted.length || wanted.some((w) => name.includes(w)))

app.setPath('userData', join(app.getPath('temp'), `tcf-asset-capture-${Date.now()}`))
app.whenReady().then(async () => {
  mkdirSync(OUT, { recursive: true })
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { offscreen: true } })
  const problems = []
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') problems.push(`${event.message}`)
  })
  try {
    for (const [name, hash] of shots) {
      await win.loadURL(`${PAGE}#${hash}&capture=1`)
      await win.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 600)))')
      const wide = await win.webContents.executeJavaScript('((el) => el.scrollWidth > el.clientWidth + 1)(document.querySelector(".home, .page"))')
      if (wide) problems.push(`${name}: scrolls sideways`)
      // Capture the whole page, not just the window: grow to the content, shoot, shrink back.
      const height = await win.webContents.executeJavaScript('Math.max(900, document.querySelector(".home, .page").scrollHeight)')
      win.setSize(1440, Math.min(height, 2400))
      await new Promise((resolve) => setTimeout(resolve, 300))
      writeFileSync(join(OUT, `${name}.png`), (await win.webContents.capturePage()).toPNG())
      win.setSize(1440, 900)
      console.log(`${name}.png`)
    }
  } catch (error) {
    problems.push(String(error))
  }
  if (problems.length) {
    console.error(`PROBLEMS:\n${[...new Set(problems)].join('\n')}`)
    process.exitCode = 1
  }
  app.quit()
})

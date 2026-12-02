/**
 * Drives a whole run through the real main process against the local fake
 * SMTP server, and prints what happened. Nothing leaves the machine.
 *
 *   node scripts/fake-smtp.cjs 2525      (in another terminal)
 *   electron scripts/smoke-run.cjs "<pdf folder>"
 */
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
if (!app) { console.error('Run under Electron.'); process.exit(1) }

// Keep every test run out of the operator's real configuration. Without this,
// a smoke run would write its throwaway server and password straight into
// %APPDATA%, silently changing the settings of the installed application.
app.setPath('userData', join(app.getPath('temp'), 'tcf-connect-smoke'))

const folder = process.argv[2]
require(join(root, 'out', 'main', 'index.js'))

const PERIOD = '2026-07-21-2026-08-20'
const PEOPLE = [
  ['TH1065', 'Piyatida', 'Kalaboot', 'piyatida@localhost'],
  ['TH5002', 'Surasak', 'Nakngam', 'surasak@localhost'],
  ['TH1180', 'Quazi', 'Ehsan Hossain', 'wrong@localhost'],   // server rejects this one
  ['TH1203', 'Wipawadee', 'Lar-on', 'wipawadee@localhost'],
  ['MM144', 'Thandar', 'Aung', 'thandar@localhost']
]

const rows = PEOPLE.map(([employeeId, firstName, lastName, email], i) => ({
  employee: { sourceRow: i + 2, employeeId, email, fullName: `${firstName} ${lastName}`, firstName, lastName },
  status: 'READY',
  pdf: {
    fileName: `${employeeId}_${firstName}_${lastName}_x_${PERIOD}.pdf`,
    employeeId, firstName, lastName, nickname: 'x',
    period: { start: '2026-07-21', end: '2026-08-20' }
  },
  candidates: [],
  reason: ''
}))

app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 1200))
  const win = BrowserWindow.getAllWindows()[0]

  // Point the app at the local test server and store a password.
  await win.webContents.executeJavaScript(`window.api.saveSettings(${JSON.stringify({
    smtp: { host: '127.0.0.1', port: 2525, encryption: 'none', username: 'tester' },
    senderProfileId: 'lalmisa',
    sendDelayMs: 50
  })}, 'test-password')`)

  const events = []
  await win.webContents.executeJavaScript(`
    window.__events = [];
    window.api.onRunProgress((p) => window.__events.push(p));
    true
  `)

  const started = Date.now()
  const res = await win.webContents.executeJavaScript(
    `window.api.startRun(${JSON.stringify({ folder, rows, profileId: 'lalmisa' })})`
  )
  const elapsed = Date.now() - started

  const seen = await win.webContents.executeJavaScript('window.__events')
  events.push(...seen)

  if (!res.ok) { console.error('RUN FAILED:', res.error); app.exit(1); return }

  console.log(`\nrun took ${elapsed} ms`)
  console.log('sent   :', res.value.sent.join(', ') || '(none)')
  console.log('failed :', res.value.failed.map((f) => `${f.employeeId} (${f.message})`).join(' | ') || '(none)')
  console.log('stopped:', res.value.stopped)
  console.log('\nprogress events in order:')
  for (const e of events) {
    console.log(`  ${String(e.type).padEnd(8)} ${e.employeeId ?? ''} ${e.index !== undefined ? `${e.index + 1}/${e.total}` : ''}`)
  }

  // Duplicate prevention: run the very same rows again.
  const second = await win.webContents.executeJavaScript(
    `window.api.startRun(${JSON.stringify({ folder, rows, profileId: 'lalmisa' })})`
  )
  console.log('\nsecond run with the same people:')
  console.log('  sent   :', second.value.sent.join(', ') || '(none — duplicates prevented)')
  console.log('  failed :', second.value.failed.map((f) => f.employeeId).join(', ') || '(none)')

  const already = await win.webContents.executeJavaScript('window.api.alreadySent()')
  console.log('  session record:', already.value.employeeIds.join(', '))

  app.exit(0)
})

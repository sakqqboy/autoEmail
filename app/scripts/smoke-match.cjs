/**
 * Runs the real matcher over a real folder, through the real main process,
 * and prints what each employee ended up with.
 *
 *   electron scripts/smoke-match.cjs "<folder>"
 */
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
if (!app) { console.error('Run under Electron. Unset ELECTRON_RUN_AS_NODE.'); process.exit(1) }

const folder = process.argv[2]
app.setPath('userData', join(app.getPath('temp'), 'tcf-connect-smoke'))

require(join(root, 'out', 'main', 'index.js'))

const EMPLOYEES = [
  ['TH1226', 'Suda', 'Wanyee'],
  ['TH1065', 'Piyatida', 'Kalaboot'],
  ['TH5002', 'Surasak', 'Nakngam'],
  ['TH1180', 'Quazi', 'Ehsan Hossain'],
  ['TH1203', 'Wipawadee', 'Lar-on'],
  ['MM144', 'Thandar', 'Aung'],
  ['TH888', 'Shuhei', 'Takahashi'],
  ['TH1', 'Boundary', 'Test'],
  ['TH2065', 'Nutnicha', 'Apayang'],
  ['TH1240', 'Somchai', 'Jaidee'],
  ['TH1301', 'Kanya', 'Srisuk'],
  ['TH1400', 'Absent', 'Person']
].map(([employeeId, firstName, lastName], i) => ({
  sourceRow: i + 2, employeeId, firstName, lastName,
  fullName: `${firstName} ${lastName}`,
  email: `${firstName.toLowerCase()}@example-tcf.com`
}))

app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 1200))
  const win = BrowserWindow.getAllWindows()[0]
  const res = await win.webContents.executeJavaScript(
    `window.api.runMatch(${JSON.stringify(folder)}, ${JSON.stringify(EMPLOYEES)})`
  )
  if (!res.ok) { console.error('FAILED:', res.error); app.exit(1); return }

  const r = res.value
  console.log('total PDFs seen :', r.totalPdfs, '(the archive/ subfolder must NOT be counted)')
  console.log('period          :', r.period ? `${r.period.start} -> ${r.period.end}` : '(none/mixed)')
  console.log('counts          :', JSON.stringify(r.counts))
  console.log('orphans         :', r.orphans.map((o) => o.employeeId).join(', ') || '(none)')
  console.log('unreadable names:', r.unparsed.map((u) => u.fileName).join(', ') || '(none)')
  console.log('')
  for (const row of r.rows) {
    console.log(`  ${row.employee.employeeId.padEnd(8)} ${row.status.padEnd(21)} ${row.reason || row.pdf?.fileName || ''}`)
  }
  app.exit(0)
})

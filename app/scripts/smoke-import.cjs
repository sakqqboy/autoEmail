/**
 * Drives a real employee-list import through the real main process, then
 * screenshots the Employee List screen.
 *
 *   electron scripts/smoke-import.cjs "<path to .xlsx>"
 */
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const { app, BrowserWindow, ipcMain } = require('electron')

const root = join(__dirname, '..')
if (!app) {
  console.error('Run under Electron, not Node. Unset ELECTRON_RUN_AS_NODE.')
  process.exit(1)
}

const listPath = process.argv[2]
const shot = join(root, 'out', 'smoke-import.png')

require(join(root, 'out', 'main', 'index.js'))

// Keeps this run out of the real configuration. An early smoke script wrote
// into %APPDATA% and corrupted the operator's saved settings.
app.setPath('userData', join(app.getPath('temp'), 'tcf-connect-smoke'))

app.whenReady().then(async () => {
  // Give the real app a moment to create its window and register handlers.
  await new Promise((r) => setTimeout(r, 1500))
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) { console.error('no window'); app.exit(1); return }

  const report = await win.webContents.executeJavaScript(`
    (async () => {
      const r = await window.api.importEmployees(${JSON.stringify(listPath)})
      if (!r.ok) return { failed: r.error }
      return {
        imported: r.value.employees.length,
        totalRows: r.value.totalRows,
        issues: r.value.issues.length,
        columns: r.value.columns,
        first: r.value.employees[0]
      }
    })()
  `)

  console.log(JSON.stringify(report, null, 2))
  app.exit(report.failed ? 1 : 0)
})

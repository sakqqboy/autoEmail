/**
 * Boots the built main process with an isolated userData directory and asks
 * the real preload/IPC bridge for the freshly migrated database summary.
 */
const { mkdtempSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, join, resolve, sep } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
const profile = mkdtempSync(join(tmpdir(), 'tcf-connect-db-smoke-'))
const databasePath = join(profile, 'tcf-connect.sqlite3')

app.setPath('userData', profile)
require(join(root, 'out', 'main', 'index.js'))

function cleanup() {
  const resolvedProfile = resolve(profile)
  const resolvedTemp = `${resolve(tmpdir())}${sep}`
  if (
    resolvedProfile.startsWith(resolvedTemp) &&
    basename(resolvedProfile).startsWith('tcf-connect-db-smoke-')
  ) {
    rmSync(resolvedProfile, { recursive: true, force: true })
  }
}

process.on('exit', cleanup)

app.whenReady().then(async () => {
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 800))
  const window = BrowserWindow.getAllWindows()[0]
  if (!window) {
    console.error('DATABASE SMOKE TEST FAILED: no application window')
    app.exit(1)
    return
  }

  try {
    const result = await window.webContents.executeJavaScript(
      'window.api.organization.summary()'
    )
    if (!result.ok) throw new Error(result.error.message)
    if (result.value.schemaVersion !== 2) {
      throw new Error(`schema version was ${result.value.schemaVersion}`)
    }
    if (!existsSync(databasePath)) throw new Error('SQLite file was not created')

    console.log('schema version:', result.value.schemaVersion)
    console.log('employee rows :', result.value.employees.total)
    console.log('database file :', databasePath)
    console.log('DATABASE SMOKE TEST PASSED')
    app.quit()
  } catch (error) {
    console.error('DATABASE SMOKE TEST FAILED:', error)
    app.exit(1)
  }
})

/** Exercises the actual startup gate with signed release bytes and an isolated install. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { readFileSync, writeFileSync } = require('node:fs')
const root = process.env.TCF_UPDATER_QA_ROOT
if (!root) throw new Error('TCF_UPDATER_QA_ROOT is required')
const target = join(root, 'Programs', 'TCF Connect')
process.env.LOCALAPPDATA = root
process.env.APPDATA = join(root, 'profile')
process.env.PROGRAMDATA = join(root, 'machine')
process.resourcesPath = join(target, 'resources')
app.setPath('userData', join(root, 'profile', 'tcf-connect'))
const originalPath = app.getPath.bind(app)
app.getPath = (name) => name === 'exe' ? join(target, 'TCF Connect.exe') : originalPath(name)
app.getVersion = () => '0.6.6'
app.getAppPath = () => join(target, 'resources', 'app.asar')
const releaseDir = join(__dirname, '../release/updates')
const manifest = readFileSync(join(releaseDir, 'latest.json'))
const release = JSON.parse(Buffer.from(JSON.parse(manifest).payload, 'base64'))
const calls = []
global.fetch = async (url) => {
  calls.push(String(url))
  writeFileSync(join(root, 'requests.json'), JSON.stringify(calls))
  if (String(url).endsWith('/client-updates/latest.json')) return new Response(manifest)
  if (String(url).endsWith('/client-updates/' + release.archive)) return new Response(readFileSync(join(releaseDir, release.archive)))
  throw new Error('Unexpected network request in isolated updater QA')
}
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  setInterval(async () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window && !window.webContents.isLoading()) {
      try {
        const status = await window.webContents.executeJavaScript('window.startupUpdate.status()')
        writeFileSync(join(root, 'gate-status.json'), JSON.stringify(status))
        if (status.phase === 'error') { console.error(status.message); app.exit(1) }
      } catch {}
    }
  }, 500)
  const { requireCurrentRelease } = require('../out/main/updater-smoke.cjs')
  await requireCurrentRelease()
  throw new Error('An outdated client must not pass the startup gate')
}).catch((error) => { console.error(error); app.exit(1) })

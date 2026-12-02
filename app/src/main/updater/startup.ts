import { app, BrowserWindow, ipcMain } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as disk } from 'original-fs'
import { dirname, join, resolve } from 'node:path'
import type { UpdateStatus } from '../../shared/update'
import { appIconPath } from '../paths'
import { compareVersions, downloadRelease, extractRelease, fetchRelease } from './package'
import { UPDATE_PUBLIC_KEY } from './public-key'
import { isLocalBuild } from '../local-build'
import { PRODUCTION_ASSET_API_URL } from '../../shared/asset'

// Electron treats .asar as a virtual directory. Updates must read/write its raw bytes.
const { copyFile, mkdir, readFile, rename, rm, writeFile } = disk

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** A startup gate: no session, database, IPC tools or work can start before it passes. */
export async function requireCurrentRelease(): Promise<void> {
  if (!app.getAppPath().endsWith('.asar') || process.platform !== 'win32') return
  const local = isLocalBuild()
  const target = dirname(app.getPath('exe'))
  const expected = join(process.env['LOCALAPPDATA'] ?? '', 'Programs', local ? 'TCF Connect Local' : 'TCF Connect')
  let state: UpdateStatus = { phase: 'checking', message: 'Checking for updates…', progress: null }
  let running = false
  let finished = false
  const window = new BrowserWindow({ width: 1120, height: 720, minWidth: 800, minHeight: 600,
    show: false, icon: appIconPath(), autoHideMenuBar: true, title: 'TCF Connect — Update',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.on('closed', () => { if (!finished) app.quit() })
  const setState = (value: UpdateStatus): void => { state = value }
  const stateFile = target + '.update-state.json'
  const cache = join(app.getPath('userData'), 'updates')

  await new Promise<void>((ready) => {
    const attempt = async (): Promise<void> => {
      if (running || finished) return
      running = true
      let stage: string | undefined
      let handedOff = false
      try {
        setState({ phase: 'checking', message: 'Checking for updates…', progress: null })
        // A second launch must not race the helper that is replacing the installation.
        for (let tries = 0; ; tries++) {
          let pending: { status: string; message: string } | undefined
          try { pending = JSON.parse(await readFile(stateFile, 'utf8')) } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          }
          if (!pending || pending.status === 'failed' || pending.status === 'installed') break
          if (tries >= 180) throw new Error('An earlier update did not finish. Close TCF Connect and run the update package from IT.')
          setState({ phase: 'installing', message: 'Finishing an earlier update…', progress: null })
          await pause(1000)
        }
        const diskVersion = (await readFile(join(target, 'version.txt'), 'utf8')).trim()
        if (diskVersion !== app.getVersion()) {
          app.relaunch(); app.quit(); return
        }
        const release = await fetchRelease(UPDATE_PUBLIC_KEY)
        if (compareVersions(app.getVersion(), release.version) >= 0) {
          finished = true
          ready()
          window.destroy()
          return
        }
        if (resolve(target).toLowerCase() !== resolve(expected).toLowerCase()) {
          throw new Error('Install TCF Connect using the full installer from IT before using automatic updates.')
        }
        setState({ phase: 'downloading', message: 'Downloading the required update…', progress: 0, version: release.version })
        const archive = await downloadRelease(release, (progress) => {
          setState({ phase: 'downloading', message: 'Downloading the required update…', progress, version: release.version })
        })
        if (window.isDestroyed()) return
        setState({ phase: 'verifying', message: 'Verifying and preparing the update…', progress: null, version: release.version })
        const id = randomUUID()
        stage = target + '.stage-' + id
        await mkdir(stage)
        await extractRelease(archive, release, stage, disk)
        if (local) {
          await rename(join(stage, 'TCF Connect.exe'), join(stage, 'TCF Connect Local.exe'))
          await writeFile(join(stage, 'local-build.txt'), `TCF Connect Local ${release.version}\n`, {flag:'wx'})
          await writeFile(join(stage, 'Launch Local.cmd'), [
            '@echo off', 'setlocal', 'set "TCF_CONNECT_LOCAL_PROFILE=1"',
            `set "TCF_CONNECT_API_URL=${PRODUCTION_ASSET_API_URL}"`, 'set "ELECTRON_RUN_AS_NODE="',
            'start "" "%~dp0TCF Connect Local.exe"', ''
          ].join('\r\n'), {flag:'wx'})
          await copyFile(join(target, 'Uninstall.bat'), join(stage, 'Uninstall.bat'))
        }
        await mkdir(cache, { recursive: true })
        const helper = join(cache, `install-${id}.ps1`)
        const planFile = join(cache, `plan-${id}.json`)
        await copyFile(join(target, 'resources', 'install-update.ps1'), helper)
        await writeFile(planFile, JSON.stringify({ target, stage, backup: target + '.backup-' + id,
          parentPid: process.pid, version: release.version, relaunch: true }))
        setState({ phase: 'installing', message: 'Installing the update. TCF Connect will reopen automatically…', progress: null, version: release.version })
        const quote = (value: string): string => "'" + value.replace(/'/g, "''") + "'"
        const command = Buffer.from(`& ${quote(helper)} -PlanFile ${quote(planFile)}`, 'utf16le').toString('base64')
        // Start-Process gives the helper its own Windows process lifetime.
        // Electron's child job exits with the app; DETACHED_PROCESS makes
        // Windows PowerShell exit without running -File on this workstation.
        const launch = `Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${command}' -WorkingDirectory ${quote(cache)} -WindowStyle Hidden -RedirectStandardOutput ${quote(join(cache, `install-${id}.log`))} -RedirectStandardError ${quote(join(cache, `install-${id}.error.log`))}`
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launch],
          { windowsHide: true, stdio: 'ignore', cwd: cache, env: { ...process.env, ELECTRON_RUN_AS_NODE: '' } })
        await new Promise<void>((done, reject) => { child.once('spawn', done); child.once('error', reject) })
        child.unref()
        // The helper now owns this staging directory, including on a slow start.
        handedOff = true
        for (let tries = 0; tries < 100; tries++) {
          try {
            const pending = JSON.parse(await readFile(stateFile, 'utf8')) as { status: string; planFile: string; message: string }
            if (pending.planFile === planFile && pending.status === 'ready') {
              app.quit()
              return
            }
            if (pending.planFile === planFile && pending.status === 'failed') throw new Error(pending.message)
          } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
          await pause(200)
        }
        throw new Error('The update installer could not start. Close TCF Connect and use the update package from IT.')
      } catch (error) {
        setState({ phase: 'error', progress: null, message: error instanceof Error ? error.message : 'The update could not be completed. Try again or contact IT.' })
      } finally {
        // Only our freshly created sibling can be removed; never the installed app.
        if (stage && !handedOff && stage.startsWith(target + '.stage-')) await rm(stage, { recursive: true, force: true }).catch(() => undefined)
        running = false
      }
    }
    ipcMain.handle('update:status', (event) => { if (event.sender !== window.webContents) throw new Error('Invalid update window.'); return state })
    ipcMain.handle('update:retry', (event) => { if (event.sender === window.webContents && state.phase === 'error') void attempt() })
    ipcMain.handle('update:quit', (event) => { if (event.sender === window.webContents) app.quit() })
    void window.loadFile(join(__dirname, '../renderer/index.html'), { query: { startupUpdate: '1' } }).then(() => attempt())
  })
  for (const channel of ['update:status', 'update:retry', 'update:quit']) ipcMain.removeHandler(channel)
}

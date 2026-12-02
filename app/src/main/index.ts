import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { app, dialog, shell, BrowserWindow } from 'electron'
import { registerDialogHandlers } from './ipc/dialogs'
import { registerSettingsHandlers } from './ipc/settings'
import { registerProfileVpnHandlers } from './ipc/profile-vpn'
import { registerPcSetup } from './ipc/pc-setup'
import { registerRemoteSupport } from './ipc/remote-support'
import { vpnProgressSnapshot } from './network-monitor/vpn-progress'
import { retireLegacyVpnStartup } from './network-monitor/office-vpn'
import { registerEmployeeHandlers } from './ipc/employees'
import { registerMatchingHandlers } from './ipc/matching'
import { registerTemplateHandlers } from './ipc/template'
import { registerSmtpHandlers } from './ipc/smtp'
import { registerRunHandlers } from './ipc/run'
import { registerReportHandlers } from './ipc/report'
import { registerTemplateFileHandlers } from './ipc/template-file'
import { registerDocumentHandlers } from './ipc/documents'
import { registerAssetHandlers } from './ipc/asset'
import { registerOrganizationHandlers } from './ipc/organization'
import { registerAttendanceHandlers } from './ipc/attendance'
import { registerTimeAttendanceHandlers } from './ipc/time-attendance'
import { registerNetworkMonitorHandlers } from './ipc/network-monitor'
import { registerAuthHandlers } from './ipc/auth'
import { restoreSession } from './auth/session'
import { registerEmClientHandlers } from './ipc/emclient'
import { migrateLegacyProfile } from './config/store'
import { hasUnsavedRun, isRunning } from './email/runner'
import { appIconPath } from './paths'
import { closeAppDatabase, getAppDatabase } from './database/connection'
import { requireCurrentRelease } from './updater/startup'
import { installBackground } from './background'
import { isLocalBuild } from './local-build'
import { stopAppPresence } from './auth/presence'
import { requireOfficeCollector } from './office-collector'
import { PRODUCTION_ASSET_API_URL } from '../shared/asset'

const isDev = !app.isPackaged
let booting = true
let quitting = false
let background: ReturnType<typeof installBackground> | undefined

const defaultProfile = app.getPath('userData')
const localProfile = isDev || isLocalBuild() || process.env['TCF_CONNECT_LOCAL_PROFILE'] === '1'
if (app.isPackaged) {
  const instancePath = join(app.getPath('appData'), 'TCF Connect Launcher')
  mkdirSync(instancePath, { recursive: true })
  app.setPath('userData', instancePath)
}
// Acquire the same Electron instance lock before restoring either edition's profile.
const primaryInstance = app.requestSingleInstanceLock()
// The source launcher previously used a development database. Give its central
// viewer a clean profile so old drafts and directory caches never seed Production.
const profileName = isDev ? 'tcf-connect-local-central' : 'tcf-connect-local'
app.setPath('userData', localProfile ? join(app.getPath('appData'), profileName) : defaultProfile)
if (localProfile) {
  process.env['TCF_CONNECT_LOCAL_PROFILE'] = '1'
}
process.env['TCF_CONNECT_API_URL'] = PRODUCTION_ASSET_API_URL

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    // The canvas from tokens.css. Without it the window paints white for the
    // moment before the renderer arrives, which on a dark interface is a flash.
    backgroundColor: '#081b2e',
    title: 'TCF Connect',
    // The stock electron.exe carries Electron's icon, so the window says so
    // unless it is told otherwise.
    icon: appIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The renderer gets no Node access at all. Everything that touches the
      // file system or the network happens in this process, behind IPC.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  // Avoid the white flash while the renderer boots.
  window.once('ready-to-show', () => window.show())

  guardClose(window)

  // Nothing in this application should open a second window or navigate away
  // from the bundled UI. Any link goes to the operator's real browser instead.
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault()
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

/**
 * Stops the window closing while a run is in progress, or after one has
 * finished without the report being saved.
 *
 * The application keeps no history by design, so the record of who has already
 * received their report lives only in this process. Losing it means a second
 * run cannot tell who to skip — which is how somebody gets their attendance
 * report twice.
 */
function guardClose(window: BrowserWindow): void {
  let allowClose = false

  window.on('close', (event) => {
    if (!quitting && vpnProgressSnapshot(window.webContents).length) {
      event.preventDefault()
      return
    }
    if (!quitting && background) {
      event.preventDefault()
      window.hide()
      return
    }
    if (allowClose) return
    const running = isRunning()
    if (!running && !hasUnsavedRun()) return

    event.preventDefault()

    void dialog
      .showMessageBox(window, {
        type: 'warning',
        noLink: true,
        title: 'TCF Connect',
        message: running
          ? 'Emails are still being sent. Close anyway?'
          : 'Close without saving the report?',
        detail: running
          ? 'Stopping now leaves the rest of the employees unsent, and the record of who ' +
            'has already been sent will be lost — a second run could then send duplicates.'
          : 'The application keeps no history, so once it closes there will be no record of ' +
            'who has already received their report, and a second run could send duplicates.',
        buttons: running ? ['Keep sending', 'Close anyway'] : ['Go back', 'Close anyway'],
        defaultId: 0,
        cancelId: 0
      })
      .then(({ response }) => {
        if (response === 1) {
          allowClose = true
          app.quit()
        } else quitting = false
      })
  })
}

// Without this Windows files the window under Electron's own identity in the
// taskbar and shows Electron's icon there, whatever the window itself says.
app.setAppUserModelId('com.tokyoconsultingfirm.tcfconnect')

// Before `whenReady`, deliberately, and before anything reads a setting: the
// folder settings live in is named after the package, the package was renamed,
// and the key that decrypts the saved password is one of the files that has to
// come across. Chromium reads that key during start-up, so a migration that
// waited for the app to be ready would be too late to help the run that did
// it. See `migrateLegacyProfile`.
if (!primaryInstance) app.quit()
else migrateLegacyProfile()
let collectorGate: Promise<boolean> | undefined
const checkCollector = (): Promise<boolean> => collectorGate ??= requireOfficeCollector().finally(() => { collectorGate = undefined })
app.on('second-instance', async () => {
  if (booting || !await checkCollector()) return
  const window = BrowserWindow.getAllWindows()[0]
  if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus() }
})

app.whenReady().then(async () => {
  if (!primaryInstance) return
  if (!await checkCollector()) { app.quit(); return }
  if (app.isPackaged) void retireLegacyVpnStartup().catch(() => console.warn('Could not remove the previous TCF VPN Startup shortcut.'))
  await requireCurrentRelease()
  // Database migrations are applied before any IPC handler can read employee
  // data. The file lives in userData, outside the installation directory.
  getAppDatabase()
  await restoreSession()
  registerAuthHandlers()
  registerEmClientHandlers()
  registerDialogHandlers()
  registerSettingsHandlers()
  registerProfileVpnHandlers()
  registerPcSetup()
  registerRemoteSupport()
  registerEmployeeHandlers()
  registerMatchingHandlers()
  registerTemplateHandlers()
  registerSmtpHandlers()
  registerRunHandlers()
  registerReportHandlers()
  registerTemplateFileHandlers()
  registerDocumentHandlers()
  registerOrganizationHandlers()
  registerAttendanceHandlers()
  registerTimeAttendanceHandlers()
  await registerNetworkMonitorHandlers()
  registerAssetHandlers()

  const mainWindow = createWindow()
  try { background = installBackground(mainWindow) } catch (error) {
    console.error('Background tray unavailable:', error instanceof Error ? error.message : 'Unknown error')
  }
  booting = false

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (!booting && process.platform !== 'darwin') app.quit()
})

let presenceClosed=false
app.on('before-quit', event => {
  quitting=true
  if(presenceClosed)return
  presenceClosed=true;event.preventDefault()
  void stopAppPresence().finally(()=>app.quit())
})
app.on('will-quit', () => { background?.dispose(); closeAppDatabase() })

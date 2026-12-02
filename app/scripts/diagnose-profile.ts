/** Live read-only check through the app's own session. Outputs counts, never credentials or HR records.
 * Build: node -e "require('esbuild').buildSync({entryPoints:['scripts/diagnose-profile.ts'],outfile:'out/diagnose-profile.cjs',bundle:true,platform:'node',format:'cjs',packages:'external'})"
 * Run under Electron, with ELECTRON_RUN_AS_NODE unset. --home checks only the Home API.
 */
import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { restoreSession, readSession, requireAccessToken } from '../src/main/auth/session'
import { fetchTcgLeaveBalance, fetchTcgProfileAttendance } from '../src/main/api/tcg-workspace'
import { fetchTcgLeaveRecords } from '../src/main/api/tcg-profile'
import { requestFromRenderer } from '../src/main/api/tcf-asset'
import { registerAttendanceHandlers } from '../src/main/ipc/attendance'
import { registerOrganizationHandlers } from '../src/main/ipc/organization'
import { registerAssetHandlers } from '../src/main/ipc/asset'
import { registerSettingsHandlers } from '../src/main/ipc/settings'

app.setPath('userData', join(app.getPath('appData'), 'tcf-connect'))
void app.whenReady().then(async () => {
  await restoreSession()
  const session = readSession()
  console.log(JSON.stringify({ signedIn: Boolean(session) }))
  if (!session) { app.exit(2); return }
  for (const path of ['/workforce/settings', '/workforce/presence', '/workforce/member-status', '/workforce/leaves']) {
    const result = await requestFromRenderer<Record<string, unknown>>({ path })
    console.log(JSON.stringify({ endpoint: path, enabled: result.enabled, present: result.present, total: result.total,
      status: result.status, message: result.message, sources: result.sources, attendanceAvailable: result.attendanceAvailable,
      onLeave: Array.isArray(result.members) ? result.members.filter((row) => row.attendanceStatus === 'leave').length : null,
      approvedRequests: Array.isArray(result.approved) ? result.approved.length : undefined,
      pendingRequests: Array.isArray(result.pending) ? result.pending.length : undefined }))
  }
  if (process.argv.includes('--home')) { app.exit(0); return }
  const token = requireAccessToken()
  const month = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 7)
  const [balance, leaves, attendance] = await Promise.all([
    fetchTcgLeaveBalance(token, session.user.id), fetchTcgLeaveRecords(token, session.user.id),
    fetchTcgProfileAttendance(token, session.user.id, session.user.employeeId, month)
  ])
  console.log(JSON.stringify({ balanceTypes: balance.length, leaveRecords: leaves.length,
    attendanceMatched: Boolean(attendance), attendanceDays: Object.keys(attendance?.daily ?? {}).length }))

  registerAttendanceHandlers()
  registerOrganizationHandlers()
  registerAssetHandlers()
  registerSettingsHandlers()
  // Avoid signing in again or running startup imports; retain the normal profile IPC and authenticated API.
  ipcMain.handle('auth:session', () => ({ ok: true, value: session }))
  const uiRoot = process.argv.includes('--installed')
    ? join(process.env.LOCALAPPDATA!, 'Programs', 'TCF Connect', 'resources', 'app.asar', 'out') : __dirname
  const window = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: {
    partition: 'profile-diagnostic', preload: join(uiRoot, 'preload', 'index.js'),
    contextIsolation: true, sandbox: true, backgroundThrottling: false
  } })
  const waitFor = async (expression: string): Promise<void> => {
    const deadline = Date.now() + 40_000
    while (Date.now() < deadline) {
      if (await window.webContents.executeJavaScript(expression)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error('The live profile UI did not finish loading.')
  }
  await window.loadFile(join(uiRoot, 'renderer', 'index.html'))
  await waitFor(`!!document.querySelector('.home-profile__name') && [...document.querySelectorAll('.daily-workforce strong')].every((element) => /^\\d+$/.test(element.textContent))`)
  console.log(JSON.stringify(await window.webContents.executeJavaScript(`({ homeCounts: [...document.querySelectorAll('.daily-workforce strong')].map((element) => element.textContent) })`)))
  await window.webContents.executeJavaScript(`document.querySelector('button.daily-workforce__metric--leave').click()`)
  await waitFor(`!!document.querySelector('.daily-leave-dialog[open] .daily-leave-section.is-pending')`)
  console.log(JSON.stringify(await window.webContents.executeJavaScript(`({
    dailyLeaveOpened: !!document.querySelector('.daily-leave-dialog[open]'),
    approvedRequests: document.querySelectorAll('.daily-leave-section.is-approved li').length,
    pendingRequests: document.querySelectorAll('.daily-leave-section.is-pending li').length,
    errors: [...document.querySelectorAll('.daily-leave-dialog [role="alert"]')].map((element) => element.textContent)
  })`)))
  await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Close leave details"]').click()`)
  await window.webContents.executeJavaScript(`document.querySelector('.home-profile > summary').click(); document.querySelector('.home-profile__name').click()`)
  await waitFor(`!!document.querySelector('.employee-profile-dialog[open]') && ![...document.querySelectorAll('.employee-profile-dialog__state')].some((element) => element.textContent.includes('Loading'))`)
  console.log(JSON.stringify(await window.webContents.executeJavaScript(`({
    profileOpened: !!document.querySelector('.employee-profile-dialog[open]'),
    renderedLeaveTypes: document.querySelectorAll('.employee-profile-dialog__balances > button').length,
    renderedAttendanceDays: document.querySelectorAll('.employee-profile-dialog__table-wrap tbody tr').length,
    errors: [...document.querySelectorAll('.employee-profile-dialog__state')].map((element) => element.textContent)
  })`)))
  window.destroy()
  app.exit(0)
}).catch((error) => { console.error(error instanceof Error ? error.message : String(error)); app.exit(1) })

import { app, BrowserWindow, ipcMain, Menu, Notification, shell, Tray } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { appIconPath } from './paths'
import { requireSignedIn, readSession } from './auth/session'
import { requestFromRenderer } from './api/tcf-asset'
import { pickupMessage, type ComputerUpdate } from '../shared/computerUpdates'
import { SYSTEM_NOTICES, type SystemNoticeKind } from '../shared/systemNotifications'

const APP_ID = 'com.tokyoconsultingfirm.tcfconnect'

/** Windows uses this Start Menu identity for its banners, sound and Focus settings. */
function registerWindowsNotifications(): void {
  if (process.platform !== 'win32' || !process.resourcesPath || !existsSync(join(process.resourcesPath, 'app.asar'))) return
  const shortcut = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'TCF Connect.lnk')
  try {
    if (!shell.writeShortcutLink(shortcut, 'create', {
      target: process.execPath,
      cwd: dirname(process.execPath),
      description: 'TCF Connect',
      icon: appIconPath(),
      iconIndex: 0,
      appUserModelId: APP_ID
    })) console.error('Windows notification shortcut could not be created.')
  } catch (error) {
    console.error('Windows notification shortcut unavailable:', error)
  }
}

/** The window stays alive when hidden, preserving the signed-in feeds. */
export function installBackground(window: BrowserWindow): { dispose(): void } {
  registerWindowsNotifications()
  const tray = new Tray(appIconPath())
  tray.setToolTip('TCF Connect — running in the background')
  const show = (): void => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show(); window.focus()
  }
  const openComputers = (): void => {
    show()
    if (!window.isDestroyed() && readSession()) window.webContents.send('background:open-computers')
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open TCF Connect', click: show },
    { label: 'Close window keeps notifications on', enabled: false },
    { type: 'separator' },
    { label: 'Quit TCF Connect', click: () => app.quit() }
  ]))
  tray.on('double-click', show)
  tray.on('click', show)
  let balloonClick = show
  tray.on('balloon-click', () => balloonClick())
  const shown = new Set<string>()
  const notifications = new Set<Notification>()
  const lastGeneralNotice = new Map<SystemNoticeKind, number>()
  const showSystemNotice = (title: string, body: string, onClick = show): void => {
    if (Notification.isSupported()) {
      const notice = new Notification({ title, body, icon: appIconPath() })
      notifications.add(notice)
      notice.on('click', onClick)
      notice.once('close', () => notifications.delete(notice))
      notice.show()
    } else if (process.platform === 'win32') {
      balloonClick = onClick
      tray.displayBalloon({ title, content: body, iconType: 'info', respectQuietTime: true })
    }
  }
  ipcMain.handle('background:notification', (event, kind: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted notification sender.')
    requireSignedIn()
    if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(SYSTEM_NOTICES, kind)) throw new Error('Invalid notification kind.')
    const typedKind = kind as SystemNoticeKind
    const now = Date.now()
    if (now - (lastGeneralNotice.get(typedKind) ?? 0) < 1500) return
    lastGeneralNotice.set(typedKind, now)
    const notice = SYSTEM_NOTICES[typedKind]
    showSystemNotice(notice.title, notice.body)
  })
  ipcMain.handle('background:computer-notification', async (event, ids: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted notification sender.')
    const session = requireSignedIn()
    if (!Array.isArray(ids) || ids.length > 20 || !ids.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('Invalid computer request IDs.')
    // Re-read the authorized server feed. A renderer cannot put arbitrary text or passwords in a desktop notification.
    const update = await requestFromRenderer<ComputerUpdate>({ path: '/email-provisioning/computers/updates' })
    if ((!update.notify && !update.notifyPickup) || readSession()?.user.id !== session.user.id) return
    const status = update.notifyPickup ? 'READY' : 'REQUESTED'
    const rows = update.requests.filter(row => ids.includes(row.id) && row.status === status && !shown.has(`${session.user.id}:${status}:${row.id}`))
    if (!rows.length) return
    const title = update.notifyPickup ? 'Computer ready for pickup' : rows.length === 1 ? 'New computer request from HR' : `${rows.length} new computer requests from HR`
    const body = update.notifyPickup ? pickupMessage(rows[0]) + (rows.length > 1 ? ` Plus ${rows.length - 1} other ready computers. Open pickup details.` : '')
      : rows.length === 1 ? `${rows[0].employeeName} · ${rows[0].department}\nOpen New Employee Computers to pick this request.`
      : 'Open New Employee Computers to review and pick the new requests.'
    showSystemNotice(title, body, openComputers)
    rows.forEach(row => shown.add(`${session.user.id}:${status}:${row.id}`))
  })
  return { dispose() {
    ipcMain.removeHandler('background:computer-notification')
    ipcMain.removeHandler('background:notification')
    notifications.forEach(notice => notice.close())
    tray.destroy()
  } }
}

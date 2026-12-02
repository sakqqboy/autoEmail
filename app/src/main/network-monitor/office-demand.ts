import { randomUUID } from 'node:crypto'
import { BrowserWindow } from 'electron'
import { readSession, requireSignedIn } from '../auth/session'
import { getSecret } from '../config/store'
import { vpnUsername } from '../../shared/profileVpn'
import { runOfficeVpn } from './office-vpn'
import { profileVpnAction } from './profile-vpn'
import { beginVpnProgress } from './vpn-progress'
import { officeConnectionsSuspended, officeConnectionSuspensionMessage } from './connection-policy'

type OfficePath = 'dev-office' | 'dev-remote'
let flight: { owner: string; work: Promise<OfficePath> } | undefined
let prompt: { id: string; windowId: number; submit: (name?: string) => void } | undefined
let held: { owner: string; until: number; message: string } | undefined

export function clearOfficeDemandHold(): void { held = undefined }

export function answerVpnUsername(windowId: number, id: unknown, value: unknown): void {
  if (!prompt || prompt.windowId !== windowId || prompt.id !== id) throw new Error('This VPN request has ended.')
  prompt.submit(value === null ? undefined : vpnUsername(value))
}

function requestUsername(signal: AbortSignal): Promise<string> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
  if (!window || signal.aborted) throw new Error('Open TCF Connect and retry this action.')
  return new Promise((resolve, reject) => {
    const id = randomUUID()
    const cancel = (): void => finish()
    const finish = (name?: string): void => {
      prompt = undefined
      window.off('closed', cancel)
      signal.removeEventListener('abort', cancel)
      if (!window.isDestroyed()) window.webContents.send('profile-vpn:request-username', null)
      if (name) resolve(name)
      else reject(new Error('VPN setup was cancelled. Retry the office operation when ready.'))
    }
    prompt = { id, windowId: window.webContents.id, submit: finish }
    signal.addEventListener('abort', cancel, { once: true })
    window.once('closed', cancel)
    window.webContents.send('profile-vpn:request-username', id)
  })
}

/** Called when a signed-in operation needs an office route. */
export async function ensureOfficeAccess(): Promise<OfficePath> {
  const session = requireSignedIn()
  if (officeConnectionsSuspended()) throw new Error(officeConnectionSuspensionMessage)
  const owner = session.user.id + '/' + session.signedInAt
  if (flight?.owner === owner) return flight.work
  if (flight) throw new Error('The previous VPN request is ending. Retry this operation.')
  const controller = new AbortController()
  const current = (): void => {
    const active = readSession()
    if (active?.user.id !== session.user.id || active.signedInAt !== session.signedInAt) {
      controller.abort()
      throw new Error('Please sign in again.')
    }
  }
  const timer = setInterval(() => { try { current() } catch { controller.abort() } }, 250)
  let progress: ReturnType<typeof beginVpnProgress> | undefined
  const beginSetup = () => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
    if (!window) throw new Error('Open TCF Connect to finish VPN setup.')
    progress = beginVpnProgress(window.webContents)
    return progress.report
  }
  const automatic = () => runOfficeVpn('connect', undefined, controller.signal, undefined, false, true, progress?.report)
  const work = (async (): Promise<OfficePath> => {
    if (held?.owner === owner && held.until > Date.now()) {
      const state = await runOfficeVpn('status', undefined, controller.signal)
      current()
      if (state.location === 'Office') return 'dev-office'
      if (state.ok && state.connected && state.officeRouteActive) return 'dev-remote'
      if (held?.owner === owner) throw new Error(held.message)
    }
    let result = await automatic()
    current()
    if (result.code === 'OFFICE_LAN') return 'dev-office'
    if (result.code === 'SETUP_REQUIRED') {
      const repaired = await runOfficeVpn('setup', undefined, controller.signal, undefined, false, false, beginSetup())
      current()
      if (!repaired.ok) throw new Error(repaired.message)
      result = await automatic()
      current()
    }
    if (result.code === 'PROFILE_NOT_FOUND' || result.needsCredentials) {
      const saved = await getSecret('profile-vpn-username:' + session.user.id)
      current()
      let username = saved
      if (!username || result.needsCredentials) {
        try { username = await requestUsername(controller.signal) }
        catch (error) {
          held = { owner, until: Date.now() + 300_000, message: 'VPN setup was cancelled. Use Profile Settings → TCF VPN to finish now.' }
          throw error
        }
      }
      current()
      const setup = await profileVpnAction('setup', username, false, progress?.report ?? beginSetup())
      current()
      if (!setup.connection.ok) throw new Error(setup.connection.message)
      result = await automatic()
      current()
      if (result.needsCredentials) held = { owner, until: Date.now() + 300_000, message: result.message }
    }
    if (result.code === 'OFFICE_LAN') return 'dev-office'
    if (!result.ok || !result.connected || !result.officeRouteActive) throw new Error(result.message)
    return 'dev-remote'
  })()
  flight = { owner, work }
  try { return await work } finally { progress?.end(); clearInterval(timer); flight = undefined }
}

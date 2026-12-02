import { getSecret, setSecret } from '../config/store'
import { readSession, requireSignedIn } from '../auth/session'
import { runOfficeVpn } from './office-vpn'
import { readOfficeVpnProvisioning } from '../api/tcf-asset'
import { vpnUsername, type ProfileVpnState, type ReportVpnStage } from '../../shared/profileVpn'
import type { OfficeVpnResult } from '../../shared/networkMonitor'
import { officeConnectionsSuspended, suspendedVpnResult } from './connection-policy'

let busy = false
const key = (owner: string): string => `profile-vpn-username:${owner}`

export async function profileVpnAction(action: OfficeVpnResult['action'], input?: unknown, useExistingWindowsAccount = false, report?: ReportVpnStage): Promise<ProfileVpnState> {
  const session = requireSignedIn()
  const owner = session.user.id
  if (action !== 'disconnect' && officeConnectionsSuspended()) {
    return { username:(await getSecret(key(owner))) ?? '', connection:suspendedVpnResult(action) }
  }
  const current = (): void => {
    const active = readSession()
    if (active?.user.id !== owner || active.signedInAt !== session.signedInAt)
      throw new Error('Please sign in again.')
  }
  if (action !== 'status' && busy) throw new Error('Another TCF VPN action is running.')
  if (action !== 'status') busy = true
  const controller = new AbortController()
  const timer = setInterval(() => { try { current() } catch { controller.abort() } }, 250)
  try {
    const saved = await getSecret(key(owner))
    const username = input === undefined ? saved ?? '' : vpnUsername(input)
    current()
    // Dev Remote can still use a previously provisioned Windows account. The
    // same native Windows verification runs before it can dial.
    if (action === 'connect' && !username && useExistingWindowsAccount) {
      const connection = await runOfficeVpn('connect', undefined, controller.signal, undefined, false, false, report)
      current()
      return { username, connection }
    }
    if ((action === 'setup' || action === 'connect') && !username) throw new Error('Enter your VPN username in Profile Settings > TCF VPN first.')
    if (username) vpnUsername(username)
    if (action === 'connect' || action === 'setup') report?.('provisioning')
    const provisioning = action === 'connect' || action === 'setup' ? await readOfficeVpnProvisioning() : undefined
    current()
    if (action === 'connect') {
      const setup = await runOfficeVpn('setup', username, controller.signal, provisioning, false, false, report)
      current()
      if (!setup.ok) return { username, connection: setup }
    }
    const connection = action === 'setup' || action === 'connect'
      ? await runOfficeVpn(action, username, controller.signal, provisioning, true, false, report)
      : await runOfficeVpn(action, undefined, controller.signal, undefined)
    current()
    if (connection.ok && (action === 'setup' || action === 'connect')) await setSecret(key(owner), username)
    return { username, connection }
  } finally {
    clearInterval(timer)
    if (action !== 'status') busy = false
  }
}

export async function connectProfileVpn(report?: ReportVpnStage): Promise<OfficeVpnResult> {
  return (await profileVpnAction('connect', undefined, true, report)).connection
}

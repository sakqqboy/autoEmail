import { ipcMain } from 'electron'
import { answerVpnUsername, clearOfficeDemandHold } from '../network-monitor/office-demand'
import { requireSignedIn } from '../auth/session'
import type { IpcResult } from '../../shared/types'
import type { ProfileVpnState } from '../../shared/profileVpn'
import { profileVpnAction } from '../network-monitor/profile-vpn'
import { beginVpnProgress, vpnProgressSnapshot } from '../network-monitor/vpn-progress'

export function registerProfileVpnHandlers(): void {
  ipcMain.handle('profile-vpn:progress-snapshot', event => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return []
    return vpnProgressSnapshot(event.sender)
  })
  ipcMain.handle('profile-vpn:answer-username', (event, id: unknown, name: unknown) => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Open TCF Connect first.')
    requireSignedIn()
    answerVpnUsername(event.sender.id, id, name)
  })
  for (const action of ['status', 'setup', 'connect', 'disconnect'] as const) {
    ipcMain.handle(`profile-vpn:${action}`, async (event, username?: unknown): Promise<IpcResult<ProfileVpnState>> => {
      let progress: ReturnType<typeof beginVpnProgress> | undefined
      try {
        if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Open VPN settings in the main TCF Connect window.')
        if (action === 'setup' || action === 'connect') progress = beginVpnProgress(event.sender)
        const value = await profileVpnAction(action, action === 'setup' || action === 'connect' ? username : undefined,
          action === 'connect' && username === undefined, progress?.report)
        if (value.connection.ok && (action === 'setup' || action === 'connect')) clearOfficeDemandHold()
        return { ok: true, value }
      } catch (error) {
        return { ok: false, error: { message: error instanceof Error ? error.message : 'TCF VPN is unavailable.' } }
      } finally {
        progress?.end()
      }
    })
  }
}

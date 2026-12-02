import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import type { VpnProgress, VpnStage } from '../../shared/profileVpn'
import { readSession } from '../auth/session'

type Entry = { session: string; progress: VpnProgress }
const active = new WeakMap<WebContents, Map<string, Entry>>()

export function vpnProgressSnapshot(target: WebContents): VpnProgress[] {
  const session = readSession()?.signedInAt
  return Array.from(active.get(target)?.values() ?? [])
    .filter(entry => entry.session === session).map(entry => entry.progress)
}

export function beginVpnProgress(target: WebContents) {
  const session = readSession()?.signedInAt
  if (!session) throw new Error('Please sign in to TCF Connect first.')
  const id = randomUUID()
  const entries = active.get(target) ?? new Map<string, Entry>()
  active.set(target, entries)
  const entry: Entry = { session, progress: { id, startedAt: Date.now(), stage: 'preparing' } }
  entries.set(id, entry)
  const send = () => {
    if (!target.isDestroyed()) target.send('profile-vpn:progress', vpnProgressSnapshot(target))
  }
  send()
  return {
    report(stage: VpnStage) {
      if (!entries.has(id) || entry.progress.stage === stage) return
      entry.progress = { ...entry.progress, stage }
      send()
    },
    end() { if (entries.delete(id)) send() }
  }
}

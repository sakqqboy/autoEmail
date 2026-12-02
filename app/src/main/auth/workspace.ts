import { programAccess, type AppControlState } from '../../shared/appControl'
import type { OrganizationSummary } from '../../shared/organization'
import { provisioningPaths, type ProvisioningSettings } from '../../shared/provisioning'
import { connect, isCentralAssetApiConfigured, requestFromRenderer } from '../api/tcf-asset'
import { readSession } from './session'

type Check = { name: string; ready: boolean; detail: string; hpeLoginEmail?: string }
let owner = ''
let results: Check[] = []
let pending: Promise<void> | undefined
let startup: Promise<void> | undefined
let timer: ReturnType<typeof setTimeout> | undefined

function sessionKey(): string {
  const session = readSession()
  return session ? session.user.id + '/' + session.signedInAt : ''
}

export function workspaceConnections(): Check[] {
  return owner === sessionKey() ? results : []
}

export function resetWorkspaceConnections(): void {
  clearTimeout(timer)
  owner = ''
  pending = undefined
  startup = undefined
  results = []
}

async function prepare(key: string, coreReady: () => void): Promise<void> {
  const checked: Check[] = []
  const check = async (name: string, run: () => Promise<void>): Promise<void> => {
    if (key !== sessionKey()) return
    try { await run(); checked.push({ name, ready: true, detail: 'Ready' }) }
    catch { checked.push({ name, ready: false, detail: 'Unavailable. The connection will be checked again automatically.' }) }
    if (key === sessionKey()) results = [...checked]
  }
  const read = <T>(path: string, query?: Record<string,string>): Promise<T> => {
    if (key !== sessionKey()) throw new Error('The signed-in account changed.')
    return requestFromRenderer<T>({ path,query })
  }
  const post = <T>(path: string): Promise<T> => {
    if (key !== sessionKey()) throw new Error('The signed-in account changed.')
    return requestFromRenderer<T>({ method: 'POST', path, body: {} })
  }

  await connect()
  const [controls, mail] = await Promise.all([
    read<AppControlState>('/app-control'),
    read<{ enabled: boolean; canManage: boolean }>('/mail-jobs/settings')
  ])
  coreReady()
  const tasks = [
    check('Employee directory', async () => {
      if (programAccess('employee-directory', controls) === 'manage') {
        const summary = await read<OrganizationSummary>('/workspace/directory/summary')
        if (!summary.lastSync || Date.now() - Date.parse(summary.lastSync.completedAt) > 6 * 3600_000)
          await post('/workspace/directory/sync-tcg')
      }

    }),
    check('Attendance', async () => {
      const value = await read<{status:string}>('/workforce/presence',{summary:'true'})
      if (value.status !== 'live') throw new Error('A scanner is unavailable.')
    })
  ]
  if (programAccess('configuration-reminders', controls) === 'manage') {
    tasks.push(check('Shared SMTP', async () => {
      if (!mail.enabled) throw new Error('SMTP configuration is missing.')
      if (mail.canManage) await post('/mail-jobs/settings/verify')
    }))
  }
  if (programAccess('new-employee-email', controls) === 'manage') {
    tasks.push(check('Mail providers', async () => {
      const settings = await read<ProvisioningSettings>(provisioningPaths.settings)
      if (!settings.mayRequest) return
      const providers = settings.services?.length ? settings.services : [settings]
      await Promise.all(providers.map(service => check(service.domain, async () => {
        const connection = await post<{ready: boolean}>(provisioningPaths.connection(service.serviceId))
        if (!connection.ready) throw new Error('Mail provider is unavailable.')
      })))
      if (checked.some(result => !result.ready && providers.some(provider => provider.domain === result.name))) throw new Error('A mail provider is unavailable.')
    }))
  }
  if (controls.department === 'it' && programAccess('network-monitor', controls) !== 'none') {
    let hpeLoginEmail: string | undefined
    tasks.push(check('HPE Instant On', async () => {
      const live = await read<{hpe?: {connected: boolean; email?: string | null; error?: string | null}}>('/network-monitor/live',{section:'hpe-status'})
      if (!live.hpe?.connected || live.hpe.error) {
        if (programAccess('network-monitor', controls) === 'manage' && (!live.hpe?.connected || /sign.in|expired|password|MFA/i.test(live.hpe.error ?? ''))) hpeLoginEmail = live.hpe?.email ?? ''
        throw new Error('HPE is unavailable.')
      }
    }).then(() => {
      const state = checked.find(check => check.name === 'HPE Instant On')
      if (state && hpeLoginEmail !== undefined) { state.hpeLoginEmail = hpeLoginEmail; state.detail = 'Shared HPE sign-in required.' }
    }))
  }
  await Promise.all(tasks)
  if (key === sessionKey()) results = checked
}

export async function initializeWorkspace(): Promise<void> {
  if (!isCentralAssetApiConfigured()) return
  const key = sessionKey()
  if (!key) return
  if (owner === key && pending) return startup
  if (owner === key && timer && results.length) return
  resetWorkspaceConnections()
  owner = key
  let coreReady!: () => void
  let coreFailed!: (reason:unknown) => void
  startup = new Promise<void>((resolve,reject) => {coreReady=resolve;coreFailed=reject})
  const work = prepare(key,coreReady).catch(coreFailed).finally(() => {
    if (owner !== key) return
    pending = undefined
    const delay = !results.length || results.some(check => !check.ready) ? 60_000 : 15 * 60_000
    timer = setTimeout(() => {
      timer = undefined
      if (key === sessionKey()) void initializeWorkspace().catch(() => undefined)
    }, delay)
    timer.unref()
  })
  pending = work
  return startup
}

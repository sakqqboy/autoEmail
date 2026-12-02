import { ipcMain, app, powerMonitor } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { renewRemoteSupport, startRemoteSupport, supportApiUrl } from '../api/tcf-asset'
import { openSupportTransport } from './remote-support-transport'
import { readSession, requireSignedIn } from '../auth/session'
import type { IpcResult } from '../../shared/types'

function executable(): string {
  const local = process.env['TCF_CONNECT_LOCAL_PROFILE'] === '1'
  return join(process.env.LOCALAPPDATA!, 'Programs', local ? 'TCF Remote Support Local' : 'TCF Remote Support', 'TCF Remote Support.exe')
}
let child: ChildProcess | undefined
let activeTransport: Awaited<ReturnType<typeof openSupportTransport>> | undefined
let opening = false
let generation = 0

export function stopRemoteSupport(): void {
  generation++
  activeTransport?.close()
  // EOF on the private pipe also terminates the companion if Electron crashes.
  child?.stdin?.end()
}
async function revoke(base: string, token: string): Promise<void> {
  await fetch(base + '/remote-support/stream', { method: 'DELETE', headers: { 'X-Support-Token': token },
    redirect: 'error', signal: AbortSignal.timeout(3500) }).catch(() => {})
}
export function registerRemoteSupport(): void {
  ipcMain.handle('support:setup-url', () => app.isPackaged && process.env.TCF_CONNECT_LOCAL_PROFILE !== '1'
    ? `https://kpconnext.com/api/v1/client-updates/tcf-remote-desktop-${app.getVersion()}-setup.zip` : null)
  app.on('before-quit', stopRemoteSupport)
  powerMonitor.on('lock-screen', stopRemoteSupport)
  powerMonitor.on('suspend', stopRemoteSupport)
  ipcMain.handle('support:installed', event => event.senderFrame === event.sender.mainFrame && !!readSession() && existsSync(executable()))
  ipcMain.handle('support:start', async (event, code?: unknown): Promise<IpcResult<void>> => {
    try {
      if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Open Remote Desktop from your TCF Connect account menu.')
      const session = requireSignedIn()
      if (code !== undefined && (typeof code !== 'string' || !/^\d{6}$/.test(code))) throw new Error('Enter the six-digit support code.')
      const exe = executable()
      if (!existsSync(exe)) throw new Error('Remote Desktop is not installed. Run the optional Remote Desktop setup and accept installation.')
      if (opening || child) throw new Error('Close the current remote support window before starting another session.')
      const owner = generation
      opening = true
      try {
        const base = supportApiUrl()
        const grant = await startRemoteSupport(base, code as string | undefined)
        let transport: Awaited<ReturnType<typeof openSupportTransport>> | undefined
        try {
          transport = await openSupportTransport(base, grant.token)
          if (owner !== generation || readSession()?.signedInAt !== session.signedInAt) throw new Error('The signed-in session changed.')
          activeTransport = transport
          const launch = { ...grant, token: transport.token, url: transport.url, host: code === undefined }
          const process = spawn(exe, [], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: false })
          child = process
          const renew = setInterval(() => {
            if (child !== process || readSession()?.signedInAt !== session.signedInAt) return
            void renewRemoteSupport(base, grant.token).catch(() => { if (child === process) stopRemoteSupport() })
          }, 60_000)
          const check = setInterval(() => {
            if (readSession()?.signedInAt !== session.signedInAt) stopRemoteSupport()
          }, 1000)
          process.once('close', () => {
            transport?.close()
            if (activeTransport === transport) activeTransport = undefined
            clearInterval(check)
            clearInterval(renew)
            if (child === process) child = undefined
            void revoke(base, grant.token)
          })
          process.stdin.on('error', () => {})
          await new Promise<void>((resolve, reject) => {
            process.once('error', reject)
            process.once('spawn', () => process.stdin.write(JSON.stringify(launch) + '\n', error => error ? reject(error) : resolve()))
          })
        } catch (error) {
          transport?.close()
          if (activeTransport === transport) activeTransport = undefined
          await revoke(base, grant.token)
          throw error
        }
      } finally { opening = false }
      return { ok: true, value: undefined }
    } catch (error) {
      return { ok: false, error: { message: error instanceof Error ? error.message : 'Unable to open Remote Desktop.' } }
    }
  })
}


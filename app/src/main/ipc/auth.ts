import { ipcMain } from 'electron'
import type { AuthSession, LoginRequest } from '../../shared/auth'
import type { IpcResult } from '../../shared/types'
import { rememberCurrentLogin, sessionForStartup, signIn, signOut } from '../auth/session'
import { toAppError } from './result'
import { initializeWorkspace, resetWorkspaceConnections, workspaceConnections } from '../auth/workspace'
import { stopTimeAttendanceForSignOut } from './time-attendance'
import { stopRemoteSupport } from './remote-support'
import { startAppPresence,stopAppPresence } from '../auth/presence'

export function registerAuthHandlers(): void {
  ipcMain.handle('auth:session', async (): Promise<IpcResult<AuthSession | null>> => {
    try {
      const session = await sessionForStartup()
      if (session) {await initializeWorkspace();await startAppPresence()}
      else await stopAppPresence()
      return { ok: true, value: session }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'The shared workspace could not be loaded. Check your internet connection and sign in again.') }
    }
  })

  ipcMain.handle(
    'auth:login',
    async (_event, request: LoginRequest): Promise<IpcResult<AuthSession>> => {
      try {
        await stopAppPresence()
        const session = await signIn(request)
        try {
          await initializeWorkspace()
          await startAppPresence()
        } catch (error) {
          return { ok: false, error: toAppError(error, 'Signed in to TCG Workspace, but the shared workspace could not be loaded. Check your connection and try again.') }
        }
        return { ok: true, value: session }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, loginMessage(error))
        }
      }
    }
  )

  ipcMain.handle('auth:connections', () => workspaceConnections())
  ipcMain.handle('auth:remember-login', async (_event, password: string): Promise<IpcResult<null>> => {
    try { await rememberCurrentLogin(password); return { ok: true, value: null } }
    catch (error) { return { ok: false, error: toAppError(error, loginMessage(error)) } }
  })

  ipcMain.handle('auth:logout', async (): Promise<IpcResult<null>> => {
    await stopAppPresence()
    resetWorkspaceConnections()
    stopTimeAttendanceForSignOut()
    stopRemoteSupport()
    await signOut()
    return { ok: true, value: null }
  })
}

function loginMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message.toLocaleLowerCase() : ''
  if (detail.includes('invalid username or password')) return 'The employee ID or password is incorrect.'
  if (detail.includes('inactive')) return 'This account is inactive. Please contact HR.'
  if (detail.includes('password setup')) return 'Please finish setting your password in TCG Workspace first.'
  if (detail.includes('fetch') || detail.includes('network') || detail.includes('timeout')) {
    return 'TCG Workspace could not be reached. Check your internet connection and try again.'
  }
  return 'TCF Connect could not sign you in.'
}

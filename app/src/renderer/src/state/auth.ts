import { create } from 'zustand'
import type { AuthSession } from '@shared/auth'
import type { AppError } from '@shared/types'

interface AuthState {
  status: 'checking' | 'signed-out' | 'signed-in'
  session: AuthSession | null
  error: AppError | null
  busy: boolean
  revealAfterLogout: boolean
  finishLogoutReveal: () => void
  checkSession: () => Promise<void>
  login: (employeeId: string, password: string, remember?: boolean) => Promise<boolean>
  logout: () => Promise<void>
  clearError: () => void
}

export const useAuth = create<AuthState>((set) => ({
  status: 'checking',
  session: null,
  error: null,
  busy: false,
  revealAfterLogout: false,
  finishLogoutReveal: () => set({ revealAfterLogout: false }),

  checkSession: async () => {
    const result = await window.api.auth.session()
    if (!result.ok) {
      set({ status: 'signed-out', session: null, error: result.error })
      return
    }
    set({
      status: result.value ? 'signed-in' : 'signed-out',
      session: result.value,
      error: null
    })
  },

  login: async (employeeId, password, remember) => {
    set({ busy: true, error: null, revealAfterLogout: false })
    let result
    try {
      result = await window.api.auth.login({ employeeId, password, remember })
    } catch {
      set({ busy: false, status: 'signed-out', session: null,
        error: { message: 'Unable to sign in. Please try again.' } })
      return false
    }
    if (!result.ok) {
      set({ busy: false, status: 'signed-out', session: null, error: result.error })
      return false
    }
    set({ busy: false, status: 'signed-in', session: result.value, error: null })
    return true
  },

  logout: async () => {
    await window.api.auth.logout()
    set({ status: 'signed-out', session: null, error: null, busy: false, revealAfterLogout: true })
  },

  clearError: () => set({ error: null })
}))

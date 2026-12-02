import { create } from 'zustand'
import type { AssetConnection } from '@shared/asset'
import type { AppError } from '@shared/types'

/**
 * What the stores program knows right now.
 *
 * One store for the program as a whole, because "can the server be reached"
 * and "who am I there" are asked once and answered for every screen. It is
 * deliberately not part of `session.ts`: a sending run and a stores connection
 * have nothing to do with each other, and the rule in `navigation.ts` — that
 * leaving a tool discards nothing — applies here too. Walking out to the
 * department page and back finds the connection still made.
 *
 * `connect()` is safe to call again at any time; it is what the "Try again"
 * button on the error screen does.
 */
export type AssetStatus = 'idle' | 'connecting' | 'ready' | 'failed'

/** The program's screens, in the order the tab strip shows them. */
export type AssetScreenId =
  | 'dashboard'
  | 'store'
  | 'catalogue'
  | 'requisitions'
  | 'approvals'
  | 'issue'
  | 'documents'
  | 'counts'
  | 'reports'
  | 'settings'

interface AssetState {
  status: AssetStatus
  connection: AssetConnection | null
  error: AppError | null
  /** The API address in use, for the details copied to IT. */
  address: string
  screen: AssetScreenId
  connect: () => Promise<void>
  openScreen: (screen: AssetScreenId) => void
}

export const useAsset = create<AssetState>((set, get) => ({
  status: 'idle',
  connection: null,
  error: null,
  address: '',
  screen: 'dashboard',

  connect: async () => {
    if (get().status === 'connecting') return
    set({ status: 'connecting', error: null })

    const address = await window.api.asset.address()
    const result = await window.api.asset.connect()
    set({ address: address.ok ? address.value : '' })

    if (result.ok) {
      set({ status: 'ready', connection: result.value, error: null })
      return
    }
    // The last good connection is kept: a screen that was open stays readable
    // while the banner says the server has stopped answering.
    set({ status: 'failed', error: result.error })
  },

  openScreen: (screen) => set({ screen })
}))

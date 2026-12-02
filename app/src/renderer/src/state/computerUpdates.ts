import { create } from 'zustand'

export const useComputerUpdates = create<{
  revision: string
  connected: boolean
  activity: string
  pendingCount: number | null
}>(() => ({ revision: '', connected: false, activity: '', pendingCount: null }))

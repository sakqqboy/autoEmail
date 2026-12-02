import { create } from 'zustand'
import type { ChatSummary } from './assetApi'

interface ChatState {
  people: number
  messages: number
  revision: number
  rows: ChatSummary[]
  open: boolean
  target: ChatSummary | null
  show: (target?: ChatSummary) => void
  close: () => void
}
export const useChat = create<ChatState>((set) => ({
  people: 0, messages: 0, revision: 0, rows: [], open: false, target: null,
  show: (target) => set({ open: true, target: target ?? null }),
  close: () => set({ open: false, target: null })
}))

import { create } from 'zustand'

export interface ServiceNotice {
  id: string
  title: string
  message: string
  open?: () => void
}
interface NotificationState {
  userId: string
  rows: ServiceNotice[]
  read: string[]
  setUser(userId: string): void
  replace(source: string, rows: ServiceNotice[]): void
  add(row: ServiceNotice): void
  markRead(ids: string[]): void
}
const key = (userId: string): string => `tcf-connect:notification-reads:${userId}`

// Only acknowledgement IDs are persisted. Employee details stay in the live,
// authenticated feed, and chat messages never enter this store.
export const useNotifications = create<NotificationState>((set, get) => ({
  userId: '', rows: [], read: [],
  setUser(userId) {
    if (get().userId === userId) return
    let read: string[] = []
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key(userId)) ?? '[]')
      if (Array.isArray(saved)) read = saved.filter((id): id is string => typeof id === 'string')
    } catch { /* In-memory acknowledgements still work. */ }
    set({ userId, rows: [], read })
  },
  replace(source, rows) { set(state => ({ rows: [...rows, ...state.rows.filter(row => !row.id.startsWith(`${source}:`))] })) },
  add(row) { set(state => ({ rows: [row, ...state.rows.filter(old => old.id !== row.id)].slice(0, 200) })) },
  markRead(ids) {
    const read = [...new Set([...get().read, ...ids])].slice(-5000)
    set({ read })
    try { localStorage.setItem(key(get().userId), JSON.stringify(read)) } catch { /* Keep session state. */ }
  }
}))

export const unreadServiceCount = (state: NotificationState): number => state.rows.filter(row => !state.read.includes(row.id)).length

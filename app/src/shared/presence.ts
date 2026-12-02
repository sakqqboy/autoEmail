export type PresenceStatus = 'online' | 'busy' | 'offline'
export const PRESENCE_CHANGED_EVENT = 'tcf-connect:presence-changed'

export interface PresenceOption {
  value: PresenceStatus
  label: string
}

export const PRESENCE_OPTIONS: readonly PresenceOption[] = [
  { value: 'online', label: 'Available / Online' },
  { value: 'busy', label: 'Busy' },
  { value: 'offline', label: 'Offline' }
]

interface PresenceStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

export const presenceStorageKey = (employeeId: string): string =>
  `tcf-connect:presence:${employeeId.trim() || 'guest'}`

export function readPresence(storage: Pick<PresenceStorage, 'getItem'>, employeeId: string): PresenceStatus {
  const saved = storage.getItem(presenceStorageKey(employeeId))
  return saved === 'busy' || saved === 'offline' || saved === 'online' ? saved : 'online'
}

export function savePresence(
  storage: Pick<PresenceStorage, 'setItem'>,
  employeeId: string,
  presence: PresenceStatus
): void {
  storage.setItem(presenceStorageKey(employeeId), presence)
}

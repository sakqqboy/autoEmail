import { describe, expect, it } from 'vitest'
import { presenceStorageKey, readPresence, savePresence } from '../src/shared/presence'

function memoryStorage(): {
  values: Map<string, string>
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
} {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) }
  }
}

describe('profile presence', () => {
  it('starts as available / online', () => {
    expect(readPresence(memoryStorage(), '5002')).toBe('online')
  })

  it('saves the selected status for each employee', () => {
    const storage = memoryStorage()
    savePresence(storage, '5002', 'busy')
    savePresence(storage, '5003', 'offline')

    expect(readPresence(storage, '5002')).toBe('busy')
    expect(readPresence(storage, '5003')).toBe('offline')
    expect(storage.values.get(presenceStorageKey('5002'))).toBe('busy')
  })

  it('falls back safely when stored data is invalid', () => {
    const storage = memoryStorage()
    storage.values.set(presenceStorageKey('5002'), 'away')
    expect(readPresence(storage, '5002')).toBe('online')
  })
})

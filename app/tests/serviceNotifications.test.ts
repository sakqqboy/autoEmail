import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNotifications, unreadServiceCount } from '../src/renderer/src/state/notifications'

describe('service notification acknowledgements', () => {
  beforeEach(() => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
    useNotifications.setState({ userId: '', rows: [], read: [] })
  })
  afterEach(() => vi.unstubAllGlobals())
  const request = { id: 'computer:1:REQUESTED', title: 'New computer request', message: 'Demo employee' }
  it('does not re-count acknowledged requests after reconnect or login, but counts a new pickup status', () => {
    useNotifications.getState().setUser('IT-A')
    useNotifications.getState().replace('computer', [request])
    expect(unreadServiceCount(useNotifications.getState())).toBe(1)
    useNotifications.getState().markRead([request.id])
    useNotifications.getState().setUser('')
    useNotifications.getState().setUser('IT-A')
    useNotifications.getState().replace('computer', [request])
    expect(unreadServiceCount(useNotifications.getState())).toBe(0)
    useNotifications.getState().replace('computer', [{ ...request, id: 'computer:1:READY' }])
    expect(unreadServiceCount(useNotifications.getState())).toBe(1)
    useNotifications.getState().replace('computer', [])
    expect(unreadServiceCount(useNotifications.getState())).toBe(0)
  })
  it('keeps account reads separate and preserves other notification types when a feed changes', () => {
    useNotifications.getState().setUser('A')
    useNotifications.getState().replace('computer', [request])
    useNotifications.getState().add({ id: 'announcement:1', title: 'Announcement', message: 'Office update' })
    useNotifications.getState().markRead([request.id])
    useNotifications.getState().replace('computer', [])
    expect(unreadServiceCount(useNotifications.getState())).toBe(1)
    useNotifications.getState().setUser('B')
    expect(useNotifications.getState().rows).toEqual([])
    useNotifications.getState().replace('computer', [request])
    expect(unreadServiceCount(useNotifications.getState())).toBe(1)
  })
})

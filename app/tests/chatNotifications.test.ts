import { describe, expect, it } from 'vitest'
import { newUnreadMessages } from '../src/shared/chatNotifications'

describe('incoming chat notifications', () => {
  const row = { tcgUserId: 'bob', unread: 1, lastIncomingId: 20, lastSentAt: '2026-10-09T10:00:00Z', lastWasMine: false }
  it('does not replay old unread messages at sign-in or repeat an already announced message', () => {
    expect(newUnreadMessages([row], null)).toEqual([])
    expect(newUnreadMessages([row], new Map([['bob', 20]]))).toEqual([])
  })
  it('notifies the first incoming message in a previously outgoing-only conversation', () => {
    expect(newUnreadMessages([row], new Map([['bob', row.lastSentAt]]))).toEqual([row])
  })
  it('distinguishes messages sent in the same second, even when a reply became the newest message', () => {
    const incoming = { ...row, lastWasMine: true, lastIncomingId: 21 }
    expect(newUnreadMessages([incoming], new Map([['bob', 20]]))).toEqual([incoming])
  })
  it('ignores messages read on another device', () => {
    expect(newUnreadMessages([{ ...row, unread: 0 }], new Map([['bob', 19]]))).toEqual([])
  })
})

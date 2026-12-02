import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  server.directory.set([
    person({ tcgUserId: 'u-alice', employeeCode: 'CHAT-A', displayName: 'Alice HR', department: 'HR Department' }),
    person({ tcgUserId: 'u-bob', employeeCode: 'CHAT-B', displayName: 'Bob IT', department: 'IT Department' }),
    person({ tcgUserId: 'u-charlie', employeeCode: 'CHAT-C', displayName: 'Charlie Legal', department: 'Legal Department' })
  ], 'u-alice')
  await server.call('/auth/me', { token: 't-alice' })
  await server.call('/auth/me', { token: 't-bob' })
  await server.call('/auth/me', { token: 't-charlie' })
})

afterAll(async () => { await server?.close() })

describe('private cross-department chat', () => {
  it('sends a message across departments and shows the correct side to each participant', async () => {
    const sent = await server.call('/chat/with/u-bob', {
      token: 't-alice', method: 'POST', body: { body: 'Hello from HR' }
    })
    expect(sent.status).toBe(201)
    expect(sent.body.data).toMatchObject({ body: 'Hello from HR', mine: true })

    const alice = await server.call('/chat/with/u-bob', { token: 't-alice' })
    expect(alice.status).toBe(200)
    expect(alice.body.data).toMatchObject({
      person: { displayName: 'Bob IT', departmentCode: 'IT' },
      messages: [{ body: 'Hello from HR', mine: true }]
    })

    const bob = await server.call('/chat/with/u-alice', { token: 't-bob' })
    expect(bob.status).toBe(200)
    expect(bob.body.data).toMatchObject({
      person: { displayName: 'Alice HR', departmentCode: 'HR' },
      messages: [{ body: 'Hello from HR', mine: false }]
    })
  })

  it('does not expose another pair’s conversation', async () => {
    const outsider = await server.call('/chat/with/u-bob', { token: 't-charlie' })
    expect(outsider.status).toBe(200)
    expect((outsider.body.data as { messages: unknown[] }).messages).toEqual([])
  })

  it('refuses blank, oversized and self-addressed messages', async () => {
    expect((await server.call('/chat/with/u-bob', { token: 't-alice', method: 'POST', body: { body: '   ' } })).status).toBe(400)
    expect((await server.call('/chat/with/u-bob', { token: 't-alice', method: 'POST', body: { body: 'x'.repeat(4001) } })).status).toBe(400)
    expect((await server.call('/chat/with/u-alice', { token: 't-alice', method: 'POST', body: { body: 'Note to self' } })).status).toBe(400)
  })
})

/**
 * The home screen's chat list, and the number on its icon.
 *
 * The count is of *people*, not messages — that is what the customer asked for,
 * and the two differ the moment somebody sends twice.
 */
describe('the chat list and the unread count', () => {
  it('shares the presence each person selected with their conversation partners', async () => {
    expect((await server.call('/chat/presence', { token: 't-bob' })).body.data).toEqual({ status: 'offline',preference:'online' })
    await server.call('/chat/presence/sessions',{token:'t-bob',method:'POST',body:{sessionId:'10000000-0000-4000-8000-000000000001'}})
    expect((await server.call('/chat/presence', {
      token: 't-bob', method: 'PUT', body: { status: 'busy' }
    })).body.data).toEqual({ status: 'busy',preference:'busy' })

    const list = await server.call('/chat/conversations', { token: 't-alice' })
    const bob = (list.body.data as { displayName: string; presenceStatus: string }[])
      .find((row) => row.displayName === 'Bob IT')
    expect(bob?.presenceStatus).toBe('busy')

    const conversation = await server.call('/chat/with/u-bob', { token: 't-alice' })
    expect((conversation.body.data as { person: { presenceStatus: string } }).person.presenceStatus).toBe('busy')
  })

  it('refuses an unknown presence value', async () => {
    expect((await server.call('/chat/presence', {
      token: 't-bob', method: 'PUT', body: { status: 'away' }
    })).status).toBe(400)
  })

  it('counts people, not messages, and clears when the conversation is opened', async () => {
    // Bob sends Alice two; Charlie sends one. Two people are waiting.
    for (const body of ['Are you there?', 'Still waiting']) {
      await server.call('/chat/with/u-alice', { token: 't-bob', method: 'POST', body: { body } })
    }
    await server.call('/chat/with/u-alice', { token: 't-charlie', method: 'POST', body: { body: 'Legal here' } })

    let unread = await server.call('/chat/unread', { token: 't-alice' })
    expect(unread.body.data).toEqual({ people: 2, messages: 3 })

    // Opening Bob's conversation reads it. Charlie is still waiting.
    await server.call('/chat/with/u-bob/read', { token: 't-alice', method: 'POST' })
    unread = await server.call('/chat/unread', { token: 't-alice' })
    expect(unread.body.data).toEqual({ people: 1, messages: 1 })

    await server.call('/chat/with/u-charlie/read', { token: 't-alice', method: 'POST' })
    expect((await server.call('/chat/unread', { token: 't-alice' })).body.data).toEqual({ people: 0, messages: 0 })
  })

  it('lists everyone the caller is talking to, newest conversation first', async () => {
    const list = await server.call('/chat/conversations', { token: 't-alice' })
    expect(list.status).toBe(200)
    const rows = list.body.data as { displayName: string; lastMessage: string; unread: number }[]
    expect(rows.map((row) => row.displayName)).toEqual(['Charlie Legal', 'Bob IT'])
    expect(rows[0]).toMatchObject({ lastMessage: 'Legal here', unread: 0 })
  })

  it('shows a new message as unread again without losing what was already read', async () => {
    await server.call('/chat/with/u-alice', { token: 't-bob', method: 'POST', body: { body: 'One more' } })
    expect((await server.call('/chat/unread', { token: 't-alice' })).body.data).toEqual({ people: 1, messages: 1 })

    const list = await server.call('/chat/conversations', { token: 't-alice' })
    const bob = (list.body.data as { displayName: string; unread: number }[]).find((row) => row.displayName === 'Bob IT')
    expect(bob?.unread).toBe(1)
  })

  it('never counts the caller’s own messages as unread to themselves', async () => {
    await server.call('/chat/with/u-bob', { token: 't-alice', method: 'POST', body: { body: 'Replying now' } })
    const mine = (await server.call('/chat/unread', { token: 't-alice' })).body.data as { messages: number }
    // Still just Bob's "One more" — sending does not add to your own count.
    expect(mine.messages).toBe(1)
  })

  it('has nothing to show somebody who has never chatted', async () => {
    expect((await server.call('/chat/conversations', { token: 't-charlie' })).body.data).toHaveLength(1)
    expect((await server.call('/chat/with/u-bob/read', { token: 't-charlie', method: 'POST' })).body.data)
      .toEqual({ lastReadMessageId: 0 })
  })
})


describe('live chat updates', () => {
  it('wakes a recipient after a committed send and isolates other conversations', async () => {
    const before = await server.call('/chat/updates', { token: 't-alice' })
    const revision = (before.body.data as { revision: string }).revision
    let resolved = false
    const pending = server.call(`/chat/updates?revision=${encodeURIComponent(revision)}`, { token: 't-alice' }).then((value) => { resolved = true; return value })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(resolved).toBe(false)
    await server.call('/chat/with/u-alice', { token: 't-bob', method: 'POST', body: { body: 'Instant update one' } })
    const update = await pending
    expect(update.status).toBe(200)
    const data = update.body.data as { revision: string; conversations: { tcgUserId: string; lastIncomingId: number; lastIncomingMessage: string }[]; unread: { people: number } }
    expect(data.revision).not.toBe(revision)
    const bob = data.conversations.find((row) => row.tcgUserId === 'u-bob')!
    expect(bob.lastIncomingMessage).toBe('Instant update one')
    await server.call('/chat/with/u-alice', { token: 't-bob', method: 'POST', body: { body: 'Instant update two' } })
    // Mark only the message already rendered. A simultaneous newer message remains unread.
    await server.call('/chat/with/u-bob/read', { token: 't-alice', method: 'POST', body: { throughId: bob.lastIncomingId } })
    const list = await server.call('/chat/conversations', { token: 't-alice' })
    expect((list.body.data as { tcgUserId: string; unread: number }[]).find((row) => row.tcgUserId === 'u-bob')?.unread).toBe(1)
    const outsider = await server.call('/chat/updates', { token: 't-charlie' })
    expect(JSON.stringify(outsider.body.data)).not.toContain('Instant update')
  })
})

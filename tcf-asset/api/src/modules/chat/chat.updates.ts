import { EventEmitter } from 'node:events'
import type { RequestContext } from '../../common/context.ts'
import * as repository from './chat.repository.ts'

const changes = new EventEmitter()
changes.setMaxListeners(0)
export function notifyChatUsers(...ids: number[]): void {
  for (const id of ids) changes.emit(String(id))
}

/** A held authenticated request wakes after commit. Database checks also cover other API workers. */
export async function chatUpdates(context: RequestContext, previous: string, signal: AbortSignal) {
  const id = context.caller.user.id
  const until = Date.now() + 14_000
  while (!signal.aborted) {
    let wake!: () => void
    let timer: ReturnType<typeof setTimeout> | undefined
    const waiting = new Promise<void>((resolve) => { wake = resolve })
    changes.once(String(id), wake)
    signal.addEventListener('abort', wake, { once: true })
    try {
      const row = await context.db.one<{ revision: string }>(`
        SELECT concat(
          (SELECT coalesce(max(id), 0) FROM direct_messages WHERE sender_user_id = $1 OR recipient_user_id = $1), ':',
          (SELECT coalesce(sum(last_read_message_id), 0) FROM chat_reads WHERE reader_user_id = $1)
        ) AS revision`, [id])
      const revision = row?.revision ?? '0:0'
      if (revision !== previous || Date.now() >= until) {
        const [conversations, unread] = await Promise.all([
          repository.conversations(context.db, id), repository.unreadSenders(context.db, id)
        ])
        return { revision, conversations, unread: unread ?? { people: 0, messages: 0 } }
      }
      timer = setTimeout(wake, 1000)
      await waiting
    } finally {
      clearTimeout(timer)
      changes.removeListener(String(id), wake)
      signal.removeEventListener('abort', wake)
    }
  }
  return null
}

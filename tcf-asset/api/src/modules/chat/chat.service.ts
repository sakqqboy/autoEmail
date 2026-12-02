import type { RequestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import * as repository from './chat.repository.ts'
import { notifyChatUsers } from './chat.updates.ts'
import { touchPresenceSession,closePresenceSession } from './live-presence.ts'

async function otherPerson(context: RequestContext, tcgUserId: string): Promise<repository.ChatPerson> {
  const person = await repository.personByTcgId(context.db, tcgUserId)
  if (!person?.isActive) throw ApiError.notFound('That person is not available for chat.')
  if (person.id === context.caller.user.id) throw ApiError.validation('Choose another person to chat with.')
  return person
}

/**
 * The home screen's chat list: everyone this person is talking to, with how
 * many of each one's messages they have not read.
 *
 * No permission check beyond being signed in, because there is nothing to
 * check: the query only ever returns conversations the caller is one half of.
 */
export function conversations(context: RequestContext): Promise<repository.ChatSummary[]> {
  return repository.conversations(context.db, context.caller.user.id)
}

export async function presence(context: RequestContext) {
  return repository.presence(context.db, context.caller.user.id)
}

export async function presenceSession(context:RequestContext,sessionId:string,closed=false){
 await context.db.transaction({...context.audit,userId:context.caller.user.id},client=>
  (closed?closePresenceSession:touchPresenceSession)(client,context.caller.user.id,sessionId))
 return presence(context)
}

export async function setPresence(
  context: RequestContext,
  status: repository.PresenceStatus
): Promise<{ status: repository.PresenceStatus;preference:repository.PresenceStatus }> {
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.setPresence(client, context.caller.user.id, status)
  )
  return presence(context)
}

/** The number on the chat icon: how many people are waiting on a reply. */
export async function unread(context: RequestContext): Promise<{ people: number; messages: number }> {
  return (await repository.unreadSenders(context.db, context.caller.user.id)) ?? { people: 0, messages: 0 }
}

/**
 * Opening a conversation is reading it. `markRead` is called from the same
 * place the messages are fetched rather than from a button, because a button
 * that says "mark as read" next to a conversation you are looking at is asking
 * the reader to do the program's bookkeeping.
 */
export async function markRead(context: RequestContext, tcgUserId: string, throughId?: number): Promise<{ lastReadMessageId: number }> {
  const person = await otherPerson(context, tcgUserId)
  const lastReadMessageId = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.markRead(client, context.caller.user.id, person.id, throughId)
  )
  notifyChatUsers(context.caller.user.id)
  return { lastReadMessageId }
}

export async function conversation(context: RequestContext, tcgUserId: string, afterId = 0): Promise<{
  person: Omit<repository.ChatPerson, 'id' | 'isActive'>
  messages: repository.ChatMessage[]
}> {
  const person = await otherPerson(context, tcgUserId)
  return {
    person: {
      tcgUserId: person.tcgUserId,
      employeeCode: person.employeeCode,
      displayName: person.displayName,
      departmentCode: person.departmentCode,
      departmentName: person.departmentName,
      presenceStatus: person.presenceStatus
    },
    messages: await repository.messages(context.db, context.caller.user.id, person.id, afterId)
  }
}

export async function send(context: RequestContext, tcgUserId: string, body: string): Promise<repository.ChatMessage> {
  const person = await otherPerson(context, tcgUserId)
  const messageId = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.insertMessage(client, context.caller.user.id, person.id, body.trim())
  )
  notifyChatUsers(context.caller.user.id, person.id)
  const rows = await repository.messages(context.db, context.caller.user.id, person.id, messageId - 1)
  const message = rows.find((row) => row.id === messageId)
  if (!message) throw ApiError.internal('a chat message was written but could not be read back')
  return message
}

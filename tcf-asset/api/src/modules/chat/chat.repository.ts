import type { Client, Database } from '../../db/pool.ts'
import { effectivePresenceSql } from './live-presence.ts'

export type PresenceStatus = 'online' | 'busy' | 'offline'

export interface ChatPerson {
  id: number
  tcgUserId: string
  employeeCode: string | null
  displayName: string
  departmentCode: string | null
  departmentName: string | null
  presenceStatus: PresenceStatus
  isActive: boolean
}

export interface ChatMessage {
  id: number
  body: string
  sentAt: string
  mine: boolean
}

/** One row of the home screen's chat list. */
export interface ChatSummary {
  tcgUserId: string
  displayName: string
  employeeCode: string | null
  departmentCode: string | null
  departmentName: string | null
  /** The newest message either way, so the list can show a line of it. */
  lastMessage: string
  lastSentAt: string
  lastWasMine: boolean
  lastIncomingId: number | null
  lastIncomingMessage: string | null
  /** How many of *their* messages this caller has not read. */
  unread: number
  presenceStatus: PresenceStatus
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

export async function personByTcgId(db: Database, tcgUserId: string): Promise<ChatPerson | undefined> {
  return db.one<ChatPerson>(
    `SELECT u.id::int AS "id", u.tcg_user_id AS "tcgUserId", u.employee_code AS "employeeCode",
            u.display_name AS "displayName", d.code AS "departmentCode", d.name_en AS "departmentName",
            ${effectivePresenceSql()} AS "presenceStatus",
            u.is_active AS "isActive"
     FROM users u LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN chat_presence p ON p.user_id = u.id
     WHERE u.tcg_user_id = $1`,
    [tcgUserId]
  )
}

export function messages(db: Database, callerId: number, otherId: number, afterId = 0): Promise<ChatMessage[]> {
  return db.query<ChatMessage>(
    `SELECT * FROM (SELECT m.id::int AS "id", m.body, ${UTC('m.sent_at')} AS "sentAt",
            (m.sender_user_id = $1) AS "mine"
     FROM direct_messages m
     WHERE m.id > $3
       AND ((m.sender_user_id = $1 AND m.recipient_user_id = $2)
         OR (m.sender_user_id = $2 AND m.recipient_user_id = $1))
     ORDER BY m.id DESC
     LIMIT 500) recent ORDER BY id`,
    [callerId, otherId, afterId]
  )
}

export async function insertMessage(client: Client, senderId: number, recipientId: number, body: string): Promise<number> {
  const result = await client.query<{ id: number }>(
    `INSERT INTO direct_messages (sender_user_id, recipient_user_id, body)
     VALUES ($1, $2, $3) RETURNING id::int AS "id"`,
    [senderId, recipientId, body]
  )
  return result.rows[0]!.id
}

/**
 * Everyone this person has a conversation with, newest first.
 *
 * `unread` counts only messages the other person sent — your own are read by
 * definition — above the high-water mark in `chat_reads`. A pair with no row
 * there has never been opened, so everything from them is unread, which is why
 * the join is LEFT and the mark defaults to 0.
 *
 * The lateral join picks the newest message of the pair in one pass. The
 * alternative, a window function over every message the caller has ever
 * exchanged, read the whole table to show ten rows.
 */
export function conversations(db: Database, callerId: number, limit = 100): Promise<ChatSummary[]> {
  return db.query<ChatSummary>(
    `WITH partners AS (
       SELECT DISTINCT CASE WHEN m.sender_user_id = $1 THEN m.recipient_user_id ELSE m.sender_user_id END AS other_id
       FROM direct_messages m
       WHERE m.sender_user_id = $1 OR m.recipient_user_id = $1
     )
     SELECT u.tcg_user_id AS "tcgUserId", u.display_name AS "displayName",
            u.employee_code AS "employeeCode",
            d.code AS "departmentCode", d.name_en AS "departmentName",
            ${effectivePresenceSql('u','cp')} AS "presenceStatus",
            last.body AS "lastMessage", ${UTC('last.sent_at')} AS "lastSentAt",
            (last.sender_user_id = $1) AS "lastWasMine",
            incoming.id::int AS "lastIncomingId", incoming.body AS "lastIncomingMessage",
            (SELECT count(*)::int FROM direct_messages m
             WHERE m.sender_user_id = p.other_id AND m.recipient_user_id = $1
               AND m.id > coalesce(r.last_read_message_id, 0)) AS "unread"
     FROM partners p
     JOIN users u ON u.id = p.other_id
     LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN chat_presence cp ON cp.user_id = u.id
     LEFT JOIN chat_reads r ON r.reader_user_id = $1 AND r.other_user_id = p.other_id
     JOIN LATERAL (
       SELECT m.body, m.sent_at, m.sender_user_id
       FROM direct_messages m
       WHERE (m.sender_user_id = $1 AND m.recipient_user_id = p.other_id)
          OR (m.sender_user_id = p.other_id AND m.recipient_user_id = $1)
       ORDER BY m.id DESC
       LIMIT 1
     ) last ON true
     LEFT JOIN LATERAL (
       SELECT m.id, m.body FROM direct_messages m
       WHERE m.sender_user_id = p.other_id AND m.recipient_user_id = $1
       ORDER BY m.id DESC LIMIT 1
     ) incoming ON true
     WHERE u.is_active
     ORDER BY last.sent_at DESC
     LIMIT $2`,
    [callerId, limit]
  )
}

export async function presence(db: Database, userId: number): Promise<{status:PresenceStatus;preference:PresenceStatus}> {
  const row = await db.one<{ status: PresenceStatus;preference:PresenceStatus }>(
    `SELECT ${effectivePresenceSql()} AS status,coalesce(p.status,'online') AS preference
     FROM users u LEFT JOIN chat_presence p ON p.user_id=u.id WHERE u.id = $1`,
    [userId]
  )
  return row ?? {status:'offline',preference:'online'}
}

export async function setPresence(client: Client, userId: number, status: PresenceStatus): Promise<void> {
  await client.query(
    `INSERT INTO chat_presence (user_id, status)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE
       SET status = EXCLUDED.status, updated_at = now()`,
    [userId, status]
  )
}

/**
 * Marks everything this person has sent us as read.
 *
 * The mark never goes backwards — `GREATEST` in the conflict clause — because
 * two windows of TCF Connect open on the same conversation would otherwise
 * race, and the one that read less would win. There is no way to mark a
 * conversation unread again, and that is deliberate: the count on the home
 * screen is "things I have not looked at", and a button that lies to it is
 * worth less than the count is.
 */
export async function markRead(client: Client, readerId: number, otherId: number, throughId?: number): Promise<number> {
  const newest = await client.query<{ id: number }>(
    `SELECT max(id)::int AS "id" FROM direct_messages
     WHERE sender_user_id = $1 AND recipient_user_id = $2 AND ($3::bigint IS NULL OR id <= $3)`,
    [otherId, readerId, throughId ?? null]
  )
  const id = newest.rows[0]?.id
  if (!id) return 0
  await client.query(
    `INSERT INTO chat_reads (reader_user_id, other_user_id, last_read_message_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (reader_user_id, other_user_id) DO UPDATE
       SET last_read_message_id = GREATEST(chat_reads.last_read_message_id, EXCLUDED.last_read_message_id),
           updated_at = now()`,
    [readerId, otherId, id]
  )
  return id
}

/** How many people have sent something unread — the number on the icon. */
export function unreadSenders(db: Database, callerId: number): Promise<{ people: number; messages: number } | undefined> {
  return db.one<{ people: number; messages: number }>(
    `SELECT count(DISTINCT m.sender_user_id)::int AS "people", count(*)::int AS "messages"
     FROM direct_messages m
     LEFT JOIN chat_reads r ON r.reader_user_id = $1 AND r.other_user_id = m.sender_user_id
     WHERE m.recipient_user_id = $1
       AND m.id > coalesce(r.last_read_message_id, 0)`,
    [callerId]
  )
}

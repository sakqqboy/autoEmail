import type { Client } from '../../db/pool.ts'

/** Identifiers passed here are constant SQL aliases, never request input. */
export const effectivePresenceSql=(user='u',preference='p'):string=>
 `CASE WHEN ${user}.is_active AND EXISTS(SELECT 1 FROM chat_presence_sessions live WHERE live.user_id=${user}.id AND live.closed_at IS NULL AND live.last_seen_at>now()-interval '45 seconds') THEN coalesce(${preference}.status,'online') ELSE 'offline' END`

export async function touchPresenceSession(client:Client,userId:number,sessionId:string):Promise<void>{
 await client.query(`INSERT INTO chat_presence_sessions(user_id,session_id) VALUES($1,$2)
  ON CONFLICT(user_id,session_id) DO UPDATE SET last_seen_at=now() WHERE chat_presence_sessions.closed_at IS NULL`,[userId,sessionId])
 await client.query(`DELETE FROM chat_presence_sessions WHERE user_id=$1 AND last_seen_at<now()-interval '1 day'`,[userId])
}

export async function closePresenceSession(client:Client,userId:number,sessionId:string):Promise<void>{
 // Keep a tombstone in case an earlier heartbeat arrives after sign-out.
 await client.query(`INSERT INTO chat_presence_sessions(user_id,session_id,closed_at) VALUES($1,$2,now())
  ON CONFLICT(user_id,session_id) DO UPDATE SET closed_at=now()`,[userId,sessionId])
}

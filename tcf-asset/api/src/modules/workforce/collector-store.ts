import type { Database } from '../../db/pool.ts'

export function inboundCollectors(db:Database) {
 return db.query<{id:string;at:Date;fresh:boolean}>(`SELECT terminal_id AS id,observed_at AS at,
  ready AND pending=0 AND observed_at>=now()-interval '90 seconds'
  AND received_at>=now()-interval '90 seconds' AND caught_up_at>=now()-interval '15 minutes' AS fresh
  FROM attendance_collectors`)
}

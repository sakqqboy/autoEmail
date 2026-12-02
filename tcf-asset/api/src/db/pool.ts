/**
 * The connection pool, and the two ways anything is allowed to reach the
 * database.
 *
 * `query` for a single read. `transaction` for anything that writes, because
 * every write must tell the audit triggers who is doing it: they read
 * `tcf.user_id` through `current_setting`, and a value set with `set_config(…,
 * true)` lives exactly as long as the transaction. Writing outside one leaves
 * the audit row with no author, which migration 007 refuses with TA001.
 *
 * The pool connects as `tcf_asset_app`, never as the owner. Migration 009 took
 * UPDATE and DELETE away from that role on the ledger and the audit log, so a
 * bug here cannot rewrite history — which is only true while nothing quietly
 * swaps in the owner's connection string.
 */
import pg from 'pg'
import type { Config } from '../config.ts'
import { toApiError } from '../common/errors.ts'

export type Client = pg.PoolClient

/**
 * What the audit triggers record beside the change: who, from where, with
 * which build, under which traceId. `audit_context()` in migration 007 reads
 * each one, and treats an empty string as "not known" rather than failing — so
 * a background job with no request behind it still writes a usable row.
 */
export interface AuditContext {
  userId: number | null
  traceId?: string | undefined
  ip?: string | undefined
  clientVersion?: string | undefined
}

export interface Database {
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params?: unknown[]): Promise<T[]>
  one<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params?: unknown[]): Promise<T | undefined>
  /** Runs `work` in one transaction, with `tcf.*` set for the audit triggers. */
  transaction<T>(context: AuditContext, work: (client: Client) => Promise<T>): Promise<T>
  /** True when a plain `SELECT 1` comes back. Drives `/health`. */
  isReachable(): Promise<boolean>
  close(): Promise<void>
}

export function createDatabase(config: Pick<Config, 'databaseUrl'>): Database {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'tcf-asset-api'
  })
  // A pool error with no listener takes the process down. Swallow it here; the
  // query that needed the connection reports the failure to its own caller.
  pool.on('error', () => {})

  const database: Database = {
    async query(sql, params = []) {
      try {
        const result = await pool.query(sql, params)
        return result.rows as never
      } catch (error) {
        throw toApiError(error)
      }
    },
    async one(sql, params = []) {
      const rows = await database.query(sql, params)
      return rows[0] as never
    },
    async transaction(context, work) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        // Local to this transaction, so a pooled connection never carries the
        // previous request's author into the next one.
        await client.query(
          `SELECT set_config('tcf.user_id', $1, true),
                  set_config('tcf.trace_id', $2, true),
                  set_config('tcf.ip', $3, true),
                  set_config('tcf.client_version', $4, true)`,
          [
            context.userId === null ? '' : String(context.userId),
            context.traceId ?? '',
            context.ip ?? '',
            context.clientVersion ?? ''
          ]
        )
        const result = await work(client)
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw toApiError(error)
      } finally {
        client.release()
      }
    },
    async isReachable() {
      try {
        await pool.query('SELECT 1')
        return true
      } catch {
        return false
      }
    },
    async close() {
      await pool.end()
    }
  }
  return database
}

/** One row, or a thrown 500 — for reads the caller has already proved exist. */
export async function required<T extends pg.QueryResultRow>(
  rows: T[],
  what: string
): Promise<T> {
  const row = rows[0]
  if (!row) throw toApiError(new Error(`expected ${what} to be there`))
  return row
}

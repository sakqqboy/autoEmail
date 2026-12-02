import type { Database } from '../../db/pool.ts'

/**
 * The last migration applied, which `/version` reports so a client (or a
 * person reading a bug report) can tell which schema answered.
 *
 * Zero when the table is not there at all — a database that has never been
 * migrated. The server refuses to start in that state, so this only shows up
 * in a test that deliberately points at an empty database.
 */
export async function schemaVersion(db: Database): Promise<number> {
  try {
    const row = await db.one<{ version: number | null }>(
      'SELECT max(version)::int AS version FROM schema_migrations'
    )
    return row?.version ?? 0
  } catch {
    return 0
  }
}

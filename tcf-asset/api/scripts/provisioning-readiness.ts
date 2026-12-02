/** Read-only local deployment check. Does not print users or any credentials. */
import { createDatabase } from '../src/db/pool.ts'
import { loadConfig } from '../src/config.ts'
const db = createDatabase(loadConfig())
try {
  const schema = await db.one('SELECT max(version)::int AS version FROM schema_migrations')
  const processing = await db.one("SELECT count(*)::int AS active FROM provisioning_requests WHERE status = 'PROCESSING'")
  const transactions = await db.one("SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND xact_start IS NOT NULL")
  console.log(JSON.stringify({ schema, processing, transactions }))
} finally { await db.close() }

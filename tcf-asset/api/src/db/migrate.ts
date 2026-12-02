/**
 * Applies `migrations/NNN_name.sql` in order, each once, each in its own
 * transaction. The API calls this at startup (spec §7.3); `npm run db:migrate`
 * runs it by hand.
 *
 * ── Rules it enforces ─────────────────────────────────────────────────────
 *
 *  - A migration that has been applied is never edited. Its checksum is stored,
 *    and a file whose content no longer matches refuses to start the server
 *    rather than leaving the schema and the source disagreeing silently. Change
 *    the schema with a new migration.
 *  - Line endings are normalised before hashing. Git on Windows may check a file
 *    out with CRLF on one machine and LF on another; that is not an edit.
 *  - Two processes starting at once do not both migrate: the whole run holds a
 *    PostgreSQL advisory lock.
 *
 * It must run as the owner role (`DATABASE_URL_MIGRATE`), never as the role the
 * API serves requests with — see migration 008.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations')

/** Any constant will do; it only has to be the same for every instance of this API. */
const ADVISORY_LOCK_KEY = 7_450_231_001

const FILE_NAME = /^(\d{3})_([a-z0-9_]+)\.sql$/

export interface MigrationFile {
  version: number
  name: string
  sql: string
  checksum: string
}

export function readMigrations(dir = MIGRATIONS_DIR): MigrationFile[] {
  const files = readdirSync(dir).filter((file) => file.endsWith('.sql')).sort()
  const migrations = files.map((file) => {
    const match = FILE_NAME.exec(file)
    if (!match) throw new Error(`Migration file name must look like 001_name.sql: ${file}`)
    const sql = readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n')
    return {
      version: Number(match[1]),
      name: match[2]!,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex')
    }
  })
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(`Migrations must be numbered 001, 002, … without gaps; found ${migration.version} at position ${index + 1}.`)
    }
  })
  return migrations
}

export async function migrate(
  connectionString: string,
  options: { dir?: string; log?: (line: string) => void } = {}
): Promise<string[]> {
  const log = options.log ?? (() => {})
  const migrations = readMigrations(options.dir)
  const client = new pg.Client({ connectionString })
  await client.connect()
  const applied: string[] = []
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY])
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    integer PRIMARY KEY,
        name       text NOT NULL,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)
    const { rows } = await client.query<{ version: number; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations'
    )
    const done = new Map(rows.map((row) => [row.version, row.checksum]))

    for (const migration of migrations) {
      const label = `${String(migration.version).padStart(3, '0')}_${migration.name}`
      const recorded = done.get(migration.version)
      if (recorded !== undefined) {
        if (recorded !== migration.checksum) {
          throw new Error(
            `Migration ${label} has been edited after it was applied. ` +
              'Revert the file and put the change in a new migration.'
          )
        }
        continue
      }
      await client.query('BEGIN')
      try {
        await client.query(migration.sql)
        await client.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.name, migration.checksum]
        )
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`Migration ${label} failed: ${message}`, { cause: error })
      }
      applied.push(label)
      log(`applied ${label}`)
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => {})
    await client.end()
  }
  return applied
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env['DATABASE_URL_MIGRATE']
  if (!url) {
    console.error('DATABASE_URL_MIGRATE is not set. Run `npm run db:init` first, or set it for this environment.')
    process.exit(1)
  }
  try {
    const applied = await migrate(url, { log: (line) => console.log(line) })
    console.log(applied.length ? `${applied.length} migration(s) applied.` : 'Database is up to date.')
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}

/**
 * The development database, kept inside this project.
 *
 *   npm run db:init      create the cluster, its two roles and both databases
 *   npm run db:start     start it (after a reboot)
 *   npm run db:stop      stop it
 *   npm run db:status    is it running?
 *   npm run db:reset     stop it, delete everything, and init again
 *
 * ── Why a cluster of its own ──────────────────────────────────────────────
 *
 * This PC already runs PostgreSQL 17 as a Windows service, but that service
 * belongs to its owner and its superuser password is theirs. Creating roles in
 * it would mean that password travelling through a script or a chat.
 *
 * A cluster under `.local/` needs nobody's password. This script generates every
 * password it uses, writes them to `.env.local` (git-ignored) and never prints
 * them. It runs the installed PostgreSQL 17 binaries — which Smart App Control
 * already allows; that was tested on 2026-09-19 before this was written — listens
 * on 127.0.0.1 only, and needs no administrator rights.
 *
 * ── Why pg_ctl runs with its output thrown away ───────────────────────────
 *
 * The postgres server inherits the handles of whatever started it. Started from a
 * shell with piped output it holds those pipes open, and the shell never returns:
 * the first attempt hung exactly like that. `stdio: 'ignore'` hands it nothing to
 * hold. Its own log goes to `.local/postgres.log`.
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const API_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL = join(API_ROOT, '.local')
const DATA = join(LOCAL, 'pgdata')
const LOG = join(LOCAL, 'postgres.log')
const ENV_FILE = join(API_ROOT, '.env.local')

const PORT = Number(process.env['LOCAL_PG_PORT'] ?? 5440)
const PG_BIN = process.env['PG_BIN'] ?? 'C:\\Program Files\\PostgreSQL\\17\\bin'

/** The role migrations run as. It owns every table and function. */
const OWNER_ROLE = 'tcf_asset_owner'
/** The role requests run as. See migration 008 for what it may and may not do. */
const APP_ROLE = 'tcf_asset_app'
const DATABASES = ['tcf_asset', 'tcf_asset_test'] as const

function binary(name: string): string {
  const path = join(PG_BIN, `${name}.exe`)
  if (!existsSync(path)) {
    throw new Error(`PostgreSQL binary not found: ${path}. Set PG_BIN to the folder holding ${name}.exe.`)
  }
  return path
}

function run(name: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary(name), args, { stdio: 'ignore', windowsHide: true })
    child.on('error', reject)
    child.on('exit', (code) => resolve(code ?? 1))
  })
}

function password(): string {
  return randomBytes(24).toString('base64url')
}

async function status(): Promise<'running' | 'stopped' | 'missing'> {
  if (!existsSync(DATA)) return 'missing'
  // pg_ctl status: 0 running, 3 not running, 4 no usable data directory.
  const code = await run('pg_ctl', ['status', '-D', DATA])
  return code === 0 ? 'running' : 'stopped'
}

async function start(): Promise<void> {
  const current = await status()
  if (current === 'missing') throw new Error('No local database yet. Run `npm run db:init` first.')
  if (current === 'running') return
  const code = await run('pg_ctl', ['start', '-D', DATA, '-l', LOG, '-w', '-t', '60'])
  if (code !== 0) throw new Error(`PostgreSQL did not start (pg_ctl exit ${code}). See ${LOG}.`)
}

async function stop(): Promise<void> {
  if ((await status()) !== 'running') return
  const code = await run('pg_ctl', ['stop', '-D', DATA, '-m', 'fast', '-w', '-t', '60'])
  if (code !== 0) throw new Error(`PostgreSQL did not stop (pg_ctl exit ${code}). See ${LOG}.`)
}

async function init(): Promise<void> {
  if (existsSync(DATA)) {
    throw new Error('The local database already exists. Use `npm run db:reset` to start over.')
  }
  mkdirSync(LOCAL, { recursive: true })

  const secrets = { superuser: password(), owner: password(), app: password() }
  const pwfile = join(tmpdir(), `tcf-asset-${randomBytes(8).toString('hex')}.pw`)
  writeFileSync(pwfile, secrets.superuser, { mode: 0o600 })
  try {
    const code = await run('initdb', [
      '-D', DATA,
      '-U', 'postgres',
      '--auth=scram-sha-256',
      `--pwfile=${pwfile}`,
      '-E', 'UTF8',
      // ICU's root collation sorts Thai and English item names sensibly;
      // the C locale would sort them by byte.
      '--locale-provider=icu',
      '--icu-locale=und',
      '--locale=C'
    ])
    if (code !== 0) throw new Error(`initdb failed (exit ${code}).`)
  } finally {
    rmSync(pwfile, { force: true })
  }

  appendFileSync(
    join(DATA, 'postgresql.conf'),
    [
      '',
      '# --- tcf-asset local development ---',
      `port = ${PORT}`,
      "listen_addresses = '127.0.0.1'",
      "timezone = 'UTC'",
      ''
    ].join('\n')
  )

  await start()

  const client = new pg.Client({
    host: '127.0.0.1',
    port: PORT,
    user: 'postgres',
    password: secrets.superuser,
    database: 'postgres'
  })
  await client.connect()
  try {
    await client.query(`CREATE ROLE ${OWNER_ROLE} LOGIN PASSWORD ${client.escapeLiteral(secrets.owner)}`)
    await client.query(`CREATE ROLE ${APP_ROLE} LOGIN PASSWORD ${client.escapeLiteral(secrets.app)}`)
    for (const database of DATABASES) {
      await client.query(`CREATE DATABASE ${database} OWNER ${OWNER_ROLE}`)
    }
  } finally {
    await client.end()
  }

  const url = (role: string, secret: string, database: string): string =>
    `postgres://${role}:${secret}@127.0.0.1:${PORT}/${database}`

  writeFileSync(
    ENV_FILE,
    [
      '# Generated by `npm run db:init` for the local development database.',
      '# Never commit this file, and never paste its contents anywhere.',
      `LOCAL_PG_SUPERUSER_PASSWORD=${secrets.superuser}`,
      `DATABASE_URL=${url(APP_ROLE, secrets.app, 'tcf_asset')}`,
      `DATABASE_URL_MIGRATE=${url(OWNER_ROLE, secrets.owner, 'tcf_asset')}`,
      `TEST_DATABASE_URL=${url(APP_ROLE, secrets.app, 'tcf_asset_test')}`,
      `TEST_DATABASE_URL_MIGRATE=${url(OWNER_ROLE, secrets.owner, 'tcf_asset_test')}`,
      ''
    ].join('\n'),
    { mode: 0o600 }
  )
}

async function reset(): Promise<void> {
  if ((await status()) === 'running') await stop()
  rmSync(DATA, { recursive: true, force: true })
  rmSync(LOG, { force: true })
  rmSync(ENV_FILE, { force: true })
  await init()
}

const commands: Record<string, () => Promise<void>> = {
  init,
  start,
  stop,
  reset,
  status: async () => console.log(`local database: ${await status()} (127.0.0.1:${PORT})`)
}

const command = process.argv[2] ?? ''
const action = commands[command]
if (!action) {
  console.error(`usage: node scripts/local-db.ts <${Object.keys(commands).join('|')}>`)
  process.exit(2)
}
try {
  await action()
  if (command !== 'status') console.log(`local database: ${command} done (127.0.0.1:${PORT})`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}

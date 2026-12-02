/**
 * Starts the server: read the environment, bring the schema up to date, open
 * the port, and shut down cleanly when asked.
 *
 *   node --env-file-if-exists=.env.local src/main.ts
 *
 * Migrating at startup is spec §7.3. It needs the owner role, so it happens
 * only when `DATABASE_URL_MIGRATE` is set; a deployment that runs migrations
 * separately simply leaves it out, and the server then refuses to start
 * against a schema older than the code it was built with — better than serving
 * requests against half a schema.
 */
import { createApp } from './app.ts'
import { createLogger } from './common/log.ts'
import { describeConfig, loadConfig } from './config.ts'
import { createDatabase } from './db/pool.ts'
import { migrate, readMigrations } from './db/migrate.ts'
import { schemaVersion } from './modules/system/system.repository.ts'
import type { NetworkMonitorService } from './modules/network-monitor/network-monitor.service.ts'
import { createLocalPresence } from './modules/workforce/local-presence.ts'

const config = loadConfig()
const logger = createLogger(config)
const db = createDatabase(config)
const localPresence = createLocalPresence(config, process.env.LOCAL_ATTENDANCE_DATABASE,db)

try {
  if (config.migrateUrl) {
    const applied = await migrate(config.migrateUrl, { log: (line) => logger.info('migration', { line }) })
    if (applied.length) logger.info('migrated', { count: applied.length })
  }

  const expected = readMigrations().length
  const actual = await schemaVersion(db)
  if (actual < expected) {
    throw new Error(
      `The database is at migration ${actual} and this build needs ${expected}. ` +
        'Run `npm run db:migrate`, or set DATABASE_URL_MIGRATE so the server can do it at startup.'
    )
  }

  const application=createApp({config,db,logger,localPresence:localPresence?.read,localPresenceSubscribe:localPresence?.subscribe,localAttendance:localPresence?.attendance,localAttendanceWriter:localPresence?.save})
  const networkMonitor=application.locals.networkMonitor as NetworkMonitorService
  let stopping = false
  let attendanceTimer: ReturnType<typeof setTimeout> | undefined
  const collectAttendance = async (): Promise<void> => {
    try { await application.locals.collectAttendance() }
    catch { logger.warn('attendance-collector-unavailable') }
    finally {
      if (!stopping) attendanceTimer = setTimeout(collectAttendance, 60_000)
    }
  }
  const server = application.listen(config.port, config.host, () => {
    logger.info('listening', describeConfig(config))
    networkMonitor.start()
    if (config.workforce.enabled) void collectAttendance()
  })

  const stop = (signal: string): void => {
    logger.info('stopping', { signal })
    stopping = true
    clearTimeout(attendanceTimer)
    networkMonitor.stop()
    server.close(() => {
      void Promise.all([db.close(),localPresence?.close()]).finally(() => process.exit(0))
    })
    // A request that will not finish must not keep the port held forever.
    setTimeout(() => process.exit(0), 5_000).unref()
  }
  process.on('SIGINT', () => stop('SIGINT'))
  process.on('SIGTERM', () => stop('SIGTERM'))
} catch (error) {
  logger.error('startup-failed', { detail: error instanceof Error ? error.message : String(error) })
  await db.close().catch(() => {})
  await localPresence?.close().catch(() => {})
  process.exit(1)
}

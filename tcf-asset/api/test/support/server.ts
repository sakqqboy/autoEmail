/**
 * Boots the real application on a port the operating system picks, with a
 * stand-in for TCG Workspace.
 *
 * Nothing here reaches the network. The stub answers exactly what the verifier
 * would have returned for a token TCG accepted, so every test below the HTTP
 * layer — the sign-in, the directory refresh, the bootstrap grant — runs the
 * production path.
 */
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { createApp, API_PREFIX } from '../../src/app.ts'
import type { MailboxProvider } from '../../src/modules/provisioning/thaidata.provider.ts'
import type { ThaiDataLogin } from '../../src/modules/provisioning/thaidata-login.ts'
import type { DirectoryPerson, TcgDirectory, VerifiedToken } from '../../src/auth/tcg-directory.ts'
import { loadConfig, type Config } from '../../src/config.ts'
import { createDatabase, type Database } from '../../src/db/pool.ts'
import { APP_URL } from './db.ts'
import type { TcgSyncReader } from '../../src/modules/workspace/tcg-sync.ts'
import { NetworkMonitorService, type NetworkMonitorDependencies } from '../../src/modules/network-monitor/network-monitor.service.ts'
import { createSecretVault } from '../../src/common/secret-vault.ts'
import { silentLogger } from '../../src/common/log.ts'
import type { ManagementTransport } from '../../src/modules/network-monitor/network-management-proxy.ts'

export interface StubDirectory extends TcgDirectory {
  /** What the next verification returns. */
  set(people: DirectoryPerson[], holder?: string): void
  /** Tokens rejected as TCG would reject them. */
  reject(token: string, as: 'unauthorized' | 'unavailable'): void
  calls: number
}

export function person(overrides: Partial<DirectoryPerson> & { tcgUserId: string }): DirectoryPerson {
  return {
    employeeCode: null,
    displayName: `Person ${overrides.tcgUserId}`,
    department: null,
    role: 'Staff',
    isActive: true,
    ...overrides
  }
}

export function createStubDirectory(): StubDirectory {
  let directory: DirectoryPerson[] = []
  let holderId = ''
  const rejected = new Map<string, 'unauthorized' | 'unavailable'>()
  const seen = new Set<string>()

  const stub: StubDirectory = {
    calls: 0,
    set(people, holder) {
      directory = people
      holderId = holder ?? people[0]?.tcgUserId ?? ''
      seen.clear()
    },
    reject(token, as) {
      rejected.set(token, as)
    },
    forget() {
      seen.clear()
    },
    async verify(token) {
      stub.calls += 1
      const refusal = rejected.get(token)
      if (refusal === 'unauthorized') {
        const { ApiError } = await import('../../src/common/errors.ts')
        throw ApiError.unauthorized('Your TCF Workspace sign-in has expired. Sign in again.')
      }
      if (refusal === 'unavailable') {
        const { ApiError } = await import('../../src/common/errors.ts')
        throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCF Workspace cannot be reached.')
      }
      // A token is `t-<suffix>` for the person `u-<suffix>`, so one server can
      // be used by several people in a test without a login step each time.
      // Anything else is the holder the fixture named.
      const named = directory.find((entry) => `t-${entry.tcgUserId.replace(/^u-/, '')}` === token)
      const holder = named ?? directory.find((entry) => entry.tcgUserId === holderId) ?? directory[0]
      if (!holder) throw new Error('the stub directory was not given anybody')
      const cached = seen.has(token)
      seen.add(token)
      const verified: VerifiedToken = { person: holder, directory, cached }
      return verified
    }
  }
  return stub
}

export interface TestServer {
  url: string
  config: Config
  db: Database
  directory: StubDirectory
  networkMonitor: NetworkMonitorService
  /** `call('/auth/me', { token })` — relative to `/api/v1`. */
  call(path: string, options?: {
    token?: string
    method?: string
    body?: unknown
    clientVersion?: string | null
    /** The header the stock-moving actions require. */
    idempotencyKey?: string
  }): Promise<{
    status: number
    body: {
      success?: boolean
      data?: unknown
      meta?: { page: number; pageSize: number; total: number }
      error?: { code?: string; message?: string; traceId?: string; details?: { field?: string; message: string }[] }
    }
    headers: Headers
  }>
  close(): Promise<void>
}

/**
 * `mailboxes` replaces the mail provider. It has no default on purpose: a test
 * that forgets it gets the simulator, never the vendor's live service.
 */
export async function startServer(
  overrides: Record<string, string> = {},
  parts: { localAttendanceWriter?:import('../../src/modules/workforce/local-presence.ts').LocalAttendanceWriter;localAttendance?:import('../../src/modules/workforce/local-presence.ts').LocalAttendanceReader;localPresence?:import('../../src/modules/workforce/local-presence.ts').LocalPresenceReader;localPresenceSubscribe?:import('../../src/modules/workforce/local-presence-events.ts').PresenceSubscription;mailboxes?: MailboxProvider; thaiDataLogin?: ThaiDataLogin; tcgSyncReader?: TcgSyncReader;networkMonitorDependencies?:NetworkMonitorDependencies;networkManagementTransport?:ManagementTransport;terminalScannerReader?:typeof import('../../src/modules/workforce/scanner-reader.ts').readScanner } = {}
): Promise<TestServer> {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: APP_URL(),
    BOOTSTRAP_ADMIN_EIDS: 'TH5002',
    MIN_CLIENT_VERSION: '0.6.56',
    PROVISIONING_SIMULATE: 'true',
    ...overrides
  } as NodeJS.ProcessEnv)
  const db = createDatabase(config)
  const directory = createStubDirectory()
  const networkMonitor=new NetworkMonitorService(db,config.networkMonitor,createSecretVault(config.configurationSecretKeyFile),silentLogger,parts.networkMonitorDependencies)
  const server: Server = createApp({
    config,
    db,
    directory,
    networkMonitor,
    networkManagementTransport:parts.networkManagementTransport,
    terminalScannerReader:parts.terminalScannerReader,
    localPresence:parts.localPresence,
    localAttendance:parts.localAttendance,
    localAttendanceWriter:parts.localAttendanceWriter,
    localPresenceSubscribe:parts.localPresenceSubscribe,
    tcgSyncReader: parts.tcgSyncReader ?? (async () => { throw new Error('TCG sync reader not configured in this test') }),
    mailboxes: parts.mailboxes,
    thaiDataLogin: parts.thaiDataLogin
  }).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const { port } = server.address() as AddressInfo
  const base = `http://127.0.0.1:${port}`

  return {
    url: base,
    config,
    db,
    directory,
    networkMonitor,
    async call(path, options = {}) {
      const headers: Record<string, string> = { Accept: 'application/json' }
      if (options.token) headers['Authorization'] = `Bearer ${options.token}`
      if (options.clientVersion !== null) headers['X-Client-Version'] = options.clientVersion ?? '0.6.56'
      if (options.body !== undefined) headers['Content-Type'] = 'application/json'
      if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey
      const response = await fetch(`${base}${path.startsWith('/api') ? '' : API_PREFIX}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
      })
      return {
        status: response.status,
        body: (await response.json().catch(() => ({}))) as never,
        headers: response.headers
      }
    },
    async close() {
      networkMonitor.stop()
      await new Promise((resolve) => server.close(resolve))
      await db.close()
    }
  }
}

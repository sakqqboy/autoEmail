import { compareVersions } from './auth/middleware.ts'
import { windowsOfficeConnectionsSuspended } from './common/windows-office-lockdown.ts'
/**
 * Everything the server reads from its environment, read once and checked once.
 *
 * Nothing else in the API touches `process.env`. A missing or malformed setting
 * stops the server at startup with a message naming the variable, rather than
 * failing on the first request that happens to need it.
 *
 * `DATABASE_URL` and friends come from `.env.local`, which `npm run db:init`
 * writes. Their passwords are never logged, never returned by an endpoint and
 * never put in an error message โ€” `describeConfig()` below is what may be
 * printed.
 */
import { z } from 'zod'
import { resolve } from 'node:path'
import { isIP } from 'node:net'

const DEFAULT_PORT = 9060
const DEFAULT_TCG_URL = 'https://tcgworkspace.com'

/** Ten minutes, the ceiling ARCHITECTURE.md ยง5.2 puts on trusting a token. */
const DIRECTORY_CACHE_MS = 10 * 60 * 1000

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(DEFAULT_PORT),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is not set. Run `npm run db:init` first.'),
  DATABASE_URL_MIGRATE: z.string().min(1).optional(),
  TCG_WORKSPACE_API_URL: z
    .string()
    .refine((value) => URL.canParse(value), 'must be a URL, e.g. https://tcgworkspace.com')
    .default(DEFAULT_TCG_URL),
  DIRECTORY_CACHE_MS: z.coerce.number().int().min(0).max(DIRECTORY_CACHE_MS).default(DIRECTORY_CACHE_MS),
  BOOTSTRAP_ADMIN_EIDS: z.string().default('TH5002'),
  MIN_CLIENT_VERSION: z.string().default('0.6.56'),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  CONFIG_SECRET_KEY_FILE: z.string().trim().min(1).default('.local/config-secrets.key'),
  DATA_DIR: z.string().trim().min(1).default('.local/data'),
  CLIENT_RELEASE_DIR: z.string().trim().min(1).default('.local/client-releases'),
  NETWORK_SERVER_READERS_FILE: z.string().trim().default(''),
  NETWORK_OFFICE_VPN_ON_DEMAND: z.enum(['true','false']).default('false'),
  NETWORK_MONITOR_ENABLED: z.enum(['true', 'false']).default('false'),
  NETWORK_MONITOR_INTERFACE: z.string().trim().regex(/^[\p{L}\p{N} _().-]{1,80}$/u).default('tcfvpn0'),
  NETWORK_OFFICE_NAS_HOST_KEY:z.string().trim().default('').refine(value=>!value||/^SHA256:[A-Za-z0-9+/]{43}$/.test(value),'must be a SHA256 SSH public host-key fingerprint'),
  NETWORK_INTERNET_COLLECTOR_IP: z.string().refine(ip=>isIP(ip)===4&&(ip.startsWith('10.')||ip.startsWith('192.168.')||
    (ip.startsWith('172.')&&Number(ip.split('.')[1])>=16&&Number(ip.split('.')[1])<=31)),'must be a private IPv4 address').default('192.168.1.253'),

  // Shared mail delivery.  The password belongs to the unattended API host,
  // never to an employee workstation.  Leaving SMTP_HOST empty keeps the
  // queue visible but refuses to start a run, which is safer than silently
  // falling back to fifty unrelated desktop configurations.
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_ENCRYPTION: z.enum(['starttls', 'tls', 'none']).default('starttls'),
  SMTP_USERNAME: z.string().trim().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(400),

  // The central API is the only process that reads the two office scanners.
  // Tests and hosts without scanner routing leave this off.
  WORKFORCE_ENABLED: z.enum(['true', 'false']).default('false'),
  WORKFORCE_SOURCE: z.enum(['scanners', 'tcg']).default('scanners'),
  TCF_FINGERPRINT_IP: z.string().trim().default('192.168.1.163'),
  TCF_FINGERPRINT_PUBLIC_IP: z.string().trim().default('119.110.210.3'),
  TCF_FINGERPRINT_PORT: z.coerce.number().int().min(1).max(65535).default(4370),
  TCF_FINGERPRINT_COMM_KEY: z.coerce.number().int().min(0).default(0),
  TCF_FINGERPRINT_UDP_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  IAPF_FINGERPRINT_ENABLED: z.enum(['true','false']).default('false').transform(value=>value==='true'),
  IAPF_FINGERPRINT_IP: z.string().trim().default('192.168.10.10'),
  IAPF_FINGERPRINT_PUBLIC_IP: z.string().trim().default('83.118.61.200'),
  IAPF_FINGERPRINT_PORT: z.coerce.number().int().min(1).max(65535).default(5005),
  IAPF_FINGERPRINT_COMM_KEY: z.coerce.number().int().min(0).default(0),
  IAPF_FINGERPRINT_MACHINE_NUMBER: z.coerce.number().int().min(1).max(255).default(1),
  IAPF_FINGERPRINT_COMM_KEY_FILE: z.string().trim().default(''),
  IAPF_FINGERPRINT_UDP_PORT: z.coerce.number().int().min(1).max(65535).default(4001),

  // โ”€โ”€ the mail provider, for "Email for New Employee" โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€โ”€
  //
  // `THAIDATA_API_TOKEN` is the one setting that changes how the module
  // behaves rather than where it points: set it and the server holds an
  // official credential; HR still confirms each run. Leave it unset โ€”
  // the default, and what is true today โ€” and an HR operator pastes their own
  // token for each run. See `modules/provisioning/token.ts`.
  THAIDATA_API_URL: z
    .string()
    .refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:', 'must be an HTTPS URL')
    .default('https://api-sharemail.thaidata.cloud/api/v1'),
  THAIDATA_AUTH_URL: z
    .string()
    .refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:', 'must be an HTTPS URL')
    .default('https://auth-api.thaidata.cloud'),
  THAIDATA_SERVICE_ID: z.string().trim().min(1).default('1015571'),
  THAIDATA_EMAIL_DOMAIN: z.string().trim().toLowerCase().default('tokyoconsultingfirmthailand.com'),
  THAIDATA_WEBMAIL_URL: z.string().trim().default('https://mail-359.thaidata.cloud/'),
  THAIDATA_API_TOKEN: z.string().trim().optional(),
  /** `0` is the mail server's own default, which is the customer's policy. */
  THAIDATA_QUOTA_BYTES: z.coerce.number().int().min(0).default(0),
  THAIDATA_PAUSE_MS: z.coerce.number().int().min(0).max(10_000).default(400),
  // DirectAdmin hosts the second company domain. Its restricted Login Key is
  // managed by IT through Configuration Reminders and encrypted in the DB.
  // Never configure an ordinary DirectAdmin password here or in source code.
  DIRECTADMIN_API_URL: z
    .string()
    .refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:', 'must be an HTTPS URL')
    .default('https://sv-mail4.hostsevenplus.com:2222'),
  DIRECTADMIN_SERVICE_ID: z.string().trim().min(1).default('directadmin:iapf-auditfirm.com'),
  DIRECTADMIN_EMAIL_DOMAIN: z.string().trim().toLowerCase().default('iapf-auditfirm.com'),
  DIRECTADMIN_WEBMAIL_URL: z.string().trim().default('https://sv-mail4.hostsevenplus.com/roundcube/'),
  DIRECTADMIN_QUOTA_MIB: z.coerce.number().int().min(0).default(0),
  DIRECTADMIN_SEND_LIMIT: z.coerce.number().int().min(0).default(2000),
  DIRECTADMIN_PAUSE_MS: z.coerce.number().int().min(0).max(10_000).default(400),
  /** Walks the whole flow without opening a mailbox anywhere. Development only. */
  PROVISIONING_SIMULATE: z.enum(['true', 'false']).default('false')
})

export interface Config {
  env: string
  port: number
  host: string
  databaseUrl: string
  /** Set to migrate at startup; without it the server only checks the schema is current. */
  migrateUrl: string | undefined
  tcgBaseUrl: string
  directoryCacheMs: number
  /** Employee codes that are granted SYS_ADMIN the first time they sign in. */
  bootstrapAdminEids: string[]
  minClientVersion: string
  apiVersion: string
  clientReleaseDir: string
  networkMonitor: { enabled:boolean;interfaceName:string;collectorIp:string;environment?:'production'|'development';officeVpnOnDemand?:boolean;officeNasHostKey?:string;serverReadersFile?:string }
  rateLimitPerMinute: number
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  /** Server-local AES key file. The provider secret itself remains encrypted in PostgreSQL. */
  configurationSecretKeyFile: string
  dataDir: string
  smtp: CentralSmtpConfig
  workforce: WorkforceConfig
  mailProvider: MailProviderConfig
  directAdminProvider: DirectAdminProviderConfig
}

export interface CentralSmtpConfig {
  enabled: boolean
  host: string
  port: number
  encryption: 'starttls' | 'tls' | 'none'
  username: string
  password: string
  delayMs: number
}

export interface WorkforceScannerConfig {
  hip?: { machineNumber:number; credentialFile:string }
  enabled?: boolean
  id: 'tcf' | 'iapf'
  name: string
  entityId: string | null
  privateIp: string
  publicIp: string
  port: number
  commKey: number
  udpPort: number
}

export interface WorkforceConfig {
  readScanner?:typeof import('./modules/workforce/scanner-reader.ts').readScanner
  connectionReady?:(scanner:WorkforceScannerConfig)=>Promise<void>
  enabled: boolean
  source: 'scanners' | 'tcg'
  tcgBaseUrl: string
  scanners: WorkforceScannerConfig[]
}

/**
 * Where mailboxes are created, and on whose authority.
 *
 * `apiToken` is a secret and is treated as one: it is not in `describeConfig`,
 * it is never logged, and nothing returns it to a client. The rest is public โ€”
 * the domain and the webmail address are printed on every business card in the
 * building.
 */
export interface MailProviderConfig {
  baseUrl: string
  /** Account sign-in endpoint used only by the explicit IT renewal action. */
  authUrl: string
  serviceId: string
  domain: string
  webmailUrl: string
  /** Set only where the vendor has issued a credential for unattended use. */
  apiToken: string | undefined
  quotaBytes: number
  pauseMs: number
  /** True in development: the flow runs, no mailbox is opened. */
  simulate: boolean
}

export interface DirectAdminProviderConfig {
  baseUrl: string
  serviceId: string
  domain: string
  webmailUrl: string
  quotaMiB: number
  sendLimit: number
  pauseMs: number
  simulate: boolean
}

/** The version in package.json, so `/version` and the log agree with the build. */
export const API_VERSION = '0.2.48'

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    throw new Error(`The server's environment is not usable:\n${lines.join('\n')}`)
  }
  const value = parsed.data
  return {
    env: value.NODE_ENV,
    port: value.PORT,
    host: value.HOST,
    databaseUrl: value.DATABASE_URL,
    migrateUrl: value.DATABASE_URL_MIGRATE,
    networkMonitor: { enabled:!windowsOfficeConnectionsSuspended()&&(value.NODE_ENV==='development'||value.NETWORK_MONITOR_ENABLED==='true'),interfaceName:value.NETWORK_MONITOR_INTERFACE,collectorIp:value.NETWORK_INTERNET_COLLECTOR_IP,environment:value.NODE_ENV==='development'?'development':'production',officeVpnOnDemand:!windowsOfficeConnectionsSuspended()&&value.NETWORK_OFFICE_VPN_ON_DEMAND==='true',officeNasHostKey:value.NETWORK_OFFICE_NAS_HOST_KEY,serverReadersFile:!windowsOfficeConnectionsSuspended()&&value.NETWORK_SERVER_READERS_FILE?resolve(value.NETWORK_SERVER_READERS_FILE):undefined },
    tcgBaseUrl: new URL(value.TCG_WORKSPACE_API_URL).origin,
    directoryCacheMs: value.DIRECTORY_CACHE_MS,
    bootstrapAdminEids: value.BOOTSTRAP_ADMIN_EIDS.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean),
    minClientVersion: compareVersions(value.MIN_CLIENT_VERSION, '0.6.56') < 0 ? '0.6.56' : value.MIN_CLIENT_VERSION,
    apiVersion: API_VERSION,
    clientReleaseDir: resolve(value.CLIENT_RELEASE_DIR),
    rateLimitPerMinute: value.RATE_LIMIT_PER_MINUTE,
    logLevel: value.LOG_LEVEL,
    configurationSecretKeyFile: resolve(value.CONFIG_SECRET_KEY_FILE),
    dataDir: resolve(value.DATA_DIR),
    smtp: {
      enabled: Boolean(value.SMTP_HOST),
      host: value.SMTP_HOST ?? '',
      port: value.SMTP_PORT,
      encryption: value.SMTP_ENCRYPTION,
      username: value.SMTP_USERNAME ?? '',
      password: value.SMTP_PASSWORD ?? '',
      delayMs: value.SMTP_DELAY_MS
    },
    workforce: {
      enabled: value.WORKFORCE_ENABLED === 'true',
      // Accept legacy environment files; attendance always comes from scanners.
      source: 'scanners',
      tcgBaseUrl: new URL(value.TCG_WORKSPACE_API_URL).origin,
      scanners: [
        {
          id: 'tcf',
          name: 'HQ Thai CC Building',
          entityId: null,
          privateIp: value.TCF_FINGERPRINT_IP,
          publicIp: value.TCF_FINGERPRINT_PUBLIC_IP,
          port: value.TCF_FINGERPRINT_PORT,
          commKey: value.TCF_FINGERPRINT_COMM_KEY,
          udpPort: value.TCF_FINGERPRINT_UDP_PORT
        },
        {
          id: 'iapf',
            enabled: value.IAPF_FINGERPRINT_ENABLED,
          name: 'IAPF office',
          entityId: 'entity_iapf',
          privateIp: value.IAPF_FINGERPRINT_IP,
          // IAPF was verified through its private route; no public fallback.
          publicIp: '',
          port: value.IAPF_FINGERPRINT_PORT,
          commKey: value.IAPF_FINGERPRINT_COMM_KEY,
          hip: {machineNumber:value.IAPF_FINGERPRINT_MACHINE_NUMBER,credentialFile:value.IAPF_FINGERPRINT_COMM_KEY_FILE},
          udpPort: value.IAPF_FINGERPRINT_UDP_PORT
        }
      ]
    },
    mailProvider: {
      baseUrl: value.THAIDATA_API_URL.replace(/\/+$/, ''),
      authUrl: value.THAIDATA_AUTH_URL.replace(/\/+$/, ''),
      serviceId: value.THAIDATA_SERVICE_ID,
      domain: value.THAIDATA_EMAIL_DOMAIN,
      webmailUrl: value.THAIDATA_WEBMAIL_URL,
      apiToken: value.THAIDATA_API_TOKEN || undefined,
      quotaBytes: value.THAIDATA_QUOTA_BYTES,
      pauseMs: value.THAIDATA_PAUSE_MS,
      simulate: value.PROVISIONING_SIMULATE === 'true'
    },
    directAdminProvider: {
      baseUrl: value.DIRECTADMIN_API_URL.replace(/\/+$/, ''),
      serviceId: value.DIRECTADMIN_SERVICE_ID,
      domain: value.DIRECTADMIN_EMAIL_DOMAIN,
      webmailUrl: value.DIRECTADMIN_WEBMAIL_URL,
      quotaMiB: value.DIRECTADMIN_QUOTA_MIB,
      sendLimit: value.DIRECTADMIN_SEND_LIMIT,
      pauseMs: value.DIRECTADMIN_PAUSE_MS,
      simulate: value.PROVISIONING_SIMULATE === 'true'
    }
  }
}

/**
 * What the startup line may say. The connection strings are reduced to
 * `host:port/database` on purpose: a password has no business in a log file,
 * and a log file is the easiest place to leak one from.
 */
export function describeConfig(config: Config): Record<string, unknown> {
  return {
    env: config.env,
    listen: `${config.host}:${config.port}`,
    database: safeDatabaseLabel(config.databaseUrl),
    directory: config.tcgBaseUrl,
    apiVersion: config.apiVersion,
    minClientVersion: config.minClientVersion,
    delivery: config.smtp.enabled ? 'central-queue' : 'not-configured',
    workforce: config.workforce.enabled ? 'central-collector' : 'disabled',
    // The domain and the service, never the token โ€” see MailProviderConfig.
    mail: `@${config.mailProvider.domain} service ${config.mailProvider.serviceId}${
      config.mailProvider.simulate ? ' (simulated)' : ' (managed configuration)'
    }`,
    directAdminMail: `@${config.directAdminProvider.domain} service ${config.directAdminProvider.serviceId}${
      config.directAdminProvider.simulate ? ' (simulated)' : ' (managed configuration)'
    }`
  }
}

export function safeDatabaseLabel(connectionString: string): string {
  try {
    const url = new URL(connectionString)
    return `${url.hostname}:${url.port || '5432'}${url.pathname}`
  } catch {
    return '(unparseable connection string)'
  }
}

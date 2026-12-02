/**
 * The Express application, assembled but not listening.
 *
 * Kept separate from `main.ts` so a test can start it on a port of the
 * operating system's choosing, with a stub directory in place of TCG
 * Workspace, and never touch the network.
 *
 * The order of the middleware is the contract:
 *
 *   trace → log → rate limit → body → open routes → client version → token → the rest
 *
 * `/health` and `/version` sit before the gate on purpose (see system.routes),
 * and the 404 and error handlers sit after everything so that a wrong path and
 * a thrown rule come back in the same envelope as a successful call.
 */
import express, { type Express } from 'express'
import { ApiError } from './common/errors.ts'
import { createIdentityService, type IdentityService } from './auth/identity.service.ts'
import { authMiddleware, clientVersionMiddleware } from './auth/middleware.ts'
import { dataServiceRoutes } from './modules/network-monitor/data-service.routes.ts'
import { collectorRoutes } from './modules/workforce/collector.routes.ts'
import { createTcgDirectory, type TcgDirectory } from './auth/tcg-directory.ts'
import { errorMiddleware, notFoundMiddleware, requestLogMiddleware, sendData, traceMiddleware } from './common/http.ts'
import { createLogger, silentLogger, type Logger } from './common/log.ts'
import { rateLimitMiddleware } from './common/rate-limit.ts'
import { createSecretVault } from './common/secret-vault.ts'
import type { Config } from './config.ts'
import type { Database } from './db/pool.ts'
import { peopleRoutes } from './modules/admin/people.routes.ts'
import { appControlRoutes } from './modules/app-control/app-control.routes.ts'
import { pcSetupRoutes } from './modules/pc-setup.ts'
import { programAccessMiddleware } from './modules/app-control/program-access.ts'
import { networkViewerRoutes } from './modules/network-monitor/network-viewer.routes.ts'
import { collectorControlRoutes } from './modules/network-monitor/collector-control.routes.ts'
import { networkMonitorRoutes } from './modules/network-monitor/network-monitor.routes.ts'
import { createSupportRelay } from './modules/remote-support/relay.ts'
import { NetworkMonitorService } from './modules/network-monitor/network-monitor.service.ts'
import { networkCollectorRoutes } from './modules/network-monitor/network-monitor.collectors.ts'
import { boundedManagementRequest,type ManagementTransport } from './modules/network-monitor/network-management-proxy.ts'
import { itAssetRoutes } from './modules/it-assets/it-assets.routes.ts'
import { itIssueRoutes } from './modules/it-issues/it-issues.routes.ts'
import { announcementRoutes } from './modules/announcement/announcement.routes.ts'
import { chatRoutes } from './modules/chat/chat.routes.ts'
import { configurationReminderRoutes } from './modules/configuration-reminder/configuration-reminder.routes.ts'
import {
  createDirectAdminCredentialStore,
  createThaiDataCredentialStore
} from './modules/configuration-reminder/configuration-reminder.service.ts'
import { reportRoutes } from './modules/report/report.routes.ts'
import { countRoutes } from './modules/count/count.routes.ts'
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.ts'
import { provisioningRoutes } from './modules/provisioning/provisioning.routes.ts'
import { passwordResetRoutes } from './modules/provisioning/password-reset.routes.ts'
import { createDirectAdminProvider } from './modules/provisioning/directadmin.provider.ts'
import { createSimulatedProvider, createThaiDataProvider, type MailboxProvider } from './modules/provisioning/thaidata.provider.ts'
import { createThaiDataLogin, type ThaiDataLogin } from './modules/provisioning/thaidata-login.ts'
import { createTokenSource } from './modules/provisioning/token.ts'
import { requisitionRoutes } from './modules/requisition/requisition.routes.ts'
import { catalogueRoutes } from './modules/master/catalogue.routes.ts'
import { organizationRoutes } from './modules/master/organization.routes.ts'
import { stockRoutes } from './modules/stock/stock.routes.ts'
import { systemAuthenticatedRoutes, systemRoutes } from './modules/system/system.routes.ts'
import { workspaceRoutes } from './modules/workspace/workspace.routes.ts'
import { createTcgSyncReader, type TcgSyncReader } from './modules/workspace/tcg-sync.ts'
import { mailQueueRoutes } from './modules/mail-queue/mail-queue.routes.ts'
import { createCentralMailQueue, type CentralMailQueue } from './modules/mail-queue/mail-queue.service.ts'
import { createMailSettings } from './modules/mail-queue/mail-settings.ts'
import { workforceRoutes } from './modules/workforce/workforce.routes.ts'
import { presence } from './modules/workforce/workforce.service.ts'
import { createTerminalScans, terminalScanRoutes } from './modules/workforce/terminal-scans.ts'
import { readScanner } from './modules/workforce/scanner-reader.ts'
import { withDevScannerRelay, withDevIapfScannerRelay, iapfRouteSource } from './modules/workforce/dev-scanner-relay.ts'
import { createScannerIdentityResolver } from './modules/workspace/scanner-identities.ts'
import { organizationAdminRoutes } from './modules/workspace/organization-admin.ts'

export const API_PREFIX = '/api/v1'

export interface AppParts {
  localAttendanceWriter?:import('./modules/workforce/local-presence.ts').LocalAttendanceWriter
  localAttendance?: import('./modules/workforce/local-presence.ts').LocalAttendanceReader
  localPresence?: import('./modules/workforce/local-presence.ts').LocalPresenceReader
  localPresenceSubscribe?: import('./modules/workforce/local-presence-events.ts').PresenceSubscription
  tcgSyncReader?: TcgSyncReader
  config: Config
  db: Database
  /** Swapped for a stub in tests; the real one calls TCG Workspace. */
  directory?: TcgDirectory
  identity?: IdentityService
  logger?: Logger
  /**
   * Where mailboxes are opened. Swapped for a stub in tests, and for a
   * simulator in development, so no test and no developer can reach the
   * vendor's live mail service by accident.
   */
  mailboxes?: MailboxProvider
  /** THAI DATA account exchange; replaced in tests so they never sign in to the vendor. */
  thaiDataLogin?: ThaiDataLogin
  mailQueue?: CentralMailQueue
  networkMonitor?: NetworkMonitorService
  networkManagementTransport?: ManagementTransport
  terminalScannerReader?: typeof readScanner
}

export function createApp(parts: AppParts): Express {
  const { config, db } = parts
  const logger = parts.logger ?? (config.env === 'test' ? silentLogger : createLogger(config))
  const directory =
    parts.directory ?? createTcgDirectory({ baseUrl: config.tcgBaseUrl, cacheMs: config.directoryCacheMs })
  const identity = parts.identity ?? createIdentityService({ db, directory, config, logger })
  const secretVault = createSecretVault(config.configurationSecretKeyFile)
  const networkMonitor = parts.networkMonitor ?? new NetworkMonitorService(db,config.networkMonitor,secretVault,logger)
  const scannerReader=parts.terminalScannerReader??readScanner
  const developmentScanner:typeof readScanner=async(scanner,force)=>{
    if(scanner.id==='iapf')return parts.terminalScannerReader?scannerReader({...scanner,publicIp:''},force):readScanner({...scanner,publicIp:''},force,async(ip,port,read)=>withDevIapfScannerRelay(ip,port,await iapfRouteSource(),read))
    if (parts.terminalScannerReader) return networkMonitor.connections.run(scanner.privateIp, () => scannerReader({...scanner,publicIp:''},force))
    return readScanner({...scanner,publicIp:''},force,(ip,port,read)=>networkMonitor.connections.run(ip,localAddress=>withDevScannerRelay(ip,port,localAddress,read)))
  }
  const productionScanner:typeof readScanner=async()=>{throw ApiError.forbidden('Production receives scanner readings from the office Data Service. Central device connections are disabled.')}
  const workforce=config.env==='production'?{...config.workforce,readScanner:productionScanner}:networkMonitor.connections.development?{...config.workforce,readScanner:developmentScanner,connectionReady:async(scanner:import('./config.ts').WorkforceScannerConfig)=>{if(scanner.id!=='iapf')await networkMonitor.connections.assertReady(scanner.privateIp)}}:config.workforce
  const managementTransport=networkMonitor.connections.development?async(request:Parameters<ManagementTransport>[0])=>{
    return networkMonitor.connections.run(request.url.hostname,localAddress=>(parts.networkManagementTransport??boundedManagementRequest)({...request,...(localAddress?{localAddress}:{})}))
  }:parts.networkManagementTransport
  const directAdminCredentials = createDirectAdminCredentialStore(db, secretVault)
  const mailSettings = createMailSettings(db, secretVault, config.smtp)
  const centralMail = parts.mailQueue ?? createCentralMailQueue({ db, smtp: config.smtp, loadSmtp: mailSettings.load, dataDir: config.dataDir })
  void centralMail.recover().catch(() => logger.error('mail-recovery-failed'))

  const mail = config.mailProvider
  const directAdmin = config.directAdminProvider
  const simulatedOrOverride = (live: () => MailboxProvider): MailboxProvider =>
    parts.mailboxes ?? (mail.simulate ? createSimulatedProvider() : live())
  const directAdminProvider = simulatedOrOverride(() =>
    createDirectAdminProvider({
      baseUrl: directAdmin.baseUrl,
      domain: directAdmin.domain,
      quotaMiB: directAdmin.quotaMiB,
      sendLimit: directAdmin.sendLimit,
      pauseMs: directAdmin.pauseMs
    })
  )
  const thaiDataProvider = simulatedOrOverride(() =>
    createThaiDataProvider({ baseUrl: mail.baseUrl, serviceId: mail.serviceId, pauseMs: mail.pauseMs })
  )
  const thaiDataLogin = parts.thaiDataLogin ?? createThaiDataLogin({ baseUrl: mail.authUrl })
  const thaiDataCredentials = createThaiDataCredentialStore(db, secretVault, thaiDataLogin, thaiDataProvider)
  const provisioning = {
    secretVault,
    services: [
      {
        serviceId: mail.serviceId,
        domain: mail.domain,
        webmailUrl: mail.webmailUrl,
        quotaBytes: mail.quotaBytes,
        pauseMs: mail.pauseMs,
        simulated: mail.simulate || parts.mailboxes !== undefined,
        providerName: 'THAI DATA',
        passwordChangeRequired: true,
        credentialLabel: 'THAI DATA Mail Provider Token',
        credentialPlaceholder: '',
        credentialHint: 'IT manages this encrypted token in Configuration Reminders. HR never enters it here.',
        provider: thaiDataProvider,
        tokens: createTokenSource(undefined),
        serverCredential: thaiDataCredentials
      },
      {
        serviceId: directAdmin.serviceId,
        domain: directAdmin.domain,
        webmailUrl: directAdmin.webmailUrl,
        quotaBytes: directAdmin.quotaMiB * 1024 * 1024,
        pauseMs: directAdmin.pauseMs,
        simulated: directAdmin.simulate || parts.mailboxes !== undefined,
        providerName: 'DirectAdmin',
        passwordChangeRequired: false,
        credentialLabel: 'DirectAdmin login and Login Key',
        credentialPlaceholder: '',
        credentialHint: 'IT manages the restricted Login Key in Configuration Reminders. HR never enters it here.',
        provider: directAdminProvider,
        // This source is never asked for DirectAdmin: serverCredential above
        // resolves IT's encrypted configuration before a provider call.
        tokens: createTokenSource(undefined),
        serverCredential: directAdminCredentials
      }
    ]
  }

  const app = express()
  app.locals.networkMonitor=networkMonitor
  app.disable('x-powered-by')
  // Behind nothing today, and on 127.0.0.1 tomorrow; trusting a forwarded
  // header nobody sets would only let a caller choose its own address.
  app.set('trust proxy', false)

  app.use(traceMiddleware())
  const support = createSupportRelay(Date.now, config.env === 'production', logger)
  app.use(API_PREFIX + '/remote-support/stream', support.stream)
  app.use(requestLogMiddleware(logger))
  app.use(rateLimitMiddleware(config.rateLimitPerMinute))
  const api = express.Router()
  api.use(systemRoutes({ db, config }))
  // The office collector has a narrow hashed credential, never a TCG session.
  // Its two routes parse bounded bodies and enforce HTTPS before user auth.
  api.use(networkCollectorRoutes(networkMonitor.collectors,config.env==='production'))
  api.use('/data-service', dataServiceRoutes(db, workforce, config.env === 'production', config.configurationSecretKeyFile))
  api.use(clientVersionMiddleware(config))
  api.use('/profile-vpn', () => { throw ApiError.forbidden('TCF Connect does not configure or connect VPN. Use the VPN installed on your computer manually.') })
  api.use(networkViewerRoutes(db, networkMonitor, createIdentityService({ db, directory, config, logger, readOnly: true })))
  api.use((req,_res,next)=>{
    if(config.env==='production' && /^\/(scanner-attendance\/collector|network-monitor\/office-collector)(\/|$)/.test(req.path)) throw ApiError.forbidden('Collection requires the designated Data Service machine channel.')
    next()
  })
  api.use(authMiddleware(identity))
  // Authentication happens before parsing a potentially large 50-person mail
  // batch. The per-field queue schema still applies tighter limits.
  api.use(express.json({ limit: '16mb' }))
  api.use(programAccessMiddleware(db))
  // An interactive check, scanner read or proxied device request on a Local API
  // can use its verified physical/VPN route without changing the collector mode.
  api.use((request, _response, next) => {
    const mode = request.get('X-TCF-Office-Route')
    const peer = request.socket.remoteAddress?.replace(/^::ffff:/, '')
    if (networkMonitor.connections.development && (peer === '127.0.0.1' || peer === '::1') &&
        (mode === 'dev-office' || mode === 'dev-remote') && request.method === 'POST' &&
        /^\/(?:scanner-attendance\/terminals\/tcf\/sync|network-monitor\/devices\/\d+\/(?:check|proxy))$/.test(request.path)) {
      networkMonitor.connections.foregroundRoute.run(mode, next)
    } else next()
  })
  api.use(systemAuthenticatedRoutes())
  api.use(support.control)
  api.use(pcSetupRoutes(db, secretVault, config.configurationSecretKeyFile, config.clientReleaseDir))
  api.use(appControlRoutes(db))
  api.use(itIssueRoutes(db))
  api.use(networkMonitorRoutes(db,networkMonitor,managementTransport))
  api.use(collectorControlRoutes(db,config.env==='production'))
  api.use(itAssetRoutes(db))
  api.use(mailQueueRoutes(db, config, centralMail, mailSettings))
  const readTcg = parts.tcgSyncReader ?? createTcgSyncReader(config.tcgBaseUrl)
  const resolveIdentities = createScannerIdentityResolver(readTcg, workforce)
  api.use(collectorRoutes(db, workforce, resolveIdentities))
  api.use(workforceRoutes(db, workforce, resolveIdentities, parts.localPresence, parts.localPresenceSubscribe,parts.localAttendance,parts.localAttendanceWriter))
  const terminalReader = workforce.readScanner ?? scannerReader
  const terminals = createTerminalScans(db, workforce, terminalReader)
  api.use(terminalScanRoutes(db, workforce, terminalReader, terminals))
  app.locals.collectAttendance = async () => {
    if (!workforce.enabled) return
    if (config.env==='production') return
    const tasks = workforce.scanners.filter(scanner => scanner.enabled !== false).map(scanner =>
      terminals.collect(scanner.id, {userId: null, traceId: 'attendance-collector:' + scanner.id}))
    await Promise.all([presence(db, workforce), ...tasks])
  }
  api.use(workspaceRoutes(db, readTcg, resolveIdentities))
  api.use(organizationAdminRoutes(db))
  api.use(chatRoutes(db))
  api.use(configurationReminderRoutes(db, secretVault, {
    directAdmin: { credentials: directAdminCredentials, provider: directAdminProvider },
    thaiData: { credentials: thaiDataCredentials, provider: thaiDataProvider, login: thaiDataLogin }
  }))
  api.use(announcementRoutes(db))
  api.use(organizationRoutes(db))
  api.use(catalogueRoutes(db))
  api.use(stockRoutes(db))
  api.use(requisitionRoutes(db))
  api.use(countRoutes(db))
  api.use(reportRoutes(db))
  api.use(dashboardRoutes(db))
  api.use(provisioningRoutes(db, provisioning))
  api.use(passwordResetRoutes(db, provisioning))
  api.use(peopleRoutes(db, identity))
  app.use(API_PREFIX, api)

  // The bare root, for a person who opens the address in a browser to see
  // whether anything is there at all.
  app.get('/', (_request, response) => {
    sendData(response, { name: 'TCF ASSET API', version: config.apiVersion, api: API_PREFIX })
  })

  app.use(notFoundMiddleware())
  app.use(errorMiddleware(logger))
  return app
}

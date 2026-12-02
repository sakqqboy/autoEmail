import { Router } from 'express'
import { authMiddleware } from '../../auth/middleware.ts'
import type { IdentityService } from '../../auth/identity.service.ts'
import type { Database } from '../../db/pool.ts'
import { ApiError } from '../../common/errors.ts'
import { programAccessMiddleware } from '../app-control/program-access.ts'
import type { NetworkMonitorService } from './network-monitor.service.ts'
import { networkMonitorReadRoutes } from './network-monitor.read-routes.ts'

/** Mounted before ordinary sign-in, which may synchronize directory records.
 * This boundary has no writer, collector, proxy, provider or fallback handler.
 */
export function networkViewerRoutes(db: Database, service: NetworkMonitorService, identity: IdentityService): Router {
  const routes = Router(), base = '/network-monitor-viewer'
  routes.use(base, (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-TCF-Network-Viewer', 'stored-v1')
    if (request.method !== 'GET' || !['/', '/live', '/incidents'].includes(request.path) ||
        Number(request.get('content-length') ?? 0) || request.get('transfer-encoding')) {
      throw ApiError.forbidden('This endpoint only reads stored Network Monitor data.')
    }
    const sections = request.path === '/' ? ['devices','office','servers','summary'] : ['internet','devices','office','servers','monitor','hpe-status']
    for (const [key, value] of Object.entries(request.query)) {
      if (request.path !== '/incidents' && key === 'section' && typeof value === 'string' && sections.includes(value)) continue
      if (request.path === '/live' && key === 'discovery' && (value === 'true' || value === 'false')) continue
      throw ApiError.validation('Only stored Network Monitor readings can be requested.')
    }
    next()
  }, authMiddleware(identity))
  // Keep the complete path for the existing per-program access policy.
  routes.use((request, response, next) => request.path.startsWith(base + '/') || request.path === base
    ? programAccessMiddleware(db)(request, response, next) : next())
  routes.use(networkMonitorReadRoutes(db, service, base))
  routes.use(base, () => { throw ApiError.forbidden('This endpoint only reads stored Network Monitor data.') })
  return routes
}

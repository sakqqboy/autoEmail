/**
 * Health, version, and who is signed in — the three the client calls before it
 * shows anything (spec §7.4, §7.7, §11.4).
 *
 * `/health` and `/version` are open: a screen that cannot say "the server is
 * not reachable" without first being signed in is a screen that shows the
 * wrong reason. Everything else in the API is behind the token.
 *
 * The routes hold no rules. They read the request, call a service, and hand
 * the result to `sendData` — the division ARCHITECTURE.md §4 takes from spec
 * §13.2, and the reason the service is testable without HTTP.
 */
import { Router } from 'express'
import { join } from 'node:path'
import { callerOf } from '../../auth/middleware.ts'
import type { Caller } from '../../auth/identity.service.ts'
import { sendData } from '../../common/http.ts'
import type { Config } from '../../config.ts'
import type { Database } from '../../db/pool.ts'
import { schemaVersion } from './system.repository.ts'

export function systemRoutes(options: { db: Database; config: Config }): Router {
  const { db, config } = options
  const open = Router()

  // Signed Windows releases must be reachable before login and version checks.
  // Only these public artifacts are addressable; no directory listing or secrets.
  open.get('/client-updates/:file', (request, response) => {
    const file = request.params.file
    const archive = /^(?:tcf-connect-\d+\.\d+\.\d+-windows|tcf-remote-desktop-\d+\.\d+\.\d+-setup)\.zip$/
    const officeSetup = /^tcf-data-service-\d+\.\d+\.\d+-production-(?:setup\.exe|console\.zip)$/
    if (typeof file !== 'string' || (file !== 'latest.json' && !archive.test(file) && !officeSetup.test(file))) {
      response.sendStatus(404)
      return
    }
    response.setHeader('Cache-Control', file === 'latest.json' ? 'no-store' : 'public, max-age=31536000, immutable')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.sendFile(file, { root: config.clientReleaseDir, dotfiles: 'deny' })
  })

  // Chrome's enterprise update client does not send app credentials. Keep the
  // public surface to the update manifest and versioned CRX packages only.
  open.get('/browser-extensions/my-sign-in/:file', (request, response) => {
    const file = request.params.file
    if (typeof file !== 'string' || (file !== 'updates.xml' && !/^my-sign-in-\d+\.\d+\.\d+\.crx$/.test(file))) {
      response.sendStatus(404)
      return
    }
    response.setHeader('Cache-Control', file === 'updates.xml' ? 'no-store' : 'public, max-age=31536000, immutable')
    response.setHeader('Content-Type', file === 'updates.xml' ? 'application/xml; charset=utf-8' : 'application/x-chrome-extension')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.sendFile(file, { root: join(config.clientReleaseDir, 'my-sign-in'), dotfiles: 'deny' })
  })

  open.get('/health', async (_request, response) => {
    const up = await db.isReachable()
    response.status(up ? 200 : 503)
    sendData(response, { status: up ? 'ok' : 'unavailable', database: up ? 'up' : 'down', time: new Date().toISOString() })
  })

  open.get('/version', async (_request, response) => {
    sendData(response, {
      apiVersion: config.apiVersion,
      minClientVersion: config.minClientVersion,
      schemaVersion: await schemaVersion(db)
    })
  })

  return open
}

/** Behind the token: mounted separately so the gate cannot be forgotten. */
export function systemAuthenticatedRoutes(): Router {
  const routes = Router()

  routes.get('/auth/me', (request, response) => {
    sendData(response, meOf(callerOf(request)))
  })

  return routes
}

/** The `Me` of the contract, built from what the identity service loaded. */
export function meOf(caller: Caller): unknown {
  const user = {
    id: caller.user.id,
    displayName: caller.user.displayName,
    employeeCode: caller.user.employeeCode
  }
  return {
    user,
    department: caller.department,
    roles: caller.roles.map((role) => ({
      id: role.id,
      user,
      role: role.role,
      department: role.department,
      warehouse: role.warehouse,
      assignedBy: role.assignedBy,
      assignedAt: role.assignedAt
    })),
    can: caller.can,
    organizationAccess: caller.organizationAccess
  }
}

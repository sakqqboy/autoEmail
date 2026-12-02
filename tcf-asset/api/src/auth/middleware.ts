/**
 * The gate. Every route except `/health` and `/version` is behind it.
 *
 * It does three things in a fixed order, and the order is the point:
 *
 *   1. the client says which build it is (`X-Client-Version`). A build older
 *      than `minClientVersion` is refused with 426 before anything is read,
 *      because an old client sending an old shape is how silent corruption
 *      starts (spec §7.7).
 *   2. the token is turned into a person (identity.service).
 *   3. that person is attached to the request. Nothing downstream reads the
 *      Authorization header again, and nothing downstream sees the token.
 *
 * The token stays in this file and in the verifier's in-memory cache. It is
 * never passed on, never stored and never logged.
 */
import type { RequestHandler } from 'express'
import { ApiError } from '../common/errors.ts'
import type { Config } from '../config.ts'
import type { Caller, IdentityService } from './identity.service.ts'

declare module 'express-serve-static-core' {
  interface Request {
    caller?: Caller
    /**
     * The bearer token, kept for directory refresh and employee synchronization
     * against TCG Workspace on behalf of this caller. It never leaves
     * this process, is never written to the database, and the logger redacts
     * anything shaped like it (`common/log.ts`).
     */
    bearerToken?: string
  }
}

export function clientVersionMiddleware(config: Pick<Config, 'minClientVersion'>): RequestHandler {
  return (request, _response, next) => {
    const sent = request.get('x-client-version')?.trim()
    // Absent is allowed: curl, the health check and the smoke scripts have no
    // build number. A version that *is* sent has to be good enough.
    if (sent && compareVersions(sent, config.minClientVersion) < 0) {
      next(
        new ApiError(
          'CLIENT_OUTDATED',
          `This version of TCF Connect is too old for the stores server. Update to ${config.minClientVersion} or newer.`
        )
      )
      return
    }
    next()
  }
}

export function authMiddleware(identity: IdentityService): RequestHandler {
  return (request, _response, next) => {
    const header = request.get('authorization') ?? ''
    const match = /^Bearer\s+(.+)$/i.exec(header.trim())
    if (!match?.[1]) {
      next(ApiError.unauthorized('Sign in to TCF Connect to use the stores.'))
      return
    }
    identity
      .fromToken(match[1], {
        traceId: request.traceId,
        ip: request.ip,
        clientVersion: request.get('x-client-version')?.trim()
      })
      .then((caller) => {
        request.caller = caller
        request.bearerToken = match[1]
        next()
      })
      .catch(next)
  }
}

/** The signed-in person, for a route that is behind `authMiddleware`. */
export function callerOf(request: { caller?: Caller }): Caller {
  if (!request.caller) throw ApiError.internal('a route asked for the caller without authMiddleware in front of it')
  return request.caller
}

/**
 * Semver enough for "is this build old": numeric parts compared left to right,
 * anything after a `-` ignored. `0.9.0` < `0.10.0`, which a string compare
 * gets backwards.
 */
export function compareVersions(left: string, right: string): number {
  const parts = (value: string): number[] =>
    value.split('-')[0]!.split('.').map((piece) => Number.parseInt(piece, 10) || 0)
  const a = parts(left)
  const b = parts(right)
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference < 0 ? -1 : 1
  }
  return 0
}

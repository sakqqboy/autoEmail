/**
 * What a service is given for one request: the database, who is asking, and
 * what the audit triggers should record about it.
 *
 * Built here so no service ever sees an Express request. That is what lets
 * every rule be tested by calling a function — the division spec §13.2 asks
 * for, and the reason the count and stock rules could be tested in Phase 2
 * before a single route existed.
 */
import type { Request } from 'express'
import { callerOf } from '../auth/middleware.ts'
import type { Caller } from '../auth/identity.service.ts'
import type { AuditContext, Database } from '../db/pool.ts'

export interface RequestContext {
  db: Database
  caller: Caller
  audit: Omit<AuditContext, 'userId'>
}

export function requestContext(db: Database, request: Request): RequestContext {
  return {
    db,
    caller: callerOf(request),
    audit: {
      traceId: request.traceId,
      ip: request.ip,
      clientVersion: request.get('x-client-version')?.trim()
    }
  }
}

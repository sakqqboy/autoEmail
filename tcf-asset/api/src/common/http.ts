/**
 * The envelope every answer wears, and the middleware around it.
 *
 * `{ success: true, data }` and `{ success: false, error }` come straight from
 * the contract (openapi.yaml, API.md §3). Routes call `sendData`; they never
 * write `res.json` themselves, because the shape is checked by 502 contract
 * tests and one hand-written object is how it drifts.
 *
 * The traceId is minted per request, returned in the error body and in the
 * `X-Trace-Id` header of every answer, and printed in the request's log line.
 * It is the only thing an operator has to read out to IT.
 */
import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import type { PageMeta } from './pagination.ts'
import { ApiError, toApiError } from './errors.ts'
import type { Logger } from './log.ts'

declare module 'express-serve-static-core' {
  interface Request {
    traceId: string
    startedAt: number
  }
}

export function traceMiddleware(): RequestHandler {
  return (request, response, next) => {
    request.traceId = randomUUID().replaceAll('-', '').slice(0, 12)
    request.startedAt = performance.now()
    response.setHeader('X-Trace-Id', request.traceId)
    next()
  }
}

export function requestLogMiddleware(logger: Logger): RequestHandler {
  return (request, response, next) => {
    response.on('finish', () => {
      const level = response.statusCode >= 500 ? 'error' : response.statusCode >= 400 ? 'warn' : 'info'
      logger[level]('request', {
        traceId: request.traceId,
        method: request.method,
        path: request.originalUrl.split('?')[0],
        status: response.statusCode,
        ms: Math.round(performance.now() - request.startedAt),
        user: request.caller?.user.id ?? null
      })
    })
    next()
  }
}

export function sendData(response: Response, data: unknown, meta?: PageMeta): void {
  response.json(meta ? { success: true, data, meta } : { success: true, data })
}

/** 404 for a path that is not a route at all. Same envelope as everything else. */
export function notFoundMiddleware(): RequestHandler {
  return (request, _response, next) => {
    next(ApiError.notFound(`There is no ${request.method} ${request.path.slice(0, 200)} in this API.`))
  }
}

export function errorMiddleware(logger: Logger) {
  return (error: unknown, request: Request, response: Response, next: NextFunction): void => {
    if (response.headersSent) {
      next(error)
      return
    }
    const api = toApiError(error)
    if (api.status >= 500) {
      logger.error('failed', {
        traceId: request.traceId,
        code: api.code,
        detail: api.internal ?? api.message,
        stack: error instanceof Error ? error.stack : undefined
      })
    } else if (api.internal) {
      logger.warn('refused', { traceId: request.traceId, code: api.code, detail: api.internal })
    }
    response.status(api.status).json({
      success: false,
      error: { code: api.code, message: api.message, details: api.details, traceId: request.traceId }
    })
  }
}

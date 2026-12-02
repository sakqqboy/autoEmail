/**
 * The one place a failure becomes an answer.
 *
 * Every error the client sees is an `ApiError`, and every `ApiError` carries a
 * code from the contract's `ErrorCode` enum. Anything else that reaches the
 * handler — a bug, a driver error, a constraint nobody mapped — becomes
 * `INTERNAL_ERROR` with a traceId, and the real message goes to the log only.
 * That rule is from API.md §3: a message the operator reads never contains a
 * stack trace, a table name or a connection string.
 *
 * The database raises its own rules with the SQLSTATEs the migrations define
 * (TA001–TA020, DATABASE.md). `fromDatabaseError` is the only translation of
 * those; a route that tries to interpret a SQLSTATE itself is a second copy of
 * this table waiting to disagree with it.
 */

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'INSUFFICIENT_STOCK',
  'PERIOD_LOCKED',
  'WAREHOUSE_FROZEN',
  'COUNT_VARIANCE_UNRESOLVED',
  'CLIENT_OUTDATED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'DIRECTORY_UNAVAILABLE'
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

export interface ErrorDetail {
  field?: string
  message: string
}

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INSUFFICIENT_STOCK: 422,
  PERIOD_LOCKED: 422,
  WAREHOUSE_FROZEN: 422,
  COUNT_VARIANCE_UNRESOLVED: 422,
  CLIENT_OUTDATED: 426,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  DIRECTORY_UNAVAILABLE: 503
}

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: number
  readonly details: ErrorDetail[]
  /** Kept out of the answer; written to the log beside the traceId. */
  readonly internal: string | undefined

  constructor(code: ErrorCode, message: string, options: { details?: ErrorDetail[]; internal?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'ApiError'
    this.code = code
    this.status = STATUS[code]
    this.details = options.details ?? []
    this.internal = options.internal
  }

  static validation(message: string, details: ErrorDetail[] = []): ApiError {
    return new ApiError('VALIDATION_ERROR', message, { details })
  }

  static unauthorized(message = 'Sign in to TCF Connect again.'): ApiError {
    return new ApiError('UNAUTHORIZED', message)
  }

  static forbidden(message = 'You do not have permission to do that.'): ApiError {
    return new ApiError('FORBIDDEN', message)
  }

  static notFound(message = 'That is not here.'): ApiError {
    return new ApiError('NOT_FOUND', message)
  }

  static conflict(message: string): ApiError {
    return new ApiError('CONFLICT', message)
  }

  static internal(internal: string, cause?: unknown): ApiError {
    return new ApiError('INTERNAL_ERROR', 'Something went wrong on the server. Quote the reference below to IT.', {
      internal,
      cause
    })
  }
}

/** SQLSTATEs the migrations raise, and the answer each one becomes (API.md §3). */
const SQLSTATE: Record<string, { code: ErrorCode; message: string }> = {
  TA002: { code: 'CONFLICT', message: 'Somebody changed this first, or it can no longer be changed. Open it again to see where it stands.' },
  TA003: { code: 'CONFLICT', message: 'This is no longer at the step that action belongs to. Open it again.' },
  TA010: { code: 'INSUFFICIENT_STOCK', message: 'There is not enough in the store for that.' },
  TA011: { code: 'PERIOD_LOCKED', message: 'That month is closed. Post this in an open month, or ask an administrator to reopen it.' },
  TA012: { code: 'WAREHOUSE_FROZEN', message: 'The store is frozen while it is being counted. Nothing can move until the count closes.' },
  TA013: { code: 'COUNT_VARIANCE_UNRESOLVED', message: 'Every difference needs a reason before the count can be approved.' },
  TA020: { code: 'VALIDATION_ERROR', message: 'That does not follow one of the store rules.' },
  // Plain PostgreSQL, for the cases the triggers leave to the engine.
  '23503': { code: 'VALIDATION_ERROR', message: 'That refers to something which does not exist.' },
  '23505': { code: 'CONFLICT', message: 'That already exists.' },
  '23514': { code: 'VALIDATION_ERROR', message: 'One of the values is not allowed here.' },
  '40001': { code: 'CONFLICT', message: 'Two people saved at the same moment. Try again.' },
  '40P01': { code: 'CONFLICT', message: 'Two people saved at the same moment. Try again.' },
  '55P03': { code: 'CONFLICT', message: 'Somebody else is working on this right now. Try again in a moment.' }
}

/**
 * TA001 is "the database was reached in a way the API should have prevented"
 * and 42501 is a missing privilege. Both are bugs here, never the operator's
 * fault, so they stay 500 and keep their real text in the log.
 */
export function fromDatabaseError(error: unknown): ApiError | null {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code !== 'string') return null
  const mapped = SQLSTATE[code]
  if (!mapped) {
    if (code === 'TA001' || code === '42501') {
      return ApiError.internal(`database refused the request (SQLSTATE ${code}): ${messageOf(error)}`, error)
    }
    return null
  }
  return new ApiError(mapped.code, mapped.message, { internal: `SQLSTATE ${code}: ${messageOf(error)}`, cause: error })
}

/** Anything thrown anywhere, as the error the client is allowed to see. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  return fromDatabaseError(error) ?? ApiError.internal(messageOf(error), error)
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  // A driver error crossing a worker boundary arrives as a plain object; it
  // still has the message, and losing it to "[object Object]" would leave a
  // 500 in the log with nothing to act on.
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : String(error)
}

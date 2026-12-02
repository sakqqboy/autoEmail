/**
 * A ceiling on how fast one client may call, and nothing more.
 *
 * It is not a defence against an attacker — it is on 127.0.0.1 behind a signed
 * -in session — it is a fuse against a screen that gets stuck retrying, which
 * is what would otherwise turn one bug into a directory refresh every 20 ms.
 *
 * A fixed window per minute, in memory. Restarting the server forgets it, and
 * that is fine: the counts mean nothing across restarts anyway.
 */
import { createHash } from 'node:crypto'
import type { RequestHandler } from 'express'
import { ApiError } from '../common/errors.ts'

const WINDOW_MS = 60_000

export function rateLimitMiddleware(perMinute: number, now: () => number = Date.now): RequestHandler {
  const windows = new Map<string, { until: number; count: number }>()

  return (request, response, next) => {
    // Hashed, not sliced: a counter keyed by part of a token is still a place
    // a token can turn up in a heap dump.
    const who = createHash('sha256').update(request.get('authorization') ?? '').digest('hex').slice(0, 16)
    const key = `${request.ip ?? 'unknown'}|${who}`
    const current = now()
    const window = windows.get(key)
    if (!window || window.until <= current) {
      windows.set(key, { until: current + WINDOW_MS, count: 1 })
      if (windows.size > 5_000) for (const [id, entry] of windows) if (entry.until <= current) windows.delete(id)
      next()
      return
    }
    window.count += 1
    if (window.count > perMinute) {
      response.setHeader('Retry-After', String(Math.ceil((window.until - current) / 1000)))
      next(new ApiError('RATE_LIMITED', 'Too many requests in a row. Wait a moment and try again.'))
      return
    }
    next()
  }
}

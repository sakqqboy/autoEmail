/**
 * One JSON object per line on stdout, so a log can be read by a person and by
 * `jq` without a library and without a log server.
 *
 * Two rules, both from spec §14: a token never appears in a line, and neither
 * does a password or a connection string. `redact()` is applied to every field
 * on the way out rather than at each call site, because the call site that
 * forgets is the one that logs the Authorization header.
 */
import type { Config } from '../config.ts'

export type Level = 'debug' | 'info' | 'warn' | 'error'

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }

export interface Logger {
  debug(event: string, fields?: Record<string, unknown>): void
  info(event: string, fields?: Record<string, unknown>): void
  warn(event: string, fields?: Record<string, unknown>): void
  error(event: string, fields?: Record<string, unknown>): void
}

/** Field names whose value is replaced, whatever it holds. */
const SECRET_KEYS = /^(authorization|token|password|secret|connectionstring|databaseurl|cookie|x-collector-control-key|credential_hash|controlKey|sealedPassword|sealed_password|restartVerifier|privateKey)$/i

/** Anything that looks like a JWT or a URL with credentials, wherever it appears. */
const SECRET_SHAPES: [RegExp, string][] = [
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '[token]'],
  [/(postgres(?:ql)?:\/\/[^:\s]+):[^@\s]+@/gi, '$1:[redacted]@']
]

export function redact(value: unknown): unknown {
  if (typeof value === 'string') {
    return SECRET_SHAPES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value)
  }
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, inner]) =>
        SECRET_KEYS.test(key) ? [key, '[redacted]'] : [key, redact(inner)]
      )
    )
  }
  return value
}

export function createLogger(config: Pick<Config, 'logLevel'>, write: (line: string) => void = (line) => process.stdout.write(line)): Logger {
  const at = (level: Level) => (event: string, fields: Record<string, unknown> = {}): void => {
    if (ORDER[level] < ORDER[config.logLevel]) return
    const line = { time: new Date().toISOString(), level, event, ...(redact(fields) as Record<string, unknown>) }
    write(`${JSON.stringify(line)}\n`)
  }
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') }
}

/** For tests and for `--silent`: accepts everything, keeps nothing. */
export const silentLogger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

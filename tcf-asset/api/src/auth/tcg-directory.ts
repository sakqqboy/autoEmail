/**
 * The only file that knows what TCG Workspace's API looks like (ARCHITECTURE.md
 * §5.2, risk R1).
 *
 * TCG signs its tokens with a secret we deliberately do not hold: whoever holds
 * it can mint a Super Admin token for the whole company, and a stores server is
 * not where that belongs. So this API does not verify signatures. It asks TCG:
 * it calls `GET /api/employees` with the caller's own token, and a `200` is
 * TCG saying "this token is mine and it is still valid". The caller is then the
 * `id` claim inside it.
 *
 *   200 → the token is good, and the answer is also the whole directory
 *   401 → the token is not, or no longer, valid        → UNAUTHORIZED
 *   anything else, or no answer at all                 → DIRECTORY_UNAVAILABLE
 *
 * The answer is cached against a SHA-256 of the token for at most ten minutes,
 * so a normal session costs TCG one call per ten minutes rather than one per
 * keystroke, and somebody suspended in TCG loses access here within ten.
 * The token itself is never stored, logged or written to the database — only
 * the hash, and only in memory.
 *
 * `/api/employees` was built for a sales dropdown, and the TCG team may change
 * it without knowing we read it. When they add the `GET /api/auth/me` that is
 * meant for other systems, this file is the only one that changes.
 */
import { createHash } from 'node:crypto'
import { ApiError } from '../common/errors.ts'

export interface DirectoryPerson {
  /** TCG's own user id, the `id` claim of the token. */
  tcgUserId: string
  employeeCode: string | null
  displayName: string
  department: string | null
  role: string | null
  isActive: boolean
}

export interface VerifiedToken {
  /** The person who holds the token. */
  person: DirectoryPerson
  /** Everyone TCG listed in the same answer, for the directory refresh. */
  directory: DirectoryPerson[]
  /** True when this came from the cache rather than from TCG just now. */
  cached: boolean
}

export interface TcgDirectory {
  verify(token: string): Promise<VerifiedToken>
  /** Testing seam: drops everything cached. */
  forget(): void
}

interface CacheEntry {
  expiresAt: number
  verified: VerifiedToken
}

export interface TcgDirectoryOptions {
  baseUrl: string
  cacheMs: number
  fetch?: typeof fetch
  now?: () => number
}

export function createTcgDirectory(options: TcgDirectoryOptions): TcgDirectory {
  const request = options.fetch ?? fetch
  const now = options.now ?? Date.now
  const cache = new Map<string, CacheEntry>()

  return {
    async verify(token) {
      const trimmed = token.trim()
      if (!trimmed) throw ApiError.unauthorized('No sign-in was sent with that request.')

      const key = createHash('sha256').update(trimmed).digest('hex')
      const hit = cache.get(key)
      if (hit && hit.expiresAt > now()) return { ...hit.verified, cached: true }

      const claims = readTokenClaims(trimmed)
      const tcgUserId = stringOf(claims['id']) || stringOf(claims['userId']) || stringOf(claims['sub'])
      if (!tcgUserId) throw ApiError.unauthorized('That sign-in is not a TCF Workspace token. Sign in again.')

      const directory = await fetchDirectory(request, options.baseUrl, trimmed)
      const person =
        directory.find((entry) => entry.tcgUserId === tcgUserId) ??
        personFromClaims(tcgUserId, claims)

      const verified: VerifiedToken = { person, directory, cached: false }
      // Never trust the token past its own expiry, and never past ten minutes.
      const expiry = numberOf(claims['exp'])
      const untilExpiry = expiry ? expiry * 1000 - now() : Number.POSITIVE_INFINITY
      const ttl = Math.min(options.cacheMs, Math.max(0, untilExpiry))
      if (ttl > 0) cache.set(key, { expiresAt: now() + ttl, verified })
      return verified
    },
    forget() {
      cache.clear()
    }
  }
}

async function fetchDirectory(request: typeof fetch, baseUrl: string, token: string): Promise<DirectoryPerson[]> {
  let response: Response
  try {
    response = await request(new URL('/api/employees', baseUrl), {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000)
    })
  } catch (error) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCF Workspace cannot be reached, so sign-ins cannot be checked right now. Try again in a minute.', {
      internal: `TCG request failed: ${error instanceof Error ? error.message : String(error)}`,
      cause: error
    })
  }

  if (response.status === 401 || response.status === 403) {
    throw ApiError.unauthorized('Your TCF Workspace sign-in has expired. Sign in again.')
  }
  if (!response.ok) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCF Workspace answered with an error, so sign-ins cannot be checked right now.', {
      internal: `TCG /api/employees returned HTTP ${response.status}`
    })
  }

  const payload: unknown = await response.json().catch(() => null)
  const rows = unwrapDirectory(payload)
  if (!rows) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'TCF Workspace answered in a shape this server does not understand. Tell IT.', {
      internal: 'TCG /api/employees returned neither an array nor { data: [] }'
    })
  }
  return rows.map(toPerson).filter((person): person is DirectoryPerson => person !== null)
}

/** `[…]`, `{ data: […] }`, `{ employees: […] }` — all three have been seen in this company's APIs. */
export function unwrapDirectory(payload: unknown): Record<string, unknown>[] | null {
  const candidates: unknown[] = [
    payload,
    (payload as { data?: unknown } | null)?.data,
    (payload as { employees?: unknown } | null)?.employees,
    (payload as { items?: unknown } | null)?.items,
    ((payload as { data?: { items?: unknown } } | null)?.data)?.items
  ]
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
  }
  return null
}

function toPerson(row: Record<string, unknown>): DirectoryPerson | null {
  const tcgUserId = stringOf(row['id']) || stringOf(row['_id']) || stringOf(row['userId'])
  const displayName = stringOf(row['name']) || stringOf(row['fullName']) || stringOf(row['displayName'])
  if (!tcgUserId || !displayName) return null
  const status = stringOf(row['status']).toLowerCase()
  return {
    tcgUserId,
    employeeCode: stringOf(row['eid']) || stringOf(row['employeeId']) || null,
    displayName,
    department: stringOf(row['department']) || null,
    role: stringOf(row['role']) || null,
    isActive: status === '' || status === 'active'
  }
}

/**
 * The caller holds a token TCG accepted, but is not in the list it returned —
 * a directory that filtered itself, or a person added between calls. They are
 * still signed in; the claims carry enough to say who they are, and the sync
 * will fill the rest in when TCG lists them.
 */
function personFromClaims(tcgUserId: string, claims: Record<string, unknown>): DirectoryPerson {
  return {
    tcgUserId,
    employeeCode: stringOf(claims['eid']) || null,
    displayName: stringOf(claims['name']) || stringOf(claims['eid']) || 'TCF Workspace user',
    department: null,
    role: stringOf(claims['role']) || null,
    isActive: true
  }
}

/**
 * Reads the payload of a JWT without verifying it — which is safe only because
 * nothing here is believed until TCG has answered 200 for this exact token.
 */
export function readTokenClaims(token: string): Record<string, unknown> {
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return {}
  try {
    const decoded = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown
    return decoded && typeof decoded === 'object' ? (decoded as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function stringOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)
  return ''
}

function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * The one file that knows TCG Workspace's shape, tested against every shape
 * this company's APIs have actually returned, and against the failures that
 * matter: an expired token, a directory that cannot be reached, and a token
 * the cache must stop asking about.
 *
 * No network. The `fetch` passed in is the whole of TCG here.
 */
import { describe, expect, it, vi } from 'vitest'
import { createTcgDirectory, unwrapDirectory } from '../../src/auth/tcg-directory.ts'
import { ApiError } from '../../src/common/errors.ts'

const CLAIMS = { id: 'u-1', eid: 'TH5002', role: 'Admin' }

function token(claims: Record<string, unknown> = CLAIMS): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'HS256' })}.${part(claims)}.signature`
}

function answering(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })) as never
}

const PEOPLE = [
  { id: 'u-1', eid: 'TH5002', name: 'Surasak Nakngam', department: 'IT Department', role: 'Admin', status: 'Active' },
  { id: 'u-2', eid: 'TH7001', name: 'Somchai Jaidee', department: 'HR Department', role: 'Staff', status: 'Active' }
]

describe('verifying a token', () => {
  it('accepts what TCG accepts, and reads the holder out of the answer', async () => {
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: answering({ data: PEOPLE }) })
    const verified = await directory.verify(token())
    expect(verified.person).toMatchObject({ tcgUserId: 'u-1', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: 'IT Department' })
    expect(verified.directory).toHaveLength(2)
    expect(verified.cached).toBe(false)
  })

  it('sends the token to /api/employees and nowhere else', async () => {
    const request = answering(PEOPLE)
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: request })
    await directory.verify(token())
    const [url, init] = (request as unknown as { mock: { calls: [URL, RequestInit][] } }).mock.calls[0]!
    expect(String(url)).toBe('https://example.invalid/api/employees')
    expect((init.headers as Record<string, string>)['Authorization']).toMatch(/^Bearer /)
  })

  it('asks TCG once for the same token, then answers from memory', async () => {
    const request = answering(PEOPLE)
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: request })
    await directory.verify(token())
    const second = await directory.verify(token())
    expect(second.cached).toBe(true)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('never trusts a token past its own expiry, whatever the cache window says', async () => {
    const request = answering(PEOPLE)
    let clock = 1_000_000
    const directory = createTcgDirectory({
      baseUrl: 'https://example.invalid',
      cacheMs: 10 * 60_000,
      fetch: request,
      now: () => clock
    })
    // Expires in one minute, though the cache would hold it for ten.
    const short = token({ ...CLAIMS, exp: Math.floor(clock / 1000) + 60 })
    await directory.verify(short)
    clock += 61_000
    await directory.verify(short)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('turns a 401 from TCG into a sign-in that has expired', async () => {
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: answering({}, 401) })
    await expect(directory.verify(token())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('turns TCG being down into DIRECTORY_UNAVAILABLE, not a refusal of the person', async () => {
    const offline = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED')
    }) as never
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: offline })
    await expect(directory.verify(token())).rejects.toMatchObject({ code: 'DIRECTORY_UNAVAILABLE' })
  })

  it('says so plainly when TCG answers in a shape it does not know', async () => {
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: answering({ nope: true }) })
    const error = await directory.verify(token()).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('DIRECTORY_UNAVAILABLE')
  })

  it('refuses something that is not a token before it calls anybody', async () => {
    const request = answering(PEOPLE)
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: request })
    await expect(directory.verify('not-a-jwt')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(request).not.toHaveBeenCalled()
  })

  it('still signs in a holder TCG confirmed but did not list', async () => {
    const directory = createTcgDirectory({ baseUrl: 'https://example.invalid', cacheMs: 60_000, fetch: answering([]) })
    const verified = await directory.verify(token({ id: 'u-new', eid: 'TH6001', name: 'Just Joined' }))
    expect(verified.person).toMatchObject({ tcgUserId: 'u-new', employeeCode: 'TH6001', department: null })
  })

  it('treats a person TCG marks inactive as inactive', async () => {
    const directory = createTcgDirectory({
      baseUrl: 'https://example.invalid',
      cacheMs: 60_000,
      fetch: answering([{ id: 'u-1', eid: 'TH5002', name: 'Gone', status: 'Inactive' }])
    })
    expect((await directory.verify(token())).person.isActive).toBe(false)
  })
})

describe('reading the list out of whatever TCG returns', () => {
  it.each([
    ['a bare array', PEOPLE],
    ['{ data }', { data: PEOPLE }],
    ['{ employees }', { employees: PEOPLE }],
    ['{ items }', { items: PEOPLE }],
    ['{ data: { items } }', { data: { items: PEOPLE } }]
  ])('understands %s', (_name, payload) => {
    expect(unwrapDirectory(payload)).toHaveLength(2)
  })

  it('returns nothing for a shape with no list in it', () => {
    expect(unwrapDirectory({ ok: true })).toBeNull()
    expect(unwrapDirectory(null)).toBeNull()
  })
})

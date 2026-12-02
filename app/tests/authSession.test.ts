import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  secret: null as string | null,
  claims: {} as Record<string, unknown>,
  authenticate: vi.fn(),
  getSecret: vi.fn(),
  setSecret: vi.fn(),
  readTokenClaims: vi.fn()
}))

vi.mock('../src/main/config/store', () => ({
  getSecret: mocks.getSecret,
  setSecret: mocks.setSecret
}))

vi.mock('../src/main/api/tcg-workspace', () => ({
  authenticateTcgWorkspace: mocks.authenticate,
  configuredBaseUrl: () => 'https://tcgworkspace.com',
  readTokenClaims: mocks.readTokenClaims
}))

const USER = {
  id: 'employee-hr',
  employeeId: 'TH0001',
  name: 'HR User',
  username: 'hr-user',
  role: 'HR',
  designation: 'Human Resources',
  email: 'hr@example.com',
  status: 'Active',
  entityId: 'entity-tcf'
}

const NOW = new Date('2026-09-25T03:00:00.000Z')

describe('remembered sign-in', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.resetModules()
    mocks.secret = null
    mocks.claims = {}
    mocks.authenticate.mockReset().mockResolvedValue({ token: 'jwt-token', user: USER })
    mocks.readTokenClaims.mockReset().mockImplementation(() => mocks.claims)
    mocks.getSecret.mockReset().mockImplementation(async () => mocks.secret)
    mocks.setSecret.mockReset().mockImplementation(async (_key: string, value: string | null) => {
      mocks.secret = value
    })
  })

  afterEach(() => vi.useRealTimers())

  it('remembers a successful sign-in for twelve hours', async () => {
    const session = await import('../src/main/auth/session')
    const signedIn = await session.signIn({ employeeId: 'TH0001', password: 'secret' })

    expect(signedIn.expiresAt).toBe('2026-09-25T15:00:00.000Z')
    expect(JSON.parse(mocks.secret ?? '{}')).toMatchObject({ token: 'jwt-token', user: USER })
  })

  it('never remembers a sign-in beyond the access token expiry', async () => {
    mocks.claims = { exp: NOW.getTime() / 1000 + 60 * 60 }
    const session = await import('../src/main/auth/session')

    await expect(session.signIn({ employeeId: 'TH0001', password: 'secret' }))
      .resolves.toMatchObject({ expiresAt: '2026-09-25T04:00:00.000Z' })
  })

  it('restores the encrypted session after a new application process starts', async () => {
    const firstProcess = await import('../src/main/auth/session')
    await firstProcess.signIn({ employeeId: 'TH0001', password: 'secret' })

    vi.resetModules()
    const nextProcess = await import('../src/main/auth/session')
    await nextProcess.restoreSession()

    expect(nextProcess.readSession()).toMatchObject({ user: USER, expiresAt: '2026-09-25T15:00:00.000Z' })
    expect(nextProcess.requireAccessToken()).toBe('jwt-token')
  })

  it('rejects and deletes a remembered session after twelve hours', async () => {
    mocks.secret = JSON.stringify({
      token: 'jwt-token',
      user: USER,
      signedInAt: '2026-09-24T14:59:59.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z'
    })
    const session = await import('../src/main/auth/session')

    await session.restoreSession()

    expect(session.readSession()).toBeNull()
    expect(mocks.secret).toBeNull()
  })

  it('renews an expired session using the enrolled Windows profile and forgets enrollment on sign out', async () => {
    const first = await import('../src/main/auth/session')
    await first.signIn({ employeeId: 'TH0001', password: 'sample-password', remember: true })
    vi.setSystemTime(new Date(NOW.getTime() + 13 * 3600_000))
    vi.resetModules()
    const next = await import('../src/main/auth/session')
    await next.restoreSession()
    expect(next.readSession()).toBeNull()
    const [a, b] = await Promise.all([next.sessionForStartup(), next.sessionForStartup()])
    expect(a).toEqual(b)
    expect(a?.user.id).toBe(USER.id)
    expect(JSON.stringify(a)).not.toContain('sample-password')
    expect(mocks.authenticate).toHaveBeenCalledTimes(2)
    await next.signOut()
    expect(await next.sessionForStartup()).toBeNull()
    expect(mocks.secret).toBeNull()
  })

  it('forgets the encrypted session on explicit sign out', async () => {
    const session = await import('../src/main/auth/session')
    await session.signIn({ employeeId: 'TH0001', password: 'secret' })

    await session.signOut()

    expect(session.readSession()).toBeNull()
    expect(mocks.secret).toBeNull()
  })
})

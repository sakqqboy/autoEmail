import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/main/network-monitor/connection-policy', async importOriginal => ({ ...await importOriginal<object>(), officeConnectionsSuspended: () => false }))
const scope = vi.hoisted(() => ({ session: null as null | { user: { id: string }; signedInAt: string }, get: vi.fn(), set: vi.fn(), run: vi.fn() }))
vi.mock('../src/main/auth/session', () => ({ readSession: () => scope.session, requireSignedIn: () => { if (!scope.session) throw new Error('Sign in first.'); return scope.session } }))
vi.mock('../src/main/api/tcf-asset', () => ({ readOfficeVpnProvisioning: async () => ({ credential: 'fixture-password', psk: 'fixture-ipsec-key' }) }))
vi.mock('../src/main/config/store', () => ({ getSecret: scope.get, setSecret: scope.set }))
vi.mock('../src/main/network-monitor/office-vpn', () => ({ runOfficeVpn: scope.run }))
import { profileVpnAction } from '../src/main/network-monitor/profile-vpn'
import { vpnUsername } from '../src/shared/profileVpn'

beforeEach(() => {
  vi.resetAllMocks()
  scope.session = { user: { id: 'employee-a' }, signedInAt: '2026-11-07T00:00:00Z' }
  scope.get.mockResolvedValue(null)
  scope.set.mockResolvedValue(undefined)
  scope.run.mockImplementation(async action => ({ ok: true, action, profile: 'TCF VPN', connected: action === 'connect' }))
})
afterEach(() => vi.useRealTimers())
describe('personal VPN setup and connection', () => {
  it('reads status without configuring or connecting and scopes usernames to the app account', async () => {
    const result = await profileVpnAction('status')
    expect(result.username).toBe('')
    expect(scope.get).toHaveBeenCalledWith('profile-vpn-username:employee-a')
    expect(scope.run).toHaveBeenCalledExactlyOnceWith('status', undefined, expect.any(AbortSignal), undefined)
    expect(scope.set).not.toHaveBeenCalled()
  })
  it('requires sign-in before any native operation', async () => {
    scope.session = null
    await expect(profileVpnAction('setup', 'staff')).rejects.toThrow('Sign in first.')
    expect(scope.run).not.toHaveBeenCalled()
  })
  it('sets up first, then requests the native authenticated connect using only a username', async () => {
    await profileVpnAction('connect', ' employee.vpn ')
    expect(scope.run.mock.calls.map(args => args.slice(0, 2))).toEqual([['setup', 'employee.vpn'], ['connect', 'employee.vpn']])
    expect(scope.set).toHaveBeenCalledWith('profile-vpn-username:employee-a', 'employee.vpn')
  })
  it('saves Windows credentials on explicit setup and keeps both secrets out of the renderer response', async () => {
    const result = await profileVpnAction('setup', 'employee.vpn')
    expect(scope.run).toHaveBeenCalledExactlyOnceWith('setup', 'employee.vpn', expect.any(AbortSignal),
      { credential: 'fixture-password', psk: 'fixture-ipsec-key' }, true, false, undefined)
    expect(JSON.stringify(result)).not.toMatch(/fixture-password|fixture-ipsec-key/)
  })
  it('does not dial if setup fails or guess a username from an employee ID', async () => {
    await expect(profileVpnAction('connect')).rejects.toThrow('Enter your VPN username')
    expect(scope.run).not.toHaveBeenCalled()
    scope.run.mockResolvedValue({ ok: false, code: 'PROFILE_MISMATCH' })
    expect((await profileVpnAction('connect', 'staff')).connection.ok).toBe(false)
    expect(scope.run).toHaveBeenCalledTimes(1)
    expect(scope.set).not.toHaveBeenCalled()
  })
  it('preserves the previous username after cancelled or rejected Windows verification', async () => {
    scope.get.mockResolvedValue('saved-user')
    scope.run.mockImplementation(async action => ({ ok: action === 'setup', code: action === 'connect' ? 'WINDOWS_AUTH_CANCELLED' : 'CONFIGURED' }))
    expect((await profileVpnAction('connect', 'new-user')).connection.code).toBe('WINDOWS_AUTH_CANCELLED')
    expect(scope.set).not.toHaveBeenCalled()
  })
  it('serializes mutations and cancels an outstanding helper if the session changes', async () => {
    vi.useFakeTimers()
    let finish!: (value: unknown) => void
    scope.run.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const pending = profileVpnAction('setup', 'staff')
    const assertion = expect(pending).rejects.toThrow('Please sign in again.')
    await Promise.resolve(); await Promise.resolve()
    await expect(profileVpnAction('connect', 'staff')).rejects.toThrow('Another TCF VPN action')
    const signal = scope.run.mock.calls[0][2] as AbortSignal
    scope.session = null
    await vi.advanceTimersByTimeAsync(300)
    expect(signal.aborted).toBe(true)
    finish({ ok: true })
    await assertion
    expect(scope.set).not.toHaveBeenCalled()
  })
  it.each(['', 'x\n-command', 'x"', 'x;whoami', 'a\\b\\c', '\\staff', 'domain\\', 'a'.repeat(257)])('rejects invalid username %j before invoking Windows', async input => {
    expect(() => vpnUsername(input)).toThrow()
    await expect(profileVpnAction('setup', input)).rejects.toThrow()
    expect(scope.run).not.toHaveBeenCalled()
  })
})

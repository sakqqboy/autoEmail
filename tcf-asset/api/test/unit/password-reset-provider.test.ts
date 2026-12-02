import { describe, expect, it, vi } from 'vitest'
import { createThaiDataProvider } from '../../src/modules/provisioning/thaidata.provider.ts'
import { createDirectAdminProvider } from '../../src/modules/provisioning/directadmin.provider.ts'

const thaiOptions = { baseUrl: 'https://mail.example.test/api/v1', serviceId: '101' }
const daOptions = { baseUrl: 'https://mail.example.test:2222', domain: 'example.test', quotaMiB: 0, sendLimit: 2000 }
describe('password reset provider contracts', () => {
  it.each([200, 204])('sets the THAI DATA password and clears the next sign-in change requirement (HTTP %i)', async (status) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }))
    const provider = createThaiDataProvider({ ...thaiOptions, fetch: request })
    expect(await provider.resetPassword!('a@example.test', 'Test-Password42', 'test-token')).toEqual({ kind: 'changed', passwordChangeRequired: false })
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      'https://mail.example.test/api/v1/shared-email/service/101/mailbox/a%40example.test/password',
      'https://mail.example.test/api/v1/shared-email/service/101/mailbox/a%40example.test/must-change-password'
    ])
    expect(JSON.parse(String(request.mock.calls[0]![1]!.body))).toEqual({ password: 'Test-Password42' })
    expect(JSON.parse(String(request.mock.calls[1]![1]!.body))).toEqual({ mustChange: false })
    expect(request.mock.calls[0]![1]!.redirect).toBe('manual')
    expect(request.mock.calls[1]![1]!.method).toBe('POST')
    expect(request.mock.calls[1]![1]!.redirect).toBe('manual')
  })
  it.each(['timeout', 403, 500])('retains password success and warns when clearing the policy fails (%s)', async (failure) => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 204 }))
    if (failure === 'timeout') request.mockRejectedValueOnce(new Error('Timeout'))
    else request.mockResolvedValueOnce(new Response('Test-Password42 test-token', { status: Number(failure) }))
    const outcome = await createThaiDataProvider({ ...thaiOptions, fetch: request }).resetPassword!('a@example.test', 'Test-Password42', 'test-token')
    expect(outcome).toMatchObject({ kind: 'changed', passwordChangeRequired: true, warning: expect.stringContaining('may still be asked to change it') })
    expect(request).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(outcome)).not.toContain('Test-Password42')
    expect(JSON.stringify(outcome)).not.toContain('test-token')
  })
  it('never retries a timeout or returns provider secrets from rejection bodies', async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error('password=Test-Password42 token=test-token'))
    const provider = createThaiDataProvider({ ...thaiOptions, fetch: request })
    const outcome = await provider.resetPassword!('a@example.test', 'Test-Password42', 'test-token')
    expect(outcome.kind).toBe('unknown')
    expect(request).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(outcome)).not.toContain('Test-Password42')
    request.mockResolvedValue(new Response('Test-Password42 test-token', { status: 403 }))
    const rejected = await provider.resetPassword!('a@example.test', 'Test-Password42', 'test-token')
    expect(rejected.kind).toBe('unauthorized')
    expect(JSON.stringify(rejected)).not.toContain('test-token')
  })
  it('preserves the existing DirectAdmin quota and leaves the send limit untouched', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('quota=104857600&total=250'))
      .mockResolvedValueOnce(new Response('error=0&text=Password+changed'))
    const outcome = await createDirectAdminProvider({ ...daOptions, fetch: request }).resetPassword!('A@example.test', 'Test-Password42', 'admin:fake-key')
    expect(outcome).toEqual({ kind: 'changed', passwordChangeRequired: false })
    expect(String(request.mock.calls[0]![0])).toContain('type=quota&domain=example.test&user=A')
    const form = new URLSearchParams(String(request.mock.calls[1]![1]!.body))
    expect(Object.fromEntries(form)).toEqual({ action: 'modify', domain: 'example.test', user: 'A', passwd: 'Test-Password42', passwd2: 'Test-Password42', quota: '104857600' })
  })
  it('does not mutate DirectAdmin when the existing quota is unavailable', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>Sign in</html>'))
    expect((await createDirectAdminProvider({ ...daOptions, fetch: request }).resetPassword!('a@example.test', 'Test-Password42', 'admin:fake-key')).kind).toBe('refused')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('treats an ambiguous DirectAdmin response as unknown without retrying', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('quota=0')).mockRejectedValueOnce(new Error('Timeout'))
    expect((await createDirectAdminProvider({ ...daOptions, fetch: request }).resetPassword!('a@example.test', 'Test-Password42', 'admin:fake-key')).kind).toBe('unknown')
    expect(request).toHaveBeenCalledTimes(2)
  })
})

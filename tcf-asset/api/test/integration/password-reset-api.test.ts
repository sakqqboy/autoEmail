import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
import type { PasswordResetOutcome } from '../../src/modules/provisioning/thaidata.provider.ts'

let server: TestServer
const thaiAddress = 'Alice@tokyoconsultingfirmthailand.com'
const daAddress = 'Bob@iapf-auditfirm.com'
const reset = vi.fn<(address: string, password: string, token: string) => Promise<PasswordResetOutcome>>()
const list = vi.fn(async () => [thaiAddress, daAddress])
const input = (address = thaiAddress) => ({ address, operationId: randomUUID(), mode: 'random' })
beforeAll(async () => {
  await freshDatabase()
  server = await startServer({}, { mailboxes: {
    createMailbox: async () => ({ kind: 'created' }), listAddresses: list, resetPassword: reset
  } })
  server.directory.set([
    person({ tcgUserId: 'u-it', employeeCode: 'IT-1', department: 'IT Department' }),
    person({ tcgUserId: 'u-hr', employeeCode: 'HR-1', department: 'HR Department' })
  ])
  for (const token of ['t-it', 't-hr']) await server.call('/auth/me', { token })
  expect((await server.call('/configuration-reminders/directadmin-credential', { token: 't-it', method: 'PUT',
    body: { login: 'mail-admin', loginKey: 'test-only-login-key' } })).status).toBe(200)
  const token = `test.${Buffer.from(JSON.stringify({ exp: 4_102_531_200 })).toString('base64url')}.signature`
  expect((await server.call('/configuration-reminders/thaidata-credential', { token: 't-it', method: 'PUT', body: { token } })).status).toBe(200)
})
afterAll(async () => { await server?.close() })

describe('IT email password reset', () => {
  it('requires IT authentication on both endpoints', async () => {
    for (const path of ['check', 'reset']) {
      expect((await server.call(`/email-password-reset/${path}`, { method: 'POST', body: input() })).status).toBe(401)
      expect((await server.call(`/email-password-reset/${path}`, { token: 't-hr', method: 'POST', body: input() })).status).toBe(403)
    }
    expect(reset).not.toHaveBeenCalled()
  })
  it('detects both providers, verifies the real mailbox list and preserves canonical address casing', async () => {
    for (const [address, providerName] of [[thaiAddress, 'THAI DATA'], [daAddress, 'DirectAdmin']]) {
      const response = await server.call('/email-password-reset/check', { token: 't-it', method: 'POST', body: { address: address!.toLowerCase() } })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.body.data).toMatchObject({ address, providerName })
    }
    for (const [address, status] of [['a@gmail.com', 400], ['missing@iapf-auditfirm.com', 404]]) {
      expect((await server.call('/email-password-reset/check', { token: 't-it', method: 'POST', body: { address } })).status).toBe(status)
    }
  })
  it('generates a password once and does not persist or replay it', async () => {
    reset.mockResolvedValue({ kind: 'changed', passwordChangeRequired: false })
    const body = input()
    const response = await server.call('/email-password-reset/reset', { token: 't-it', method: 'POST', body })
    expect(response.status).toBe(200)
    const result = response.body.data as { kind: string; password: string }
    expect(result).toMatchObject({ kind: 'changed', passwordChangeRequired: false, providerName: 'THAI DATA' })
    expect(result.password).toHaveLength(16)
    expect(reset).toHaveBeenLastCalledWith(thaiAddress, result.password, expect.any(String))
    expect(response.headers.get('cache-control')).toBe('no-store')
    const previousCalls = reset.mock.calls.length
    expect((await server.call('/email-password-reset/reset', { token: 't-it', method: 'POST', body })).status).toBe(409)
    expect(reset).toHaveBeenCalledTimes(previousCalls)
    const records = await server.db.query('SELECT row_to_json(r) AS data FROM email_password_resets r')
    const audit = await server.db.query("SELECT row_to_json(a) AS data FROM audit_logs a WHERE entity = 'email_password_reset'")
    expect(JSON.stringify({ records, audit })).not.toContain(result.password)
    expect(JSON.stringify(records)).toContain('CHANGED')
  })
  it.each([[thaiAddress, 'THAI DATA'], [daAddress, 'DirectAdmin']])('validates manual passwords and uses the exact password for %s', async (address, providerName) => {
    const calls = reset.mock.calls.length
    expect((await server.call('/email-password-reset/reset', { token: 't-it', method: 'POST', body: { ...input(), mode: 'manual', password: 'short' } })).status).toBe(400)
    expect(reset).toHaveBeenCalledTimes(calls)
    const response = await server.call('/email-password-reset/reset', { token: 't-it', method: 'POST', body: { ...input(address), mode: 'manual', password: 'Manual-Test42!' } })
    expect(response.body.data).toMatchObject({ kind: 'changed', password: 'Manual-Test42!', passwordChangeRequired: false, providerName })
    expect(reset).toHaveBeenLastCalledWith(address, 'Manual-Test42!', providerName === 'DirectAdmin' ? 'mail-admin:test-only-login-key' : expect.any(String))
  })
  it('does not reset twice concurrently and returns uncertainty without leaking a password', async () => {
    let release!: (value: PasswordResetOutcome) => void
    reset.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const first = server.call('/email-password-reset/reset', { token: 't-it', method: 'POST', body: input() })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect((await server.call('/email-password-reset/reset', { token: 't-it', method: 'POST', body: input() })).status).toBe(409)
    release({ kind: 'unknown', message: 'The provider result is unknown.' })
    const response = await first
    expect(response.body.data).toMatchObject({ kind: 'unknown' })
    expect(response.body.data).not.toHaveProperty('password')
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
import { createSecretVault } from '../../src/common/secret-vault.ts'

let server: TestServer
let expiringId = 0
let renewalLogin: { email: string; password: string; deviceToken: string | null } | null = null
let renewalNeedsVerification = false
let renewalConfirmation: { referenceCode: string; code: string } | null = null
let rejectOldMailboxToken = false
let mailboxAttempts: string[] = []
const renewedProviderToken = `new.${Buffer.from(JSON.stringify({ exp: 4_102_531_200 })).toString('base64url')}.token`

beforeAll(async () => {
  await freshDatabase()
  server = await startServer({}, {
    mailboxes: {
      async listAddresses() { return [] },
      async createMailbox(_input, token) {
        mailboxAttempts.push(token)
        return rejectOldMailboxToken && token !== renewedProviderToken
          ? { kind: 'unauthorized', message: 'Provider rejected the token.' }
          : { kind: 'created' }
      }
    },
    thaiDataLogin: {
      async begin(email, password, deviceToken) {
        renewalLogin = { email, password, deviceToken: deviceToken ?? null }
        if (renewalNeedsVerification) {
          return { status: 'verification_required' as const, referenceCode: 'provider-reference' }
        }
        return {
          status: 'authenticated' as const,
          accessToken: renewedProviderToken,
          deviceToken: null,
          deviceTokenExpiresAt: null
        }
      },
      async confirm(referenceCode, code) {
        renewalConfirmation = { referenceCode, code }
        return {
          status: 'authenticated' as const,
          accessToken: renewedProviderToken,
          deviceToken: 'trusted-device-for-test',
          deviceTokenExpiresAt: '2099-12-31T00:00:00.000Z'
        }
      }
    }
  })
  server.directory.set([
    person({ tcgUserId: 'u-it-one', employeeCode: 'IT-1', displayName: 'Ittipat One', department: 'IT Department' }),
    person({ tcgUserId: 'u-it-two', employeeCode: 'IT-2', displayName: 'Ittipat Two', department: 'IT Department' }),
    person({ tcgUserId: 'u-hr-one', employeeCode: 'HR-1', displayName: 'Hana HR', department: 'HR Department' })
  ], 'u-it-one')
  for (const token of ['t-it-one', 't-it-two', 't-hr-one']) await server.call('/auth/me', { token })
})

afterAll(async () => { await server?.close() })

describe('IT managed configuration', () => {
  it('derives the notification date as exactly one day before expiry', async () => {
    const created = await server.call('/configuration-reminders', {
      token: 't-it-one', method: 'POST', body: {
        kind: 'EXPIRING',
        programName: 'Email for New Employee',
        configurationName: 'Provider Login Key',
        expiresOn: '2099-10-05',
        details: 'Replace the key before the next mailbox run.'
      }
    })
    expect(created.status).toBe(201)
    expect(created.body.data).toMatchObject({
      kind: 'EXPIRING',
      programName: 'Email for New Employee',
      remindOn: '2099-10-04',
      expiresOn: '2099-10-05',
      status: 'ACTIVE',
      isDue: false
    })
    expiringId = (created.body.data as { id: number }).id
  })

  it('shows active expiry work to every IT employee and to nobody else', async () => {
    const otherIt = await server.call('/configuration-reminders/for-me', { token: 't-it-two' })
    expect((otherIt.body.data as { configurationName: string }[]).map((row) => row.configurationName))
      .toEqual(['Provider Login Key'])

    const hr = await server.call('/configuration-reminders/for-me', { token: 't-hr-one' })
    expect(hr.status).toBe(403)
    expect((await server.call('/configuration-reminders', { token: 't-hr-one' })).status).toBe(403)
  })

  it('keeps non-expiring configuration viewable and editable without notifying IT', async () => {
    const created = await server.call('/configuration-reminders', {
      token: 't-it-one', method: 'POST', body: {
        kind: 'PERMANENT',
        programName: 'Another Program',
        configurationName: 'Permanent endpoint',
        details: 'No expiry.'
      }
    })
    expect(created.body.data).toMatchObject({ kind: 'PERMANENT', expiresOn: null, remindOn: null, isDue: false })
    const id = (created.body.data as { id: number }).id

    const edited = await server.call(`/configuration-reminders/${id}`, {
      token: 't-it-two', method: 'PUT', body: {
        kind: 'PERMANENT', programName: 'Another Program', configurationName: 'Permanent endpoint URL'
      }
    })
    expect(edited.body.data).toMatchObject({
      configurationName: 'Permanent endpoint URL', updatedBy: { displayName: 'Ittipat Two' }
    })
    expect((await server.call('/configuration-reminders/for-me', { token: 't-it-one' })).body.data)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: expiringId })]))
    expect((await server.call('/configuration-reminders/for-me', { token: 't-it-one' })).body.data)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ id })]))
  })

  it('requires an expiry date for expiring configuration', async () => {
    const response = await server.call('/configuration-reminders', {
      token: 't-it-one', method: 'POST', body: {
        kind: 'EXPIRING', programName: 'Email for New Employee', configurationName: 'Missing date'
      }
    })
    expect(response.status).toBe(400)
    expect(response.body.error?.details?.[0]?.field).toBe('expiresOn')
  })

  it('stores the DirectAdmin key encrypted and never returns it', async () => {
    const saved = await server.call('/configuration-reminders/directadmin-credential', {
      token: 't-it-one', method: 'PUT', body: { login: 'mailadmin', loginKey: 'never-expires-secret' }
    })
    expect(saved.body.data).toMatchObject({ configured: true, login: 'mailadmin' })
    expect(JSON.stringify(saved.body)).not.toContain('never-expires-secret')

    const stored = await server.db.query<{ encrypted_payload: string }>(
      `SELECT encrypted_payload FROM configuration_reminders WHERE configuration_key = 'directadmin-login-key'`
    )
    expect(stored).toHaveLength(1)
    expect(stored[0]!.encrypted_payload).not.toContain('never-expires-secret')
    expect((await server.call('/configuration-reminders/directadmin-credential', { token: 't-hr-one' })).status).toBe(403)

    const tested = await server.call('/configuration-reminders/directadmin-credential/test', {
      token: 't-it-two', method: 'POST'
    })
    expect(tested.body.data).toMatchObject({ connected: true, mailboxCount: 0 })
    expect((await server.call('/configuration-reminders/directadmin-credential/test', {
      token: 't-hr-one', method: 'POST'
    })).status).toBe(403)
  })

  it('stores the THAI DATA token encrypted, derives expiry, and keeps it away from HR', async () => {
    const providerToken = `aaaa.${Buffer.from(JSON.stringify({ exp: 4_102_444_800 })).toString('base64url')}.cccc`
    const saved = await server.call('/configuration-reminders/thaidata-credential', {
      token: 't-it-one', method: 'PUT', body: { token: providerToken }
    })
    expect(saved.status, JSON.stringify(saved.body.error)).toBe(200)
    expect(saved.body.data).toMatchObject({
      configured: true,
      expiresOn: '2100-01-01',
      remindOn: '2099-12-31',
      expired: false
    })
    expect(JSON.stringify(saved.body)).not.toContain(providerToken)

    const stored = await server.db.query<{ encrypted_payload: string; kind: string }>(
      `SELECT encrypted_payload, kind FROM configuration_reminders WHERE configuration_key = 'thaidata-provider-token'`
    )
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ kind: 'EXPIRING' })
    expect(stored[0]!.encrypted_payload).not.toContain(providerToken)
    expect((await server.call('/configuration-reminders/thaidata-credential', { token: 't-hr-one' })).status).toBe(403)

    const tested = await server.call('/configuration-reminders/thaidata-credential/test', {
      token: 't-it-two', method: 'POST'
    })
    expect(tested.body.data).toMatchObject({ connected: true, mailboxCount: 0 })
  })

  it('stores the renewal account encrypted and renews the shared token in one IT action', async () => {
    const renewalPassword = 'provider-password-for-test'
    const savedAccount = await server.call('/configuration-reminders/thaidata-renewal-account', {
      token: 't-it-one', method: 'PUT', body: {
        email: 'mail-admin@example.com', password: renewalPassword
      }
    })
    expect(savedAccount.status, JSON.stringify(savedAccount.body.error)).toBe(200)
    expect(savedAccount.body.data).toMatchObject({ configured: true, email: 'mail-admin@example.com' })
    expect(JSON.stringify(savedAccount.body)).not.toContain(renewalPassword)
    expect((await server.call('/configuration-reminders/thaidata-renewal-account', {
      token: 't-hr-one'
    })).status).toBe(403)

    const storedAccount = await server.db.query<{ encrypted_payload: string }>(
      `SELECT encrypted_payload FROM configuration_reminders WHERE configuration_key = 'thaidata-renewal-account'`
    )
    expect(storedAccount).toHaveLength(1)
    expect(storedAccount[0]!.encrypted_payload).not.toContain(renewalPassword)

    const renewed = await server.call('/configuration-reminders/thaidata-credential/renew', {
      token: 't-it-two', method: 'POST'
    })
    expect(renewed.status, JSON.stringify(renewed.body.error)).toBe(200)
    expect(renewalLogin).toEqual({
      email: 'mail-admin@example.com', password: renewalPassword, deviceToken: null
    })
    expect(renewed.body.data).toMatchObject({
      status: 'connected',
      credential: { configured: true, expiresOn: '2100-01-02', expired: false },
      connection: { connected: true, mailboxCount: 0 }
    })
    expect(JSON.stringify(renewed.body)).not.toContain(renewalPassword)
    expect(JSON.stringify(renewed.body)).not.toContain(renewedProviderToken)

    const storedToken = await server.db.query<{ encrypted_payload: string }>(
      `SELECT encrypted_payload FROM configuration_reminders WHERE configuration_key = 'thaidata-provider-token'`
    )
    expect(storedToken[0]!.encrypted_payload).not.toContain(renewedProviderToken)

    renewalNeedsVerification = true
    const challenged = await server.call('/configuration-reminders/thaidata-credential/renew', {
      token: 't-it-two', method: 'POST'
    })
    expect(challenged.body.data).toMatchObject({
      status: 'verification_required', referenceCode: 'provider-reference'
    })
    const challengeId = (challenged.body.data as { challengeId: string }).challengeId
    expect((await server.call('/configuration-reminders/thaidata-credential/renew/confirm', {
      token: 't-it-two', method: 'POST', body: { challengeId, code: '12' }
    })).status).toBe(400)

    const confirmed = await server.call('/configuration-reminders/thaidata-credential/renew/confirm', {
      token: 't-it-two', method: 'POST', body: { challengeId, code: '123456' }
    })
    expect(confirmed.status, JSON.stringify(confirmed.body.error)).toBe(200)
    expect(confirmed.body.data).toMatchObject({ status: 'connected', connection: { connected: true } })
    expect(renewalConfirmation).toEqual({ referenceCode: 'provider-reference', code: '123456' })
    const storedTrustedDevice = await server.db.query<{ encrypted_payload: string }>(
      `SELECT encrypted_payload FROM configuration_reminders WHERE configuration_key = 'thaidata-renewal-account'`
    )
    expect(storedTrustedDevice[0]!.encrypted_payload).not.toContain('trusted-device-for-test')

    expect((await server.call('/configuration-reminders/thaidata-credential/renew', {
      token: 't-hr-one', method: 'POST'
    })).status).toBe(403)
  })

  it('renews an expired token when HR selects the THAI DATA domain', async () => {
    renewalNeedsVerification = false
    renewalLogin = null
    const vault = createSecretVault(server.config.configurationSecretKeyFile)
    const expiredToken = `old.${Buffer.from(JSON.stringify({ exp: 1_600_000_000 })).toString('base64url')}.token`
    const encryptedPayload = await vault.seal(JSON.stringify({
      token: expiredToken, expiresAt: '2020-09-13T12:26:40.000Z'
    }))
    await server.db.transaction({ userId: null }, async (client) => {
      await client.query(`UPDATE configuration_reminders SET encrypted_payload = $1
        WHERE configuration_key = 'thaidata-provider-token'`, [encryptedPayload])
    })

    const connected = await server.call('/email-provisioning/services/1015571/connection', {
      token: 't-hr-one', method: 'POST', body: {}
    })
    expect(connected.status).toBe(200)
    expect(connected.body.data).toMatchObject({ state: 'READY', ready: true, mailboxCount: 0 })
    expect(renewalLogin).toMatchObject({ email: 'mail-admin@example.com', password: 'provider-password-for-test' })
    expect(JSON.stringify(connected.body)).not.toContain(renewedProviderToken)
    const status = await server.call('/configuration-reminders/thaidata-credential', { token: 't-it-one' })
    expect(status.body.data).toMatchObject({ expired: false, expiresOn: '2100-01-02' })
  })

  it('reuses a current token when HR prepares the domain without signing in again', async () => {
    renewalLogin = null
    const connected = await server.call('/email-provisioning/services/1015571/connection', {
      token: 't-hr-one', method: 'POST', body: {}
    })
    expect(connected.body.data).toMatchObject({ state: 'READY', ready: true })
    expect(renewalLogin).toBeNull()
    expect(JSON.stringify(connected.body)).not.toContain(renewedProviderToken)
  })

  it('renews and retries once if the provider rejects a token during an HR batch', async () => {
    const oldToken = `old.${Buffer.from(JSON.stringify({ exp: 4_102_444_800 })).toString('base64url')}.token`
    const saved = await server.call('/configuration-reminders/thaidata-credential', {
      token: 't-it-one', method: 'PUT', body: { token: oldToken }
    })
    expect(saved.status).toBe(200)
    rejectOldMailboxToken = true
    mailboxAttempts = []
    const created = await server.call('/email-provisioning/requests', {
      token: 't-hr-one', method: 'POST', body: {
        serviceId: '1015571', items: [{ address: 'renewal.test@tokyoconsultingfirmthailand.com', displayName: 'Renewal Test' }]
      }
    })
    expect(created.status).toBe(201)
    const id = (created.body.data as { id: number }).id
    expect((await server.call(`/email-provisioning/requests/${id}/submit`, {
      token: 't-hr-one', method: 'POST'
    })).status).toBe(200)
    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr-one', method: 'POST', body: {}
    })
    expect(run.status, JSON.stringify(run.body.error)).toBe(200)
    expect(run.body.data).toMatchObject({ request: { status: 'COMPLETED' } })
    expect(mailboxAttempts).toEqual([oldToken, renewedProviderToken])
    rejectOldMailboxToken = false
  })

  it('stops safely when automatic renewal requires email verification', async () => {
    renewalNeedsVerification = true
    const vault = createSecretVault(server.config.configurationSecretKeyFile)
    const encryptedPayload = await vault.seal(JSON.stringify({
      token: 'old.payload.token', expiresAt: '2020-01-01T00:00:00.000Z'
    }))
    await server.db.transaction({ userId: null }, async (client) => {
      await client.query(`UPDATE configuration_reminders SET encrypted_payload = $1
        WHERE configuration_key = 'thaidata-provider-token'`, [encryptedPayload])
    })
    const connected = await server.call('/email-provisioning/services/1015571/connection', {
      token: 't-hr-one', method: 'POST', body: {}
    })
    expect(connected.body.data).toMatchObject({ state: 'FAILED', ready: false })
    expect(JSON.stringify(connected.body)).not.toContain('provider-reference')
    renewalNeedsVerification = false
  })

  it('marks expiry work complete once and removes it from every IT calendar', async () => {
    const completed = await server.call(`/configuration-reminders/${expiringId}`, {
      token: 't-it-two', method: 'PATCH', body: { status: 'COMPLETED' }
    })
    expect(completed.body.data).toMatchObject({ status: 'COMPLETED', completedBy: { displayName: 'Ittipat Two' } })
    expect((await server.call('/configuration-reminders/for-me', { token: 't-it-one' })).body.data)
      .not.toEqual(expect.arrayContaining([expect.objectContaining({ id: expiringId })]))
    expect((await server.call(`/configuration-reminders/${expiringId}`, {
      token: 't-it-one', method: 'PATCH', body: { status: 'COMPLETED' }
    })).status).toBe(409)
  })
})

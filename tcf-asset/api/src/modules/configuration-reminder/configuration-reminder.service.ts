import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { randomUUID } from 'node:crypto'
import { isAdmin } from '../../auth/guard.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext } from '../../common/context.ts'
import type { SecretVault } from '../../common/secret-vault.ts'
import type { Database } from '../../db/pool.ts'
import type { MailboxProvider } from '../provisioning/thaidata.provider.ts'
import type { ThaiDataAuthenticatedLogin, ThaiDataLogin } from '../provisioning/thaidata-login.ts'
import { cleanToken, minutesLeft, tokenExpiresAt } from '../provisioning/token.ts'
import * as repository from './configuration-reminder.repository.ts'

export interface ConfigurationInput {
  kind: repository.ConfigurationKind
  programName: string
  configurationName: string
  expiresOn?: string | null
  details?: string | null
}

export interface DirectAdminCredentialStatus {
  configured: boolean
  login: string | null
  loginKeyHint: string | null
  updatedAt: string | null
  updatedBy: repository.PersonRef | null
}

export interface DirectAdminConnectionResult {
  connected: boolean
  mailboxCount: number | null
  checkedAt: string
  message: string
}

export interface ThaiDataCredentialStatus {
  configured: boolean
  tokenHint: string | null
  expiresAt: string | null
  expiresOn: string | null
  remindOn: string | null
  minutesLeft: number | null
  expired: boolean
  updatedAt: string | null
  updatedBy: repository.PersonRef | null
}

export interface ThaiDataRenewalAccountStatus {
  configured: boolean
  email: string | null
  updatedAt: string | null
  updatedBy: repository.PersonRef | null
}

export interface ThaiDataRenewedResult {
  status: 'connected'
  credential: ThaiDataCredentialStatus
  connection: DirectAdminConnectionResult
}

export interface ThaiDataVerificationRequiredResult {
  status: 'verification_required'
  challengeId: string
  referenceCode: string
  expiresAt: string
}

export type ThaiDataRenewalResult = ThaiDataRenewedResult | ThaiDataVerificationRequiredResult

interface DirectAdminSecret {
  login: string
  loginKey: string
}

interface ThaiDataSecret {
  token: string
  expiresAt: string
}

interface ThaiDataRenewalSecret {
  email: string
  password: string
  deviceToken?: string
  deviceTokenExpiresAt?: string
}

interface ThaiDataRenewalChallenge {
  actorId: number
  referenceCode: string
  renewalUpdatedAt: string
  expiresAt: number
}

const RENEWAL_CHALLENGE_TTL_MS = 10 * 60 * 1000
const thaiDataRenewalChallenges = new Map<string, ThaiDataRenewalChallenge>()

export interface DirectAdminCredentialStore {
  configured(): Promise<boolean>
  token(actorId?: number): Promise<string>
}

export type ThaiDataCredentialStore = DirectAdminCredentialStore

export interface RenewableThaiDataCredentialStore extends ThaiDataCredentialStore {
  /** Retry after the provider rejects a token during a mailbox batch. */
  renew(rejectedToken: string, actorId?: number): Promise<string>
}

function isIt(caller: RequestContext['caller']): boolean {
  return caller.department?.portalDepartment === 'it'
}

function requireIt(context: RequestContext): void {
  if (context.caller.programAccess) return requireProgram(context.caller, 'configuration-reminders', false)
  if (!isIt(context.caller) && !isAdmin(context.caller)) {
    throw ApiError.forbidden('Only the IT department can manage configuration reminders.')
  }
}

export function forMe(context: RequestContext): Promise<repository.ConfigurationReminderRow[]> {
  if (!isIt(context.caller)) return Promise.resolve([])
  return repository.list(context.db, true)
}

export function list(context: RequestContext): Promise<repository.ConfigurationReminderRow[]> {
  requireIt(context)
  return repository.list(context.db)
}

export async function create(
  context: RequestContext,
  input: ConfigurationInput
): Promise<repository.ConfigurationReminderRow> {
  requireIt(context)
  const dates = datesFor(input)
  const id = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.insert(client, {
      kind: input.kind,
      programName: input.programName.trim(),
      configurationName: input.configurationName.trim(),
      ...dates,
      details: input.details?.trim() || null,
      createdBy: context.caller.user.id
    })
  )
  return readBack(context.db, id)
}

export async function update(
  context: RequestContext,
  id: number,
  input: ConfigurationInput
): Promise<repository.ConfigurationReminderRow> {
  requireIt(context)
  const dates = datesFor(input)
  const changed = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.update(client, id, {
      kind: input.kind,
      programName: input.programName.trim(),
      configurationName: input.configurationName.trim(),
      ...dates,
      details: input.details?.trim() || null,
      updatedBy: context.caller.user.id
    })
  )
  if (!changed) {
    const existing = await repository.byId(context.db, id)
    if (!existing) throw ApiError.notFound('That configuration does not exist.')
    throw ApiError.conflict('That configuration cannot be edited here.')
  }
  return readBack(context.db, id)
}

export async function complete(
  context: RequestContext,
  id: number
): Promise<repository.ConfigurationReminderRow> {
  requireIt(context)
  const changed = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.complete(client, id, context.caller.user.id)
  )
  if (!changed) {
    const existing = await repository.byId(context.db, id)
    if (!existing) throw ApiError.notFound('That configuration reminder does not exist.')
    throw ApiError.conflict('Only an active expiring configuration can be marked updated.')
  }
  return readBack(context.db, id)
}

export async function directAdminStatus(
  context: RequestContext,
  vault: SecretVault
): Promise<DirectAdminCredentialStatus> {
  requireIt(context)
  const stored = await repository.directAdminCredential(context.db)
  if (!stored) return { configured: false, login: null, loginKeyHint: null, updatedAt: null, updatedBy: null }
  const secret = await decryptDirectAdmin(stored.encryptedPayload, vault)
  return {
    configured: true,
    login: secret.login,
    loginKeyHint: maskKey(secret.loginKey),
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy
  }
}

export async function setDirectAdminCredential(
  context: RequestContext,
  vault: SecretVault,
  input: DirectAdminSecret
): Promise<DirectAdminCredentialStatus> {
  requireIt(context)
  const encryptedPayload = await vault.seal(JSON.stringify({
    login: input.login.trim(),
    loginKey: input.loginKey.trim()
  } satisfies DirectAdminSecret))
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.upsertDirectAdminCredential(client, {
      encryptedPayload,
      actorId: context.caller.user.id
    })
  )
  return directAdminStatus(context, vault)
}

/** The provisioning module receives only this narrow server-side interface. */
export function createDirectAdminCredentialStore(db: Database, vault: SecretVault): DirectAdminCredentialStore {
  return {
    async configured() {
      return Boolean(await repository.directAdminCredential(db))
    },
    async token() {
      const stored = await repository.directAdminCredential(db)
      if (!stored) {
        throw ApiError.conflict(
          'DirectAdmin is not configured. Ask IT to set DirectAdmin and Login Key in Configuration Reminders.'
        )
      }
      const secret = await decryptDirectAdmin(stored.encryptedPayload, vault)
      return `${secret.login}:${secret.loginKey}`
    }
  }
}

export async function thaiDataRenewalAccountStatus(
  context: RequestContext,
  vault: SecretVault
): Promise<ThaiDataRenewalAccountStatus> {
  requireIt(context)
  const stored = await repository.thaiDataRenewalAccount(context.db)
  if (!stored) return { configured: false, email: null, updatedAt: null, updatedBy: null }
  const secret = await decryptThaiDataRenewalAccount(stored.encryptedPayload, vault)
  return {
    configured: true,
    email: secret.email,
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy
  }
}

export async function setThaiDataRenewalAccount(
  context: RequestContext,
  vault: SecretVault,
  input: ThaiDataRenewalSecret
): Promise<ThaiDataRenewalAccountStatus> {
  requireIt(context)
  const encryptedPayload = await vault.seal(JSON.stringify({
    email: input.email.trim(),
    password: input.password
  } satisfies ThaiDataRenewalSecret))
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.upsertThaiDataRenewalAccount(client, {
      encryptedPayload,
      actorId: context.caller.user.id
    })
  )
  return thaiDataRenewalAccountStatus(context, vault)
}

export async function thaiDataStatus(
  context: RequestContext,
  vault: SecretVault
): Promise<ThaiDataCredentialStatus> {
  requireIt(context)
  const stored = await repository.thaiDataCredential(context.db)
  if (!stored) {
    return {
      configured: false, tokenHint: null, expiresAt: null, expiresOn: null, remindOn: null,
      minutesLeft: null, expired: false, updatedAt: null, updatedBy: null
    }
  }
  const secret = await decryptThaiData(stored.encryptedPayload, vault)
  const remaining = minutesLeft(secret.token)
  return {
    configured: true,
    tokenHint: maskKey(secret.token),
    expiresAt: secret.expiresAt,
    expiresOn: stored.expiresOn,
    remindOn: stored.remindOn,
    minutesLeft: remaining,
    expired: remaining !== null && remaining <= 0,
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy
  }
}

export async function setThaiDataCredential(
  context: RequestContext,
  vault: SecretVault,
  input: { token: string }
): Promise<ThaiDataCredentialStatus> {
  requireIt(context)
  const token = cleanToken(input.token)
  const expiresAt = tokenExpiresAt(token)
  if (!expiresAt) {
    throw ApiError.validation('That token does not contain a readable expiry date.', [
      { field: 'token', message: 'Paste the complete provider token.' }
    ])
  }
  if (expiresAt.valueOf() <= Date.now()) {
    throw ApiError.validation('That provider token has already expired.', [
      { field: 'token', message: 'Sign in to the mail provider and copy a current token.' }
    ])
  }
  const expiresOn = bangkokCalendarDate(expiresAt)
  const encryptedPayload = await vault.seal(JSON.stringify({
    token,
    expiresAt: expiresAt.toISOString()
  } satisfies ThaiDataSecret))
  await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.upsertThaiDataCredential(client, {
      encryptedPayload,
      expiresOn,
      remindOn: previousCalendarDay(expiresOn),
      actorId: context.caller.user.id
    })
  )
  return thaiDataStatus(context, vault)
}

/**
 * One attended IT action: sign in with the separately encrypted renewal
 * account, prove the returned token can read this service, and only then
 * replace the shared provider token.
 */
export async function renewThaiDataCredential(
  context: RequestContext,
  vault: SecretVault,
  login: ThaiDataLogin,
  provider: MailboxProvider
): Promise<ThaiDataRenewalResult> {
  requireIt(context)
  const stored = await repository.thaiDataRenewalAccount(context.db)
  if (!stored) {
    throw ApiError.conflict(
      'Set the encrypted THAI DATA renewal account before using one-click renewal.'
    )
  }
  const account = await decryptThaiDataRenewalAccount(stored.encryptedPayload, vault)
  const deviceToken = account.deviceToken && (
    !account.deviceTokenExpiresAt || Date.parse(account.deviceTokenExpiresAt) > Date.now()
  ) ? account.deviceToken : null
  const result = await login.begin(account.email, account.password, deviceToken)
  if (result.status === 'verification_required') {
    removeExpiredThaiDataRenewalChallenges()
    const challengeId = randomUUID()
    const expiresAt = Date.now() + RENEWAL_CHALLENGE_TTL_MS
    thaiDataRenewalChallenges.set(challengeId, {
      actorId: context.caller.user.id,
      referenceCode: result.referenceCode,
      renewalUpdatedAt: stored.updatedAt,
      expiresAt
    })
    return {
      status: 'verification_required',
      challengeId,
      referenceCode: result.referenceCode,
      expiresAt: new Date(expiresAt).toISOString()
    }
  }
  return finishThaiDataRenewal(context, vault, provider, result, account)
}

/** Completes the provider's official email-OTP challenge without opening the portal. */
export async function confirmThaiDataRenewal(
  context: RequestContext,
  vault: SecretVault,
  login: ThaiDataLogin,
  provider: MailboxProvider,
  input: { challengeId: string; code: string }
): Promise<ThaiDataRenewedResult> {
  requireIt(context)
  removeExpiredThaiDataRenewalChallenges()
  const challenge = thaiDataRenewalChallenges.get(input.challengeId)
  if (!challenge || challenge.actorId !== context.caller.user.id) {
    throw ApiError.conflict('That THAI DATA verification request has expired. Press renew to request a new code.')
  }
  const stored = await repository.thaiDataRenewalAccount(context.db)
  if (!stored || stored.updatedAt !== challenge.renewalUpdatedAt) {
    thaiDataRenewalChallenges.delete(input.challengeId)
    throw ApiError.conflict('The renewal account changed. Press renew to request a new verification code.')
  }
  const account = await decryptThaiDataRenewalAccount(stored.encryptedPayload, vault)
  const result = await login.confirm(challenge.referenceCode, input.code)
  const renewed = await finishThaiDataRenewal(context, vault, provider, result, account)
  thaiDataRenewalChallenges.delete(input.challengeId)
  return renewed
}

async function finishThaiDataRenewal(
  context: RequestContext,
  vault: SecretVault,
  provider: MailboxProvider,
  login: ThaiDataAuthenticatedLogin,
  account: ThaiDataRenewalSecret
): Promise<ThaiDataRenewedResult> {
  const token = cleanToken(login.accessToken)
  const addresses = await provider.listAddresses(token)
  if (addresses === null) {
    throw ApiError.conflict(
      'THAI DATA signed in but did not accept the new token for this mail service. Use the manual token option.'
    )
  }
  const credential = await setThaiDataCredential(context, vault, { token })
  if (login.deviceToken) {
    const encryptedPayload = await vault.seal(JSON.stringify({
      email: account.email,
      password: account.password,
      deviceToken: login.deviceToken,
      ...(login.deviceTokenExpiresAt ? { deviceTokenExpiresAt: login.deviceTokenExpiresAt } : {})
    } satisfies ThaiDataRenewalSecret))
    await context.db.transaction(
      { ...context.audit, userId: context.caller.user.id },
      (client) => repository.upsertThaiDataRenewalAccount(client, {
        encryptedPayload,
        actorId: context.caller.user.id
      })
    )
  }
  return {
    status: 'connected',
    credential,
    connection: {
      connected: true,
      mailboxCount: addresses.length,
      checkedAt: new Date().toISOString(),
      message: `Connected to THAI DATA. ${addresses.length} mailbox${addresses.length === 1 ? '' : 'es'} can be read.`
    }
  }
}

function removeExpiredThaiDataRenewalChallenges(): void {
  const now = Date.now()
  for (const [id, challenge] of thaiDataRenewalChallenges) {
    if (challenge.expiresAt <= now) thaiDataRenewalChallenges.delete(id)
  }
}

/** Resolves the IT-managed provider token without exposing it to HR or the renderer. */
export function createThaiDataCredentialStore(
  db: Database,
  vault: SecretVault,
  login: ThaiDataLogin,
  provider: MailboxProvider
): RenewableThaiDataCredentialStore {
  let renewalInFlight: Promise<string> | null = null

  async function currentToken(): Promise<string | null> {
    const stored = await repository.thaiDataCredential(db)
    if (!stored) return null
    const secret = await decryptThaiData(stored.encryptedPayload, vault)
    return Date.parse(secret.expiresAt) > Date.now() ? secret.token : null
  }

  async function renew(rejectedToken?: string, actorId?: number): Promise<string> {
    if (renewalInFlight) return renewalInFlight
    renewalInFlight = (async () => {
      // Another request may have renewed the shared credential already.
      const current = await currentToken()
      if (current && (!rejectedToken || current !== rejectedToken)) return current
      const stored = await repository.thaiDataRenewalAccount(db)
      if (!stored) {
        throw ApiError.conflict('THAI DATA token renewal is not configured. Contact IT.')
      }
      const account = await decryptThaiDataRenewalAccount(stored.encryptedPayload, vault)
      const deviceToken = account.deviceToken && (
        !account.deviceTokenExpiresAt || Date.parse(account.deviceTokenExpiresAt) > Date.now()
      ) ? account.deviceToken : null
      const result = await login.begin(account.email, account.password, deviceToken)
      if (result.status === 'verification_required') {
        throw ApiError.conflict('THAI DATA requires email verification. Contact IT to complete token renewal.')
      }
      const token = cleanToken(result.accessToken)
      const expiresAt = tokenExpiresAt(token)
      if (!expiresAt || expiresAt.valueOf() <= Date.now()) {
        throw ApiError.conflict('THAI DATA returned an invalid token. Contact IT.')
      }
      if (await provider.listAddresses(token) === null) {
        throw ApiError.conflict('THAI DATA did not accept the renewed token. Contact IT.')
      }
      const expiresOn = bangkokCalendarDate(expiresAt)
      const encryptedPayload = await vault.seal(JSON.stringify({
        token, expiresAt: expiresAt.toISOString()
      } satisfies ThaiDataSecret))
      // Attribute the automatic update to the HR user who requested it.
      // The original IT account owner is used for callers without a user context.
      const renewalActorId = actorId ?? stored.updatedBy.id
      await db.transaction({ userId: renewalActorId }, (client) =>
        repository.upsertThaiDataCredential(client, {
          encryptedPayload, expiresOn, remindOn: previousCalendarDay(expiresOn),
          actorId: renewalActorId
        })
      )
      if (result.deviceToken) {
        const accountPayload = await vault.seal(JSON.stringify({
          email: account.email,
          password: account.password,
          deviceToken: result.deviceToken,
          ...(result.deviceTokenExpiresAt ? { deviceTokenExpiresAt: result.deviceTokenExpiresAt } : {})
        } satisfies ThaiDataRenewalSecret))
        await db.transaction({ userId: renewalActorId }, (client) =>
          repository.upsertThaiDataRenewalAccount(client, {
            encryptedPayload: accountPayload, actorId: renewalActorId
          })
        )
      }
      return token
    })()
    try {
      return await renewalInFlight
    } finally {
      renewalInFlight = null
    }
  }

  return {
    async configured() {
      return Boolean(await currentToken() || await repository.thaiDataRenewalAccount(db))
    },
    async token(actorId) {
      return await currentToken() ?? renew(undefined, actorId)
    },
    renew
  }
}

/** Read-only provider check: lists mailboxes and returns only the count. */
export async function testDirectAdminConnection(
  context: RequestContext,
  credentials: DirectAdminCredentialStore,
  provider: MailboxProvider
): Promise<DirectAdminConnectionResult> {
  requireIt(context)
  const addresses = await provider.listAddresses(await credentials.token())
  const checkedAt = new Date().toISOString()
  if (addresses === null) {
    return {
      connected: false,
      mailboxCount: null,
      checkedAt,
      message: 'DirectAdmin did not accept the connection. Check the login, Login Key, CMD_API_POP permission, and server availability.'
    }
  }
  return {
    connected: true,
    mailboxCount: addresses.length,
    checkedAt,
    message: `Connected to DirectAdmin. ${addresses.length} mailbox${addresses.length === 1 ? '' : 'es'} can be read.`
  }
}

/** Read-only THAI DATA check: lists mailboxes and returns only the count. */
export async function testThaiDataConnection(
  context: RequestContext,
  credentials: ThaiDataCredentialStore,
  provider: MailboxProvider
): Promise<DirectAdminConnectionResult> {
  requireIt(context)
  const addresses = await provider.listAddresses(await credentials.token())
  const checkedAt = new Date().toISOString()
  if (addresses === null) {
    return {
      connected: false,
      mailboxCount: null,
      checkedAt,
      message: 'THAI DATA did not accept the connection. Check that the saved token is current and try again.'
    }
  }
  return {
    connected: true,
    mailboxCount: addresses.length,
    checkedAt,
    message: `Connected to THAI DATA. ${addresses.length} mailbox${addresses.length === 1 ? '' : 'es'} can be read.`
  }
}

function datesFor(input: ConfigurationInput): { expiresOn: string | null; remindOn: string | null } {
  if (input.kind === 'PERMANENT') return { expiresOn: null, remindOn: null }
  if (!input.expiresOn) {
    throw ApiError.validation('Choose the expiry date.', [{ field: 'expiresOn', message: 'This is required.' }])
  }
  return { expiresOn: input.expiresOn, remindOn: previousCalendarDay(input.expiresOn) }
}

function previousCalendarDay(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`)
  parsed.setUTCDate(parsed.getUTCDate() - 1)
  return parsed.toISOString().slice(0, 10)
}

async function readBack(db: Database, id: number): Promise<repository.ConfigurationReminderRow> {
  const reminder = await repository.byId(db, id)
  if (!reminder) throw ApiError.internal('a configuration was written but could not be read back')
  return reminder
}

async function decryptDirectAdmin(encryptedPayload: string, vault: SecretVault): Promise<DirectAdminSecret> {
  try {
    const parsed = JSON.parse(await vault.open(encryptedPayload)) as Partial<DirectAdminSecret>
    if (!parsed.login?.trim() || !parsed.loginKey?.trim()) throw new Error('missing fields')
    return { login: parsed.login.trim(), loginKey: parsed.loginKey.trim() }
  } catch {
    throw ApiError.internal('the DirectAdmin configuration could not be decrypted; IT must save it again')
  }
}

async function decryptThaiData(encryptedPayload: string, vault: SecretVault): Promise<ThaiDataSecret> {
  try {
    const parsed = JSON.parse(await vault.open(encryptedPayload)) as Partial<ThaiDataSecret>
    if (!parsed.token?.trim() || !parsed.expiresAt || !Number.isFinite(Date.parse(parsed.expiresAt))) {
      throw new Error('missing fields')
    }
    return { token: parsed.token.trim(), expiresAt: parsed.expiresAt }
  } catch {
    throw ApiError.internal('the THAI DATA token could not be decrypted; IT must save it again')
  }
}

async function decryptThaiDataRenewalAccount(
  encryptedPayload: string,
  vault: SecretVault
): Promise<ThaiDataRenewalSecret> {
  try {
    const parsed = JSON.parse(await vault.open(encryptedPayload)) as Partial<ThaiDataRenewalSecret>
    if (!parsed.email?.trim() || !parsed.password) throw new Error('missing fields')
    if (parsed.deviceTokenExpiresAt && !Number.isFinite(Date.parse(parsed.deviceTokenExpiresAt))) {
      throw new Error('invalid device token expiry')
    }
    return {
      email: parsed.email.trim(),
      password: parsed.password,
      ...(parsed.deviceToken?.trim() ? { deviceToken: parsed.deviceToken.trim() } : {}),
      ...(parsed.deviceTokenExpiresAt
        ? { deviceTokenExpiresAt: new Date(parsed.deviceTokenExpiresAt).toISOString() }
        : {})
    }
  } catch {
    throw ApiError.internal('the THAI DATA renewal account could not be decrypted; IT must save it again')
  }
}

function bangkokCalendarDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date)
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

function maskKey(key: string): string {
  const end = key.slice(-4)
  return `${'•'.repeat(Math.max(8, Math.min(12, key.length - 4)))}${end}`
}

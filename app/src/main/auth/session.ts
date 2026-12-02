import type { AuthSession, AuthUser, LoginRequest } from '../../shared/auth'
import { authenticateTcgWorkspace, configuredBaseUrl, readTokenClaims } from '../api/tcg-workspace'
import { getSecret, setSecret } from '../config/store'

interface InternalSession extends AuthSession {
  token: string
  rememberPreference?: boolean
  automatic?: { employeeId: string; password: string; endpoint: string }
}

let currentSession: InternalSession | null = null

let remembered: InternalSession['automatic']
let revision = 0
let renewal: Promise<AuthSession | null> | undefined
let nextAttempt = 0
export const SESSION_DURATION_MS = 12 * 60 * 60 * 1000
const SESSION_SECRET_KEY = 'auth.session'

export async function signIn(request: LoginRequest): Promise<AuthSession> {
  const generation = ++revision
  const endpoint = request.remember ? configuredBaseUrl() : undefined
  const authentication = await authenticateTcgWorkspace(request.employeeId, request.password, endpoint)
  if (generation !== revision) throw new Error('The sign-in request has ended.')
  remembered = endpoint ? {employeeId: request.employeeId.trim(), password: request.password, endpoint} : undefined
  const signedInAt = new Date().toISOString()
  const expiresAt = sessionExpiry(signedInAt, authentication.token)

  currentSession = {
    token: authentication.token,
    rememberPreference: request.remember === true,
    user: authentication.user,
    ...(remembered ? { automatic: remembered } : {}),
    signedInAt,
    expiresAt
  }
  await persistSession(currentSession)
  if (generation !== revision || !currentSession) throw new Error('The sign-in request has ended.')
  return publicSession(currentSession)
}

/** Restores the encrypted, machine-local sign-in before the first window opens. */
export async function restoreSession(): Promise<void> {
  currentSession = null
  remembered = undefined
  const stored = await getSecret(SESSION_SECRET_KEY)
  if (!stored) return

  try {
    const candidate = JSON.parse(stored) as Partial<InternalSession>
    if (!validStoredSession(candidate)) throw new Error('Invalid stored session.')
    const auto = candidate.automatic
    if (auto && auto.endpoint === configuredBaseUrl() && typeof auto.employeeId === 'string' && typeof auto.password === 'string' && auto.password) remembered = auto
    if (auto && !remembered) throw new Error('The saved sign-in belongs to another workspace.')
    currentSession = {
      token: candidate.token,
      rememberPreference: candidate.rememberPreference,
      user: candidate.user,
      signedInAt: candidate.signedInAt,
      // Recalculate this instead of trusting a timestamp from disk. The token
      // may expire sooner, but a remembered sign-in may never exceed 12 hours.
      expiresAt: sessionExpiry(candidate.signedInAt, candidate.token)
    }
    if (currentSession.expiresAt && Date.parse(currentSession.expiresAt) <= Date.now()) {
      currentSession = null
      if (!remembered) await forgetPersistedSession()
    }
  } catch {
    currentSession = null
    await forgetPersistedSession()
  }
}

export function readSession(): AuthSession | null {
  if (currentSession?.expiresAt && Date.parse(currentSession.expiresAt) <= Date.now()) {
    currentSession = null
    if (!remembered) void forgetPersistedSession()
  }
  return currentSession ? publicSession(currentSession) : null
}

/** The provider issues a fresh token. No expired token is ever accepted. */
export async function sessionForStartup(): Promise<AuthSession | null> {
  const active = readSession()
  if (active || !remembered) return active
  if (renewal) return renewal
  if (Date.now() < nextAttempt) return null
  const saved = remembered
  if (saved.endpoint !== configuredBaseUrl()) { await signOut(); return null }
  const attempt = signIn({employeeId: saved.employeeId, password: saved.password, remember: true})
  const generation = revision
  renewal = attempt.catch(async (error: unknown) => {
    if (generation !== revision) return null
    const status = (error as {status?: number})?.status
    if (status === 401 || status === 403) await signOut()
    else nextAttempt = Date.now() + 60_000
    return null
  }).finally(() => { renewal = undefined })
  return renewal
}

/** Enroll an already signed-in Windows profile without interrupting its work. */
export async function rememberCurrentLogin(password: string): Promise<void> {
  const owner = currentSession
  requireSignedIn()
  if (!owner || typeof password !== 'string' || !password || password.length > 4096) throw new Error('Enter your TCG Workspace password.')
  const endpoint = configuredBaseUrl()
  const verified = await authenticateTcgWorkspace(owner.user.employeeId, password, endpoint)
  if (currentSession !== owner || !readSession() || verified.user.id !== owner.user.id) throw new Error('The signed-in account changed.')
  const automatic = { employeeId: owner.user.employeeId, password, endpoint }
  await setSecret(SESSION_SECRET_KEY, JSON.stringify({ ...owner, automatic }))
  if (currentSession === owner) remembered = automatic
}
export function requireAccessToken(): string {
  if (!readSession() || !currentSession) throw new Error('Please sign in to TCF Connect first.')
  return currentSession.token
}

export function requireSignedIn(): AuthSession {
  const session = readSession()
  if (!session) throw new Error('Please sign in to TCF Connect first.')
  return session
}

export async function signOut(): Promise<void> {
  revision++
  remembered = undefined
  nextAttempt = 0
  currentSession = null
  await forgetPersistedSession()
}

function sessionExpiry(signedInAt: string, token: string): string {
  const signedIn = Date.parse(signedInAt)
  const rememberedUntil = signedIn + SESSION_DURATION_MS
  const claims = readTokenClaims(token)
  const tokenExpires = typeof claims.exp === 'number' && Number.isFinite(claims.exp)
    ? claims.exp * 1000
    : Number.POSITIVE_INFINITY
  return new Date(Math.min(rememberedUntil, tokenExpires)).toISOString()
}

async function persistSession(session: InternalSession): Promise<void> {
  try {
    await setSecret(SESSION_SECRET_KEY, JSON.stringify(session))
  } catch {
    // A Windows profile without secure storage may still sign in for this run;
    // it simply cannot be remembered after the process closes.
  }
}

async function forgetPersistedSession(): Promise<void> {
  try {
    await setSecret(SESSION_SECRET_KEY, null)
  } catch {
    // The in-memory session is already gone. A storage failure must not turn
    // Sign out into a visible application error.
  }
}

function validStoredSession(session: Partial<InternalSession>): session is InternalSession {
  return typeof session.token === 'string' && !!session.token.trim() &&
    typeof session.signedInAt === 'string' && Number.isFinite(Date.parse(session.signedInAt)) &&
    validUser(session.user)
}

function validUser(user: unknown): user is AuthUser {
  if (!user || typeof user !== 'object') return false
  const value = user as Partial<AuthUser>
  return typeof value.id === 'string' &&
    typeof value.employeeId === 'string' &&
    typeof value.name === 'string' &&
    (typeof value.username === 'string' || value.username === null) &&
    typeof value.role === 'string' &&
    (typeof value.designation === 'string' || value.designation === null) &&
    (typeof value.email === 'string' || value.email === null) &&
    typeof value.status === 'string' &&
    (typeof value.entityId === 'string' || value.entityId === null)
}

function publicSession(session: InternalSession): AuthSession {
  return {
    user: { ...session.user },
    ...(!remembered && session.rememberPreference === undefined ? {needsAutomaticEnrollment:true} : {}),
    signedInAt: session.signedInAt,
    expiresAt: session.expiresAt
  }
}

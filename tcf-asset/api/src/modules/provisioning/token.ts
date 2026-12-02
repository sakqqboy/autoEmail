/**
 * Where the vendor's Bearer token comes from, and the one decision that
 * follows from it.
 *
 * The design note calls this the provisioning model, and it is the fork the
 * whole module was shaped around:
 *
 *  - **`OPERATOR_TOKEN` — compatibility only.** Older deployments can still
 *    accept a one-call token, but the installed application keeps THAI DATA's
 *    token as encrypted IT-managed configuration instead.
 *
 *  - **`OFFICIAL_KEY` — the server holds a key and opens them itself.** Set
 *    `THAIDATA_API_TOKEN` and HR can run without pasting a token. HR confirmation
 *    remains required; saving a checked batch never provisions automatically. It needs a credential the vendor issues for
 *    machine use, which nobody has confirmed exists, so it is a configuration
 *    switch rather than the built-in behaviour.
 *
 * Nothing else in the module knows which is in force. The service asks for a
 * token, and whether it has to be supplied by the caller is `requiresOperator`.
 *
 * The provider-login account is separately encrypted. The installed server
 * renews an expired stored token when HR uses THAI DATA; IT may also renew it
 * explicitly. Two-factor authentication still needs IT to complete the
 * official challenge.
 */
import { ApiError } from '../../common/errors.ts'

export type TokenStrategy = 'OPERATOR_TOKEN' | 'OFFICIAL_KEY' | 'DIRECTADMIN_LOGIN_KEY'

export interface TokenSource {
  strategy: TokenStrategy
  /** True when the operator must paste a token with the request. */
  requiresOperator: boolean
  /**
   * The token to send to the vendor. Throws the operator's own refusal where
   * one is needed and none was given — never a 500, because a missing token is
   * something the person in front of the screen can fix.
   */
  tokenFor(operatorToken?: string | undefined): string
}

/**
 * A Bearer token as the vendor issues it: three dot-separated base64url
 * sections. Checked here so a paste that picked up the words "Bearer " or a
 * trailing newline is refused with a sentence rather than sent and refused
 * by the vendor with something less helpful.
 */
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

export function cleanToken(raw: string): string {
  return raw.trim().replace(/^Bearer\s+/i, '').trim()
}

export function createTokenSource(officialKey: string | undefined): TokenSource {
  const key = officialKey?.trim()
  if (key) {
    return {
      strategy: 'OFFICIAL_KEY',
      requiresOperator: false,
      tokenFor: () => key
    }
  }
  return {
    strategy: 'OPERATOR_TOKEN',
    requiresOperator: true,
    tokenFor(operatorToken) {
      const token = cleanToken(operatorToken ?? '')
      if (!token) {
        throw ApiError.validation(
          'Paste the mail provider token before creating the mailboxes. It is the token from your signed-in session on the mail portal.',
          [{ field: 'token', message: 'This is required.' }]
        )
      }
      if (!JWT.test(token)) {
        throw ApiError.validation('That does not look like a mail provider token. Copy the whole value, without quotes.', [
          { field: 'token', message: 'Expected three sections separated by dots.' }
        ])
      }
      return token
    }
  }
}

/**
 * Legacy DirectAdmin credential source, kept only for compatibility tests and
 * old callers while installed clients move to STORED_CONFIGURATION.
 *
 * Production does not install this source: IT's encrypted database
 * configuration is resolved by `configuration-reminder.service.ts`, and HR
 * never enters or receives the Login Key.
 */
export function createDirectAdminCredentialSource(
  configuredLogin: string | undefined,
  configuredKey: string | undefined
): TokenSource {
  const login = configuredLogin?.trim()
  const key = configuredKey?.trim()
  if (login && key) {
    return {
      strategy: 'OFFICIAL_KEY',
      requiresOperator: false,
      tokenFor: () => `${login}:${key}`
    }
  }
  return {
    strategy: 'DIRECTADMIN_LOGIN_KEY',
    requiresOperator: true,
    tokenFor(operatorToken) {
      const credential = (operatorToken ?? '').trim()
      const separator = credential.indexOf(':')
      if (separator < 1 || credential.slice(separator + 1).trim() === '') {
        throw ApiError.validation(
          'Paste the DirectAdmin login and restricted Login Key as username:login-key.',
          [{ field: 'token', message: 'Expected username:login-key.' }]
        )
      }
      return credential
    }
  }
}

/**
 * How much of a token's life is left, read from its own `exp` claim.
 *
 * Their tokens last about five hours, and a batch that starts on the last
 * minute of one is a batch that stops halfway. This is read to *warn* — the
 * vendor decides whether a token is still good, and a client-side clock has no
 * standing to refuse one. `null` where the token does not carry a readable
 * expiry, which is not an error either.
 */
export function minutesLeft(token: string, now = Date.now()): number | null {
  const expiresAt = tokenExpiresAt(token)
  return expiresAt ? Math.round((expiresAt.valueOf() - now) / 60_000) : null
}

/** Returns the JWT expiry without ever exposing any other claim. */
export function tokenExpiresAt(token: string): Date | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: unknown }
    if (typeof json.exp !== 'number') return null
    const expiresAt = new Date(json.exp * 1000)
    return Number.isFinite(expiresAt.valueOf()) ? expiresAt : null
  } catch {
    return null
  }
}

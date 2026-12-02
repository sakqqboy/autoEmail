/**
 * Exchanges the encrypted IT-managed THAI DATA renewal account for a fresh
 * provider access token. If the provider requires two-factor authentication,
 * the challenge is completed through TCF Connect and the returned trusted
 * device token can be encrypted with the renewal account for later renewals.
 *
 * Passwords, OTPs, provider challenge references, access tokens and device
 * tokens are never logged or included in an operator-facing error.
 */
import { ApiError } from '../../common/errors.ts'

export interface ThaiDataAuthenticatedLogin {
  status: 'authenticated'
  accessToken: string
  deviceToken: string | null
  deviceTokenExpiresAt: string | null
}

export interface ThaiDataVerificationRequired {
  status: 'verification_required'
  referenceCode: string
}

export type ThaiDataLoginResult = ThaiDataAuthenticatedLogin | ThaiDataVerificationRequired

export interface ThaiDataLogin {
  begin(email: string, password: string, deviceToken?: string | null): Promise<ThaiDataLoginResult>
  confirm(referenceCode: string, code: string): Promise<ThaiDataAuthenticatedLogin>
}

export interface ThaiDataLoginOptions {
  baseUrl: string
  timeoutMs?: number
  fetch?: typeof fetch
}

const DEFAULT_TIMEOUT_MS = 20_000

export function createThaiDataLogin(options: ThaiDataLoginOptions): ThaiDataLogin {
  const request = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const baseUrl = options.baseUrl.replace(/\/+$/, '')

  return {
    async begin(email, password, deviceToken) {
      const payload = await providerRequest(
        request,
        `${baseUrl}/user/login`,
        'POST',
        { email, password, ...(deviceToken ? { deviceToken } : {}) },
        timeoutMs,
        'THAI DATA did not accept the renewal account. Update the saved account and try again.'
      )
      const data = responseData(payload)
      if (typeof data.refcode === 'string' && data.refcode.trim()) {
        return { status: 'verification_required', referenceCode: data.refcode.trim() }
      }
      return authenticated(data)
    },

    async confirm(referenceCode, code) {
      const payload = await providerRequest(
        request,
        `${baseUrl}/user/login/2fa-confirm`,
        'PUT',
        {
          key: code,
          refcode: referenceCode,
          confirmedAt: new Date().toISOString(),
          rememberDevice: true
        },
        timeoutMs,
        'THAI DATA did not accept that verification code. Check the latest code and try again.'
      )
      return authenticated(responseData(payload))
    }
  }
}

async function providerRequest(
  request: typeof fetch,
  url: string,
  method: 'POST' | 'PUT',
  body: Record<string, unknown>,
  timeoutMs: number,
  rejectedMessage: string
): Promise<unknown> {
  let response: Response
  try {
    response = await request(url, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch {
    throw ApiError.conflict('THAI DATA sign-in could not be reached. Try again in a moment.')
  }

  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    throw ApiError.conflict(rejectedMessage)
  }
  return response.json().catch(() => null)
}

function responseData(payload: unknown): Record<string, unknown> {
  const data = (payload as { data?: unknown } | null)?.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw ApiError.conflict('THAI DATA signed in but returned an unexpected response. Try again in a moment.')
  }
  return data as Record<string, unknown>
}

function authenticated(data: Record<string, unknown>): ThaiDataAuthenticatedLogin {
  if (typeof data.accessToken !== 'string' || !data.accessToken.trim()) {
    throw ApiError.conflict('THAI DATA signed in but did not return a usable token. Try again in a moment.')
  }
  return {
    status: 'authenticated',
    accessToken: data.accessToken.trim(),
    deviceToken: typeof data.deviceToken === 'string' && data.deviceToken.trim()
      ? data.deviceToken.trim()
      : null,
    deviceTokenExpiresAt: typeof data.deviceTokenExpiresAt === 'string' &&
      Number.isFinite(Date.parse(data.deviceTokenExpiresAt))
      ? new Date(data.deviceTokenExpiresAt).toISOString()
      : null
  }
}

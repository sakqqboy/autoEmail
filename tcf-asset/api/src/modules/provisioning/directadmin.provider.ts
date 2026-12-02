/**
 * DirectAdmin's Virtual POP API for the IAPF mail domain.
 *
 * DirectAdmin documents `CMD_API_POP` as the user-level endpoint for listing
 * and creating mailboxes.  Authentication is HTTP Basic, but this module does
 * receives `username:login-key` only from the encrypted configuration managed
 * by IT. HR never supplies or sees the restricted key. A DirectAdmin
 * account password must never be used here.  The key should be restricted to
 * `CMD_API_POP`, which is precisely the scope DirectAdmin recommends for mail
 * account automation.
 *
 * Response bodies are used only to classify the answer.  They are never
 * returned or logged: an error page is allowed to echo submitted form fields,
 * including the generated mailbox password and the Login Key.
 */
import type { MailboxInput, MailboxOutcome, MailboxProvider } from './thaidata.provider.ts'
import { pause } from './thaidata.provider.ts'

export interface DirectAdminOptions {
  baseUrl: string
  domain: string
  /** Mailbox quota in MiB. DirectAdmin defines `0` as unlimited. */
  quotaMiB: number
  /** Per-mailbox daily send limit. The supplied create page shows 2,000. */
  sendLimit: number
  attempts?: number
  pauseMs?: number
  timeoutMs?: number
  fetch?: typeof fetch
}

const DEFAULT_ATTEMPTS = 3
const DEFAULT_PAUSE_MS = 400
const DEFAULT_TIMEOUT_MS = 20_000

interface DirectAdminCredential {
  login: string
  key: string
}

/**
 * The UI deliberately carries the credential as one opaque value so the
 * generic provisioning route never grows provider-specific secret fields.
 * Split only once: a Login Key may itself contain a colon.
 */
export function parseDirectAdminCredential(value: string): DirectAdminCredential | null {
  const separator = value.indexOf(':')
  if (separator < 1) return null
  const login = value.slice(0, separator).trim()
  const key = value.slice(separator + 1).trim()
  return login && key ? { login, key } : null
}

export function createDirectAdminProvider(options: DirectAdminOptions): MailboxProvider {
  const request = options.fetch ?? fetch
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const domain = options.domain.trim().toLowerCase()
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/CMD_API_POP`

  const send = async (credentialText: string, init: RequestInit): Promise<Response | null> => {
    const credential = parseDirectAdminCredential(credentialText)
    if (!credential) return null
    return request(endpoint, {
      ...init,
      headers: {
        Accept: 'text/plain',
        Authorization: `Basic ${Buffer.from(`${credential.login}:${credential.key}`, 'utf8').toString('base64')}`,
        ...init.headers
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs)
    })
  }

  return {
    async resetPassword(addressText, password, credential) {
      const address = splitAddress(addressText)
      if (!address || address.domain !== domain) return { kind: 'refused', message: 'This mailbox is not on the configured DirectAdmin domain.' }
      // CMD_API_POP modify requires quota. Read and preserve its byte value;
      // never substitute the quota or send limit used when creating accounts.
      const parsed = parseDirectAdminCredential(credential)
      if (!parsed) return { kind: 'unauthorized', message: 'Configure the DirectAdmin Login Key in Configuration Reminders.' }
      let quota: string | null = null
      try {
        const response = await request(`${endpoint}?${new URLSearchParams({ type: 'quota', domain, user: address.local })}`, {
          headers: { Accept: 'text/plain', Authorization: `Basic ${Buffer.from(`${parsed.login}:${parsed.key}`, 'utf8').toString('base64')}` },
          redirect: 'manual', signal: AbortSignal.timeout(timeoutMs)
        })
        if (response.ok) {
          const fields = new URLSearchParams(await response.text())
          if (fields.get('error') !== '1') quota = fields.get('quota')
        } else void response.body?.cancel().catch(() => {})
      } catch { /* Refuse before mutation when existing settings cannot be preserved. */ }
      if (quota === null || !/^\d+$/.test(quota)) return { kind: 'refused', message: 'The current mailbox quota could not be verified. No password change was sent.' }
      let response: Response | null
      try {
        response = await send(credential, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ action: 'modify', domain, user: address.local, passwd: password, passwd2: password, quota }).toString() })
      } catch { return { kind: 'unknown', message: 'DirectAdmin did not confirm the result. Check the mailbox before starting another reset.' } }
      if (!response || response.status === 401 || response.status === 403 || isLoginRedirect(response)) {
        void response?.body?.cancel().catch(() => {})
        return { kind: 'unauthorized', message: 'DirectAdmin rejected the stored Login Key or its CMD_API_POP permission.' }
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        return { kind: response.status >= 500 ? 'unknown' : 'refused', message: 'DirectAdmin did not confirm the password change. Check the mailbox before trying again.' }
      }
      const body = await response.text().catch(() => '')
      const fields = new URLSearchParams(body)
      if (fields.get('error') === '0') return { kind: 'changed', passwordChangeRequired: false }
      return { kind: fields.get('error') === '1' ? 'refused' : 'unknown', message: 'DirectAdmin did not confirm the password change. Check the mailbox before trying again.' }
    },
    async createMailbox(input, credential) {
      const address = splitAddress(input.address)
      if (!address || address.domain !== domain) {
        return { kind: 'refused', message: `DirectAdmin can only create mailboxes on @${domain}.` }
      }

      const form = new URLSearchParams({
        action: 'create',
        domain,
        user: address.local,
        passwd: input.password,
        passwd2: input.password,
        quota: String(options.quotaMiB),
        limit: String(options.sendLimit)
      })

      let lastUnavailable = 'DirectAdmin did not answer.'
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        let response: Response | null
        try {
          response = await send(credential, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString()
          })
        } catch (error) {
          lastUnavailable = `DirectAdmin could not be reached (${describe(error)}).`
          if (attempt < attempts) {
            await pause(pauseMs * attempt)
            continue
          }
          return { kind: 'unavailable', message: lastUnavailable }
        }

        if (response === null) {
          return { kind: 'unauthorized', message: credentialHelp() }
        }
        if (response.status === 401 || response.status === 403 || isLoginRedirect(response)) {
          void response.body?.cancel().catch(() => {})
          return { kind: 'unauthorized', message: 'DirectAdmin refused that login or Login Key. Check the key and its CMD_API_POP permission.' }
        }
        if (response.status >= 500 || response.status === 429) {
          void response.body?.cancel().catch(() => {})
          lastUnavailable = `DirectAdmin answered HTTP ${response.status}. Check the mail panel before trying again.`
          if (attempt < attempts) {
            await pause(pauseMs * attempt)
            continue
          }
          return { kind: 'unavailable', message: lastUnavailable }
        }
        if (!response.ok) {
          void response.body?.cancel().catch(() => {})
          return { kind: 'refused', message: `DirectAdmin refused the mailbox (HTTP ${response.status}). Check the address and domain policy in the mail panel.` }
        }

        // Keep the body only long enough to distinguish success, duplicate,
        // and refusal. Never copy vendor text into an outcome or a log.
        const body = await response.text().catch(() => '')
        const result = new URLSearchParams(body)
        if (result.get('error') === '0') return { kind: 'created' }
        if (result.get('error') === '1') {
          if (unauthorizedAnswer(body)) {
            return { kind: 'unauthorized', message: 'DirectAdmin refused that login, Login Key, or CMD_API_POP permission.' }
          }
          return duplicateAnswer(body)
            ? { kind: 'duplicate', message: 'That mailbox already exists in DirectAdmin. Check it before handing over access.' }
            : { kind: 'refused', message: 'DirectAdmin refused the mailbox. Check the address, quota, send limit and domain policy in the mail panel.' }
        }
        return { kind: 'unauthorized', message: 'DirectAdmin returned its sign-in page instead of an API answer. Check the login and Login Key.' }
      }
      return { kind: 'unavailable', message: lastUnavailable }
    },

    async listAddresses(credential) {
      let response: Response | null
      try {
        const url = `${endpoint}?${new URLSearchParams({ action: 'list', domain })}`
        const parsed = parseDirectAdminCredential(credential)
        if (!parsed) return null
        response = await request(url, {
          method: 'GET',
          headers: {
            Accept: 'text/plain',
            Authorization: `Basic ${Buffer.from(`${parsed.login}:${parsed.key}`, 'utf8').toString('base64')}`
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs)
        })
      } catch {
        return null
      }
      if (!response.ok || isLoginRedirect(response)) {
        void response.body?.cancel().catch(() => {})
        return null
      }
      const body = await response.text().catch(() => '')
      const result = new URLSearchParams(body)
      if (result.get('error') === '1') return null
      const users = result.getAll('list[]')
      if (users.length === 0 && !body.includes('list%5B%5D=') && !body.includes('list[]=')) {
        // An empty account list is a valid `list[]=` response; HTML or some
        // other page is not evidence that the domain has no mailboxes.
        return null
      }
      return users.filter(Boolean).map((user) => `${user}@${domain}`)
    }
  }
}

function splitAddress(address: string): { local: string; domain: string } | null {
  const at = address.lastIndexOf('@')
  if (at < 1) return null
  return { local: address.slice(0, at), domain: address.slice(at + 1).toLowerCase() }
}

function duplicateAnswer(body: string): boolean {
  const decoded = decodeURIComponent(body.replace(/\+/g, ' ')).toLowerCase()
  return /already[^&]*(?:exist|taken)|(?:exist|taken)[^&]*already/.test(decoded)
}

function unauthorizedAnswer(body: string): boolean {
  const decoded = decodeURIComponent(body.replace(/\+/g, ' ')).toLowerCase()
  return /authenticat|invalid login|login failed|access denied|permission|not allowed to execute|cannot execute/.test(decoded)
}

function isLoginRedirect(response: Response): boolean {
  return response.status >= 300 && response.status < 400
}

function credentialHelp(): string {
  return 'Paste the DirectAdmin login and restricted Login Key as username:login-key.'
}

function describe(error: unknown): string {
  return error instanceof Error ? error.name : String(error)
}

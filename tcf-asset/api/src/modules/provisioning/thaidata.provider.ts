/**
 * The THAI DATA shared-email API, and the only place in this server that talks
 * to it.
 *
 * Everything the vendor can say comes back as one of the outcomes below rather
 * than as a thrown error. That is what lets the service run a batch one person
 * at a time and keep going: a duplicate address is a line to skip, an expired
 * token is a reason to stop the whole run safely, and a 500 from their side is
 * something to try once more. A provider that threw for all of those would make
 * the loop guess which was which from a message string.
 *
 * ── The token ─────────────────────────────────────────────────────────────
 *
 * It is a parameter of every call, never a field of this module. Their JWT is
 * an owner-level credential with about five hours on it. IT maintains it as
 * encrypted server-side configuration; HR never receives it. Nothing here
 * logs it or puts it in an error message.
 *
 * ── What is deliberately not here ─────────────────────────────────────────
 *
 * The provisioning service may retry a rejected token after the encrypted
 * server-side renewal account signs in and proves service access. This provider
 * module still receives only a token and has no access to that account.
 */

export interface MailboxInput {
  address: string
  displayName: string
  password: string
  /** Always true for a mailbox this program opens; the vendor lets it be false. */
  mustChangePassword: boolean
  /** `0` means the server's own default — the customer has no per-person quota. */
  quotaBytes: number
}

export type MailboxOutcome =
  /** The vendor accepted it. The mailbox exists. */
  | { kind: 'created' }
  /** The address is already a mailbox on this service. */
  | { kind: 'duplicate'; message: string }
  /** The vendor refused it for a reason that will not change by trying again. */
  | { kind: 'refused'; message: string }
  /** The token is gone or not entitled. The run stops; nothing else is tried. */
  | { kind: 'unauthorized'; message: string }
  /** Their side is down or unreachable, after the retries below. Try later. */
  | { kind: 'unavailable'; message: string }

export interface MailboxProvider {
  resetPassword?(address: string, password: string, token: string): Promise<PasswordResetOutcome>
  /** Opens one mailbox. One person per call, deliberately — see the service. */
  createMailbox(input: MailboxInput, token: string): Promise<MailboxOutcome>
  /**
   * The addresses that already exist on the service, for the preview's
   * duplicate check. `null` when the vendor could not be asked — the preview
   * then says the check was skipped rather than implying the address is free.
   */
  listAddresses(token: string): Promise<string[] | null>
}

export type PasswordResetOutcome =
  | { kind: 'changed'; passwordChangeRequired: boolean; warning?: string }
  | { kind: 'refused' | 'unauthorized' | 'unknown'; message: string }

export interface ThaiDataOptions {
  baseUrl: string
  serviceId: string
  /** Up to this many attempts for a failure that might be temporary. */
  attempts?: number
  /** Milliseconds between attempts, and between one mailbox and the next. */
  pauseMs?: number
  timeoutMs?: number
  fetch?: typeof fetch
}

const DEFAULT_ATTEMPTS = 3
const DEFAULT_PAUSE_MS = 400
const DEFAULT_TIMEOUT_MS = 20_000

export function createThaiDataProvider(options: ThaiDataOptions): MailboxProvider {
  const request = options.fetch ?? fetch
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS
  const pauseMs = options.pauseMs ?? DEFAULT_PAUSE_MS
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const base = options.baseUrl.replace(/\/+$/, '')
  const mailboxUrl = `${base}/shared-email/service/${encodeURIComponent(options.serviceId)}/mailbox`

  async function send(url: string, token: string, init: RequestInit): Promise<Response> {
    return request(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...init.headers
      },
      signal: AbortSignal.timeout(timeoutMs)
    })
  }

  return {
    async resetPassword(address, password, token) {
      // Contract verified against the provider's public mailbox UI (9 Oct 2026).
      const url = `${mailboxUrl}/${encodeURIComponent(address)}`
      let response: Response
      try { response = await send(`${url}/password`, token, { method: 'POST', body: JSON.stringify({ password }), redirect: 'manual' }) }
      catch { return { kind: 'unknown', message: 'The provider did not confirm the result. Check the mailbox before starting another reset.' } }
      void response.body?.cancel().catch(() => {})
      if (response.status === 401 || response.status === 403) return { kind: 'unauthorized', message: 'THAI DATA rejected the stored credential. Check Configuration Reminders.' }
      if (!response.ok) return { kind: response.status >= 500 ? 'unknown' : 'refused', message: 'THAI DATA did not confirm the password change. Check the mailbox before trying again.' }
      // IT's replacement password is ready to use. Explicitly clear any flag
      // left by mailbox creation or an earlier reset (25 Oct 2026).
      let policyCleared = false
      try {
        const policy = await send(`${url}/must-change-password`, token, { method: 'POST', body: JSON.stringify({ mustChange: false }), redirect: 'manual' })
        policyCleared = policy.ok
        void policy.body?.cancel().catch(() => {})
      } catch { /* The password changed; do not misreport the whole action as failed. */ }
      return { kind: 'changed', passwordChangeRequired: !policyCleared,
        ...(policyCleared ? {} : { warning: 'The password changed, but disabling the password change at next sign-in could not be confirmed. The employee may still be asked to change it. IT should check the mailbox policy in THAI DATA.' }) }
    },
    async createMailbox(input, token) {
      let lastUnavailable = 'The mail provider did not answer.'
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        let response: Response
        try {
          response = await send(mailboxUrl, token, { method: 'POST', body: JSON.stringify(input) })
        } catch (error) {
          // A timeout, a closed socket, a DNS failure. Worth another go, and
          // the address is not in the message: it is already in the row.
          lastUnavailable = `The mail provider could not be reached (${describe(error)}).`
          if (attempt < attempts) {
            await pause(pauseMs * attempt)
            continue
          }
          return { kind: 'unavailable', message: lastUnavailable }
        }

        if (response.ok) return { kind: 'created' }

        // Error bodies may echo the entire submitted payload, including the
        // generated password or owner token. Never persist or return them.
        void response.body?.cancel().catch(() => {})
        if (response.status === 401 || response.status === 403) {
          return {
            kind: 'unauthorized',
            message:
              response.status === 401
                ? 'The mail provider no longer accepts that token. Paste a fresh one and run the rest.'
                : 'The mail provider refused the token permissions. Ask the system administrator to check the service access.'
          }
        }
        if (response.status === 409) {
          return { kind: 'duplicate', message: 'That mailbox already exists. Check it in the mail portal before handing over access.' }
        }
        if (response.status >= 500 || response.status === 429) {
          lastUnavailable = `The mail provider answered HTTP ${response.status}. Try again after checking the mail portal.`
          if (attempt < attempts) {
            await pause(pauseMs * attempt)
            continue
          }
          return { kind: 'unavailable', message: lastUnavailable }
        }
        return { kind: 'refused', message: `The mail provider refused it (HTTP ${response.status}). Check the address and mailbox policy in the mail portal.` }
      }
      return { kind: 'unavailable', message: lastUnavailable }
    },

    async listAddresses(token) {
      const found: string[] = []
      // Their list is paged. 200 a page, and a ceiling on the number of pages
      // so a vendor that always says "there is more" cannot spin here.
      for (let page = 1; page <= 50; page += 1) {
        let response: Response
        try {
          response = await send(`${mailboxUrl}?limit=200&page=${page}`, token, { method: 'GET' })
        } catch {
          return null
        }
        if (!response.ok) return null
        const payload = (await response.json().catch(() => null)) as unknown
        const rows = addressesIn(payload)
        if (rows === null) return null
        found.push(...rows)
        if (rows.length < 200) return found
      }
      // A capped list is not a complete duplicate check.
      return null
    }
  }
}

/**
 * A provider that agrees to everything without sending anything.
 *
 * `PROVISIONING_SIMULATE=true` puts this in place of the real one, which is how
 * the whole path — the form, the review queue, the per-person progress, the
 * notification — can be walked through on a developer's machine without opening
 * a mailbox on somebody's live mail server. It answers `duplicate` for an
 * address it has already been given in the same process, so the skip path can
 * be seen too.
 */
export function createSimulatedProvider(): MailboxProvider {
  const made = new Set<string>()
  return {
    async resetPassword(address) {
      return made.has(address.toLowerCase()) ? { kind: 'changed', passwordChangeRequired: false }
        : { kind: 'refused', message: 'The simulated mailbox does not exist.' }
    },
    async createMailbox(input) {
      const key = input.address.toLowerCase()
      if (made.has(key)) return { kind: 'duplicate', message: 'That mailbox already exists (simulated).' }
      made.add(key)
      return { kind: 'created' }
    },
    async listAddresses() {
      return [...made]
    }
  }
}

/**
 * Their list endpoint's shape is not promised anywhere, so this accepts the
 * three arrangements it has been seen in rather than assuming one. `null` means
 * "this was not a list of mailboxes", which the caller turns into "the check
 * was skipped" — never into "no mailboxes exist".
 */
function addressesIn(payload: unknown): string[] | null {
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { items?: unknown })?.items)
      ? (payload as { items: unknown[] }).items
      : Array.isArray((payload as { data?: unknown })?.data)
        ? (payload as { data: unknown[] }).data
        : Array.isArray((payload as { data?: { items?: unknown } })?.data?.items)
          ? ((payload as { data: { items: unknown[] } }).data.items)
          : null
  if (rows === null) return null
  const addresses: string[] = []
  for (const row of rows) {
    const address = typeof row === 'string' ? row : (row as { address?: unknown; email?: unknown })?.address ?? (row as { email?: unknown })?.email
    if (typeof address !== 'string' || !address.includes('@')) return null
    addresses.push(address)
  }
  return addresses
}

function describe(error: unknown): string {
  return error instanceof Error ? error.name : String(error)
}

export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

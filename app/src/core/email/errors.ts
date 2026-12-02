import type { AppError } from '@shared/types'

/**
 * Turning a mail-server failure into something an HR user can act on.
 *
 * The brief is explicit about this: the operator sees a sentence, and the raw
 * text goes behind "Technical details". `ECONNRESET` tells them nothing;
 * "could not reach the email server" tells them to check the network.
 *
 * Every mapping here is one place, tested on its own, so the sending loop
 * never has to think about wording.
 */

interface Rule {
  /** Node/nodemailer error codes this covers. */
  codes?: string[]
  /** SMTP reply codes, matched on the numeric `responseCode`. */
  responseCodes?: number[]
  /** Matched against the raw message, lower-cased, when no code fits. */
  patterns?: RegExp[]
  message: string
  /** True when trying the same message again might work later. */
  retryable: boolean
}

const RULES: Rule[] = [
  {
    codes: ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ESOCKET', 'EHOSTUNREACH', 'ENETUNREACH'],
    message:
      'Could not reach the email server. Check that you are connected to the company network, then try again.',
    retryable: true
  },
  {
    codes: ['EDNS', 'ENOTFOUND', 'EAI_AGAIN'],
    message:
      'The email server’s address could not be found. Check the server name in Settings.',
    retryable: true
  },
  {
    codes: ['EAUTH'],
    responseCodes: [535, 534, 530],
    message:
      'The email server rejected the sign-in. Check the account and password in Settings.',
    retryable: false
  },
  {
    codes: ['ETLS'],
    patterns: [/certificate/i, /self.signed/i, /tls/i],
    message:
      'The secure connection to the email server could not be established. Check the encryption setting.',
    retryable: false
  },
  {
    responseCodes: [550, 551, 553],
    codes: ['EENVELOPE'],
    message: 'The email server rejected this address — it may no longer exist.',
    retryable: false
  },
  {
    responseCodes: [552, 523],
    patterns: [/message too large/i, /size limit/i],
    message: 'The attendance PDF is too large for the email server to accept.',
    retryable: false
  },
  {
    responseCodes: [421, 450, 451, 452],
    patterns: [/too many/i, /rate limit/i, /try again later/i],
    message:
      'The email server is temporarily refusing new messages. Wait a few minutes, then send the remaining ones.',
    retryable: true
  },
  {
    codes: ['ENOENT'],
    message:
      'The attendance PDF could not be found. It may have been moved or renamed since scanning.',
    retryable: false
  },
  {
    codes: ['EACCES', 'EPERM', 'EBUSY'],
    message:
      'The attendance PDF could not be opened. It may be open in another program — close it and try again.',
    retryable: true
  },
  {
    codes: ['EISDIR'],
    message: 'The attachment is a folder, not a file.',
    retryable: false
  }
]

export interface MailFailure extends AppError {
  retryable: boolean
}

/** What the operator sees when nothing more specific fits. */
const FALLBACK = 'The email could not be sent.'

export function describeMailError(error: unknown): MailFailure {
  const code = codeOf(error)
  const responseCode = responseCodeOf(error)
  const raw = rawTextOf(error)

  for (const rule of RULES) {
    if (code && rule.codes?.includes(code)) return build(rule, raw)
    if (responseCode !== null && rule.responseCodes?.includes(responseCode)) {
      return build(rule, raw)
    }
  }

  // Only fall back to text matching once the codes have had their chance —
  // a message mentioning "tls" is much weaker evidence than ETLS itself.
  for (const rule of RULES) {
    if (rule.patterns?.some((pattern) => pattern.test(raw))) return build(rule, raw)
  }

  return { message: FALLBACK, detail: raw || undefined, retryable: true }
}

function build(rule: Rule, raw: string): MailFailure {
  return { message: rule.message, detail: raw || undefined, retryable: rule.retryable }
}

function codeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code.toUpperCase() : null
}

function responseCodeOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null
  const value = (error as { responseCode?: unknown }).responseCode
  return typeof value === 'number' ? value : null
}

function rawTextOf(error: unknown): string {
  if (error instanceof Error) {
    const code = codeOf(error)
    const response = responseCodeOf(error)
    const parts = [code, response !== null ? String(response) : null, error.message]
    return parts.filter(Boolean).join(' · ')
  }
  if (typeof error === 'string') return error
  return ''
}

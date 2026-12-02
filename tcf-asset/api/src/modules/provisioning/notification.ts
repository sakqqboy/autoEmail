/**
 * The note that goes back to whoever asked for the mailboxes.
 *
 * It is a draft, not a sent message. This server has no mail transport and is
 * not getting one: TCF Connect already owns sending, its mail password is
 * typed into the app's own Settings screen and encrypted there, and a second
 * copy of that arrangement on a server that runs unattended is a worse place
 * to keep it. What comes out of here is text the operator reads, checks and
 * sends from their own mail client.
 *
 * ── The passwords appear exactly once ─────────────────────────────────────
 *
 * `withPasswords` is true only in the answer to the call that created the
 * mailboxes, handed to the operator who ran it. Later notification reads omit
 * passwords. The separate IT computer inbox may retain encrypted initial
 * passwords for computer requests; it is never read by this notification.
 *
 * ── Why it is in English ──────────────────────────────────────────────────
 *
 * Every word in TCF Connect's interface is English, and this text is read on
 * that screen before it is sent. The customer can have a Thai version — an
 * email a tool sends is one of the four places Thai belongs — but it would be
 * a second template chosen on the screen, not this one quietly translated.
 */
import type { ProvisionedMailbox } from './provisioning.service.ts'

export interface NotificationDraft {
  subject: string
  /** Plain text, ready to paste. Hard-wrapped by the reader, not by us. */
  body: string
  /** Whether the one-time passwords are in the body. */
  includesPasswords: boolean
}

export interface NotificationInput {
  requestId: number
  requestedBy: string
  createdBy: string | null
  note: string | null
  mailboxes: ProvisionedMailbox[]
  /** The sign-in page the new employee uses. Shown so nobody has to be asked. */
  webmailUrl: string
  /** Whether the provider enforces a password change at first sign-in. */
  passwordChangeRequired: boolean
  withPasswords: boolean
}

export function buildNotification(input: NotificationInput): NotificationDraft {
  const created = input.mailboxes.filter((mailbox) => mailbox.status === 'CREATED')
  const skipped = input.mailboxes.filter((mailbox) => mailbox.status === 'SKIPPED')
  const failed = input.mailboxes.filter((mailbox) => mailbox.status === 'FAILED')
  const pending = input.mailboxes.filter((mailbox) => mailbox.status === 'PENDING')

  const lines: string[] = []
  lines.push(`Request #${input.requestId}${input.note ? ` — ${input.note}` : ''}`)
  lines.push(`Asked for by ${input.requestedBy}.`)
  if (input.createdBy) lines.push(`Mailboxes opened by ${input.createdBy}.`)
  lines.push('')

  if (created.length > 0) {
    lines.push(created.length === 1 ? 'Mailbox created:' : `Mailboxes created (${created.length}):`)
    for (const mailbox of created) {
      lines.push('')
      lines.push(`  ${mailbox.displayName}`)
      lines.push(`  Address:   ${mailbox.address}`)
      if (input.withPasswords && mailbox.password) {
        lines.push(`  Password:  ${mailbox.password}`)
      }
    }
    lines.push('')
    lines.push(`Sign in at ${input.webmailUrl}.`)
    if (input.withPasswords) {
      lines.push(
        input.passwordChangeRequired
          ? 'Each password is one-time: the mailbox asks for a new one at the first sign-in. Hand it to the employee directly, and do not forward this message further than it needs to go.'
          : 'This is the initial password. Hand it to the employee directly and ask them to change it immediately after the first sign-in. Do not forward this message further than it needs to go.'
      )
    } else {
      lines.push(
        input.passwordChangeRequired
          ? 'The one-time passwords are not included in this copy. If a computer was requested, IT can check the initial password in New Employee Computers. Otherwise, reset the mailbox from the mail portal if the password was lost.'
          : 'The initial passwords are not included in this copy. If a computer was requested, IT can check the initial password in New Employee Computers. Otherwise, reset the mailbox from DirectAdmin if the password was lost.'
      )
    }
    lines.push('')
  }

  if (skipped.length > 0) {
    lines.push(`Already existed, nothing done (${skipped.length}):`)
    for (const mailbox of skipped) lines.push(`  ${mailbox.address} — ${mailbox.error ?? 'already a mailbox'}`)
    lines.push('')
  }

  if (failed.length > 0) {
    lines.push(`Not created (${failed.length}):`)
    for (const mailbox of failed) lines.push(`  ${mailbox.address} — ${mailbox.error ?? 'refused'}`)
    lines.push('')
  }

  if (pending.length > 0) {
    lines.push(`Not attempted yet (${pending.length}):`)
    for (const mailbox of pending) lines.push(`  ${mailbox.address}`)
    lines.push('')
    lines.push('These are still on the request and can be run again without touching the ones above.')
    lines.push('')
  }

  return {
    subject: subjectFor(input.requestId, created.length, failed.length + pending.length),
    body: lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd(),
    includesPasswords: input.withPasswords && created.some((mailbox) => Boolean(mailbox.password))
  }
}

function subjectFor(requestId: number, created: number, outstanding: number): string {
  if (created === 0) return `New employee mailboxes — request #${requestId}: none created`
  const head = created === 1 ? '1 mailbox created' : `${created} mailboxes created`
  return outstanding > 0
    ? `New employee mailboxes — request #${requestId}: ${head}, ${outstanding} outstanding`
    : `New employee mailboxes — request #${requestId}: ${head}`
}

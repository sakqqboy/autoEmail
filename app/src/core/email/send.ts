import type { Employee, RowStatus } from '@shared/types'
import { describeMailError, type MailFailure } from './errors'

/**
 * Sending the run.
 *
 * The rule the brief cares about most is that exactly one email is in flight
 * at any moment. That is not enforced by a queue or a semaphore here — it is
 * true because the loop below is a plain `for…of` with an `await` in it, and
 * there is nothing in this file capable of overlapping. No `Promise.all`, no
 * worker count, no concurrency setting.
 *
 * Everything the loop needs is injected, so the whole thing runs in a unit
 * test with no network, no disk and no Electron.
 *
 * ── Why it is generic ─────────────────────────────────────────────────────
 *
 * Two tools send mail now: Attendance Mail Sender, whose rows carry a matched
 * PDF and a period, and Document Mail Sender, whose rows carry a file matched
 * by name. Their rows have nothing else in common and should not be forced
 * into one shape — but the rule that exactly one message is in flight must
 * exist in exactly one place, or the second tool becomes the one that gets it
 * wrong. So the loop knows only what {@link SendableRow} says, and each tool
 * supplies `isSendable` for its own definition of a row that is ready.
 */

/** All the loop itself needs to know about a row. */
export interface SendableRow {
  employee: Employee
  status: RowStatus | string
}

export interface OutgoingMessage {
  to: string
  subject: string
  html: string
  text: string
  attachmentPath: string
  attachmentName: string
  /** Images referenced by `cid:` from the HTML, such as the logo. */
  inlineImages?: { cid: string; path: string; fileName: string }[]
}

export interface MailTransport {
  send(message: OutgoingMessage): Promise<void>
}

export type SendEvent<TRow> =
  | { type: 'sending'; row: TRow; index: number; total: number }
  | { type: 'sent'; row: TRow; index: number; total: number }
  | { type: 'failed'; row: TRow; index: number; total: number; failure: MailFailure }
  | { type: 'stopped'; sentSoFar: number; remaining: number }

export interface SendDeps<TRow extends SendableRow> {
  transport: MailTransport
  /**
   * Whether this row is genuinely ready to be sent.
   *
   * Supplied rather than checked here because "ready" means something
   * different to each tool — a matched PDF for one, a file matched by name for
   * the other. It is asked again immediately before the transport is touched,
   * belt and braces, because the failure mode is one person's document
   * reaching another.
   */
  isSendable(row: TRow): boolean
  /** Builds the message for one row. Throws if the template cannot be filled. */
  buildMessage(row: TRow): OutgoingMessage
  /**
   * Confirms the PDF is still there and readable, immediately before sending.
   * Files move between the scan and the run; this is the last moment to notice.
   */
  verifyAttachment(path: string): Promise<void>
  /** Pause between messages, so a run of 70 is not treated as a burst. */
  delay(ms: number): Promise<void>
  delayMs: number
  onEvent(event: SendEvent<TRow>): void
  /** Checked between messages so a stop request takes effect promptly. */
  shouldStop(): boolean
}

export interface SendOutcome<TRow> {
  sent: TRow[]
  failed: { row: TRow; failure: MailFailure }[]
  /** Rows never attempted, because the operator stopped the run. */
  skipped: TRow[]
  stopped: boolean
}

export async function sendAll<TRow extends SendableRow>(
  rows: readonly TRow[],
  deps: SendDeps<TRow>
): Promise<SendOutcome<TRow>> {
  const sent: TRow[] = []
  const failed: SendOutcome<TRow>['failed'] = []
  const total = rows.length

  for (let index = 0; index < total; index += 1) {
    const row = rows[index] as TRow

    if (deps.shouldStop()) {
      const skipped = rows.slice(index)
      deps.onEvent({ type: 'stopped', sentSoFar: sent.length, remaining: skipped.length })
      return { sent, failed, skipped: [...skipped], stopped: true }
    }

    deps.onEvent({ type: 'sending', row, index, total })

    const failure = await sendOne(row, deps)

    if (failure) {
      failed.push({ row, failure })
      deps.onEvent({ type: 'failed', row, index, total, failure })
    } else {
      sent.push(row)
      deps.onEvent({ type: 'sent', row, index, total })
    }

    // No pause after the last message — it would only delay the summary.
    if (index < total - 1 && deps.delayMs > 0) {
      await deps.delay(deps.delayMs)
    }
  }

  return { sent, failed, skipped: [], stopped: false }
}

/**
 * One message. Never throws: a failure is a value, because the run continues
 * past it. The brief is explicit — record the reason, move to the next
 * employee, and never retry automatically.
 */
async function sendOne<TRow extends SendableRow>(
  row: TRow,
  deps: SendDeps<TRow>
): Promise<MailFailure | null> {
  // A row without a verified attachment must never reach this function, but
  // checking costs nothing and the failure mode is sending the wrong person's
  // document.
  if (!deps.isSendable(row)) {
    return {
      message: 'This employee was not ready to be sent, so nothing was sent to them.',
      detail: `status was ${row.status}`,
      retryable: false
    }
  }

  let message: OutgoingMessage
  try {
    message = deps.buildMessage(row)
  } catch (error) {
    return describeMailError(error)
  }

  try {
    await deps.verifyAttachment(message.attachmentPath)
  } catch (error) {
    return describeMailError(error)
  }

  try {
    await deps.transport.send(message)
    return null
  } catch (error) {
    return describeMailError(error)
  }
}

/** Only rows that matched cleanly, in the order they will be sent. */
export function toSendQueue<TRow extends SendableRow>(
  rows: readonly TRow[],
  isSendable: (row: TRow) => boolean
): TRow[] {
  return rows.filter(isSendable)
}

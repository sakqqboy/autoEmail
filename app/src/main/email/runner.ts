import { employeeKey, type RunProgress, type RunSummary, type SmtpSettings, type ToolId } from '../../shared/types'
import {
  sendAll,
  toSendQueue,
  type OutgoingMessage,
  type SendableRow
} from '../../core/email/send'
import { createTransporter, toMailTransport, verifyAttachment } from './transport'
import { requireOfficeHost } from '../network-monitor/office-target'

/**
 * Owning a sending run.
 *
 * Three things live here rather than in the interface, deliberately:
 *
 * 1. **The record of who has already been sent.** Keeping it in the main
 *    process means a mistake in the interface cannot cause a duplicate — the
 *    guard is on the side that actually opens the connection. It lasts as long
 *    as the application is open and is never written to disk, which is what
 *    §14 and §15 of the brief ask for together.
 *
 * 2. **The stop flag.** The renderer asks; it does not control the loop.
 *
 * 3. **The fact that only one run happens at a time**, across the whole
 *    application rather than per tool. There is one mail server and one rule
 *    about one message at a time; two tools sending at once would break it
 *    even though neither of them had parallelised anything.
 *
 * ── Why it is keyed by tool ──────────────────────────────────────────────
 *
 * The record of who has been sent is **per tool**, and that is not a detail.
 * An employee who has had their attendance report this morning has not had
 * their payslip. One shared set would silently skip them, and the operator
 * would have no way to tell — the row would simply not appear in the queue.
 */

export type { ToolId }

const TOOLS: readonly ToolId[] = ['attendance', 'documents'] as const

/** Employee IDs successfully sent since the application started, by tool. */
const sentThisSession: Record<ToolId, Set<string>> = {
  attendance: new Set(),
  documents: new Set()
}

/**
 * Whether the operator has saved a record of what each tool sent.
 *
 * With no database, the list of who has been sent lives only in this process.
 * Closing the window loses it, and a second run could then send duplicates —
 * so closing is guarded until either nothing has been sent or a report exists.
 */
const reportSaved: Record<ToolId, boolean> = { attendance: true, documents: true }

let stopRequested = false
let running = false

export class RunError extends Error {
  constructor(
    message: string,
    readonly detail?: string
  ) {
    super(message)
    this.name = 'RunError'
  }
}

export function isRunning(): boolean {
  return running
}

export function alreadySent(tool: ToolId): string[] {
  return [...sentThisSession[tool]]
}

/** True when something has been sent by any tool and no report of it exists. */
export function hasUnsavedRun(): boolean {
  return TOOLS.some((tool) => sentThisSession[tool].size > 0 && !reportSaved[tool])
}

export function markReportSaved(tool: ToolId): void {
  reportSaved[tool] = true
}

/** Asks the current run to stop after the message in flight finishes. */
export function requestStop(): void {
  stopRequested = true
}

/**
 * Clears one tool's session record.
 *
 * Only for starting genuinely fresh — choosing a different employee list, for
 * instance. Never called to "allow a resend".
 */
export function forgetSentThisSession(tool: ToolId): void {
  sentThisSession[tool].clear()
  reportSaved[tool] = true
}

/** Who the message comes from. */
export interface SenderIdentity {
  name: string
  address: string
}

export interface StandaloneAttachment {
  filename: string
  content: Buffer
  contentType: string
}

/**
 * Sends one non-run message while sharing the same global mail lock as both
 * bulk senders. The signature builder uses this for one deliberate delivery;
 * keeping it here means it cannot overlap an attendance or document run.
 */
export async function sendStandaloneEmail(options: {
  from: SenderIdentity
  to: string
  subject: string
  html: string
  text: string
  attachments: StandaloneAttachment[]
  smtp: SmtpSettings
  password: string
}): Promise<void> {
  if (running) throw new RunError('Another email is already being sent. Wait for it to finish.')

  const transporter = createTransporter(options.smtp, options.password)
  running = true
  stopRequested = false

  try {
    await requireOfficeHost(options.smtp.host)
    await transporter.sendMail({
      from: { name: options.from.name, address: options.from.address },
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
      attachments: options.attachments
    })
  } finally {
    running = false
    stopRequested = false
    transporter.close()
  }
}

export interface StartRunOptions<TRow extends SendableRow> {
  tool: ToolId
  /** Rows to send. Anything `isSendable` refuses is refused by the loop too. */
  rows: TRow[]
  isSendable(row: TRow): boolean
  buildMessage(row: TRow): OutgoingMessage
  from: SenderIdentity
  smtp: SmtpSettings
  password: string
  delayMs: number
  onProgress(event: RunProgress): void
}

export async function startRun<TRow extends SendableRow>(
  options: StartRunOptions<TRow>
): Promise<RunSummary> {
  if (running) {
    throw new RunError('A sending run is already in progress.')
  }

  const sent = sentThisSession[options.tool]

  const queue = toSendQueue(options.rows, options.isSendable).filter(
    (row) => !sent.has(employeeKey(row.employee))
  )

  const transporter = createTransporter(options.smtp, options.password)
  const transport = toMailTransport(transporter, options.from)

  running = true
  stopRequested = false
  reportSaved[options.tool] = false
  const startedAt = new Date().toISOString()

  try {
    if (queue.length) await requireOfficeHost(options.smtp.host)
    const outcome = await sendAll(queue, {
      transport,
      isSendable: options.isSendable,
      buildMessage: options.buildMessage,
      verifyAttachment,
      delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      delayMs: options.delayMs,
      shouldStop: () => stopRequested,
      onEvent: (event) => {
        if (event.type === 'stopped') {
          options.onProgress({
            tool: options.tool,
            type: 'stopped',
            sentSoFar: event.sentSoFar,
            remaining: event.remaining
          })
          return
        }

        const key = employeeKey(event.row.employee)

        if (event.type === 'sent') {
          // Recorded the moment it succeeds, so a second run in the same
          // session cannot pick this person up again.
          sent.add(key)
          options.onProgress({
            tool: options.tool,
            type: 'sent',
            employeeKey: key,
            index: event.index,
            total: event.total,
            at: new Date().toISOString()
          })
          return
        }

        if (event.type === 'failed') {
          options.onProgress({
            tool: options.tool,
            type: 'failed',
            employeeKey: key,
            index: event.index,
            total: event.total,
            at: new Date().toISOString(),
            message: event.failure.message,
            detail: event.failure.detail
          })
          return
        }

        options.onProgress({
          tool: options.tool,
          type: 'sending',
          employeeKey: key,
          index: event.index,
          total: event.total
        })
      }
    })

    return {
      sent: outcome.sent.map((row) => employeeKey(row.employee)),
      failed: outcome.failed.map(({ row, failure }) => ({
        employeeKey: employeeKey(row.employee),
        message: failure.message,
        detail: failure.detail
      })),
      skipped: outcome.skipped.map((row) => employeeKey(row.employee)),
      stopped: outcome.stopped,
      startedAt,
      finishedAt: new Date().toISOString()
    }
  } finally {
    running = false
    stopRequested = false
    transporter.close()
  }
}

/**
 * Sends one previously failed employee, on the operator's explicit instruction.
 *
 * Separate from `startRun` because it is a different act: no queue, no
 * progress, one message. It still refuses anybody already sent by this tool.
 */
export async function sendOneAgain<TRow extends SendableRow>(options: {
  tool: ToolId
  row: TRow
  isSendable(row: TRow): boolean
  buildMessage(row: TRow): OutgoingMessage
  from: SenderIdentity
  smtp: SmtpSettings
  password: string
}): Promise<{ sent: boolean; failure?: { message: string; detail?: string } }> {
  if (running) {
    throw new RunError('A sending run is in progress. Wait for it to finish.')
  }

  const sent = sentThisSession[options.tool]

  if (sent.has(employeeKey(options.row.employee))) {
    return {
      sent: false,
      failure: {
        message: 'This employee has already been sent this document in this session.'
      }
    }
  }

  const transporter = createTransporter(options.smtp, options.password)
  running = true
  stopRequested = false

  try {
    await requireOfficeHost(options.smtp.host)
    const outcome = await sendAll([options.row], {
      transport: toMailTransport(transporter, options.from),
      isSendable: options.isSendable,
      buildMessage: options.buildMessage,
      verifyAttachment,
      delay: async () => {},
      delayMs: 0,
      shouldStop: () => false,
      onEvent: () => {}
    })

    if (outcome.sent.length === 1) {
      sent.add(employeeKey(options.row.employee))
      reportSaved[options.tool] = false
      return { sent: true }
    }

    const failure = outcome.failed[0]?.failure
    return {
      sent: false,
      failure: failure
        ? { message: failure.message, detail: failure.detail }
        : { message: 'The email could not be sent.' }
    }
  } finally {
    running = false
    stopRequested = false
    transporter.close()
  }
}

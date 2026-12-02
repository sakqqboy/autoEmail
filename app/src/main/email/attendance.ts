import { join } from 'node:path'
import type { MatchedRow } from '../../shared/types'
import type { OutgoingMessage } from '../../core/email/send'
import { compose } from '../../core/template/compose'
import type { LoadedTemplate } from '../../core/template/load'
import { RunError } from './runner'

/**
 * Attendance Mail Sender's half of a run: what makes one of its rows sendable,
 * and how one of its messages is built.
 *
 * Lifted out of `runner.ts` when the second tool arrived. The runner now owns
 * only what both tools share — the queue, the stop flag, the record of who has
 * been sent — and each tool brings these two functions to it.
 */

/** Only a row with a verified PDF may ever reach the transport. */
export function isAttendanceRowSendable(row: MatchedRow): boolean {
  return row.status === 'READY' && row.pdf !== null
}

export function buildAttendanceMessage(
  row: MatchedRow,
  folder: string,
  template: LoadedTemplate
): OutgoingMessage {
  if (!row.pdf) {
    throw new RunError('This employee has no attendance PDF, so nothing was sent.')
  }

  // The greeting names the recipient, so each message is built per employee.
  const message = compose(template, row.pdf.period, row.employee.fullName, { logoSrc: '' })

  return {
    to: row.employee.email,
    subject: message.subject,
    html: message.html,
    text: message.text,
    attachmentPath: join(folder, row.pdf.fileName),
    attachmentName: row.pdf.fileName
  }
}

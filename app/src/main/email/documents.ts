import { join } from 'node:path'
import type { DocumentMessageDraft, DocumentRow } from '../../shared/documents'
import type { OutgoingMessage } from '../../core/email/send'
import { composeDocument } from '../../core/documents/compose'
import type { LoadedTemplate } from '../../core/template/load'
import { RunError } from './runner'

/**
 * Document Mail Sender's half of a run.
 *
 * The mirror of `attendance.ts`: what makes one of its rows sendable, and how
 * one of its messages is built. Everything after this — the queue, the pause
 * between messages, the record of who has been sent, the refusal to retry — is
 * the runner's, shared with the other tool.
 *
 * No inline images. The attendance message carries the TCG Workspace logo
 * because its body links there; this one has no link to carry.
 */

/** Only a row with a file matched to exactly one person may be sent. */
export function isDocumentRowSendable(row: DocumentRow): boolean {
  return row.status === 'READY' && row.file !== null
}

export function buildDocumentMessage(
  row: DocumentRow,
  folder: string,
  template: LoadedTemplate,
  draft: DocumentMessageDraft
): OutgoingMessage {
  if (!row.file) {
    throw new RunError('This employee has no document matched to them, so nothing was sent.')
  }

  // The greeting names the recipient, so each message is built per employee.
  const message = composeDocument(template, row.employee.fullName, draft)

  return {
    to: row.employee.email,
    subject: message.subject,
    html: message.html,
    text: message.text,
    attachmentPath: join(folder, row.file.fileName),
    attachmentName: row.file.fileName
  }
}

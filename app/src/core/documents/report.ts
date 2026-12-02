import { employeeKey, type RunRowState, type RunSummary } from '@shared/types'
import type { DocumentMatchResult, DocumentRowStatus } from '@shared/documents'
import type { Report, ReportRow } from '../report/build'

/**
 * The record of a Document Mail Sender run.
 *
 * Same `Report` as the attendance one — same columns, same spreadsheet, same
 * CSV with its BOM — differing only in the words `build.ts` was taught to take
 * as arguments. There is one report implementation in this project and there
 * should stay one: it is the only record either tool leaves behind, and a
 * second copy of it is a second thing to get wrong.
 */

/** The wording each matching status gets in the report. */
const MATCH_OUTCOME: Record<DocumentRowStatus, string> = {
  READY: 'Ready',
  MISSING_FILE: 'Not sent — no file matched',
  DUPLICATE_FILE: 'Not sent — more than one file matched',
  AMBIGUOUS_FILE: 'Not sent — the file matched more than one person',
  SENT: 'Sent',
  FAILED: 'Failed'
}

export function buildDocumentReport(input: {
  match: DocumentMatchResult
  runRows: Record<string, RunRowState>
  summary: RunSummary | null
  /** The subject the run went out under. Heads the report. */
  subject: string
  senderName: string
  senderEmail: string
  now?: Date
}): Report {
  const { match, runRows, subject, senderName, senderEmail } = input
  const now = input.now ?? new Date()

  const rows: ReportRow[] = match.rows.map((row) => {
    const state = runRows[employeeKey(row.employee)]

    const outcome =
      state?.status === 'sent'
        ? 'Sent'
        : state?.status === 'failed'
          ? 'Failed'
          : state?.status === 'sending'
            ? 'Interrupted while sending'
            : row.status === 'READY'
              ? 'Ready — not sent'
              : MATCH_OUTCOME[row.status]

    const reason =
      state?.status === 'failed' ? (state.message ?? '') : state ? '' : row.reason

    return {
      employeeId: row.employee.employeeId,
      fullName: row.employee.fullName,
      email: row.employee.email,
      pdfFileName: row.file?.fileName ?? '',
      outcome,
      reason,
      at: state?.at ? new Date(state.at).toLocaleString() : ''
    }
  })

  const sent = rows.filter((r) => r.outcome === 'Sent').length
  const failed = rows.filter((r) => r.outcome === 'Failed').length

  return {
    generatedAt: now,
    title: 'Document report',
    periodLabel: 'Subject',
    period: subject.trim() || 'unknown',
    attachmentHeader: 'Document',
    fileStem: 'document-report',
    senderName,
    senderEmail,
    totals: {
      totalEmployees: match.rows.length,
      matchedPdfs: match.rows.filter((r) => r.file !== null).length,
      sent,
      failed,
      missingPdf: match.counts.MISSING_FILE,
      otherProblems: match.counts.DUPLICATE_FILE + match.counts.AMBIGUOUS_FILE,
      notAttempted: rows.filter((r) => r.outcome === 'Ready — not sent').length
    },
    rows
  }
}

import { employeeKey, type MatchResult, type RowStatus, type RunRowState, type RunSummary } from '@shared/types'

/**
 * Building the report of a run.
 *
 * Pure: it takes what happened and returns rows and totals. Writing them to a
 * file is `main/report/write.ts`, and only ever when the operator asks —
 * nothing is saved automatically.
 */

export interface ReportRow {
  employeeId: string
  fullName: string
  email: string
  pdfFileName: string
  /** What the operator would see on screen, not the enum. */
  outcome: string
  /** The reason it did not go, or why it failed. Empty when it was sent. */
  reason: string
  /** Local time it was sent or failed. Empty when never attempted. */
  at: string
}

export interface ReportTotals {
  totalEmployees: number
  matchedPdfs: number
  sent: number
  failed: number
  missingPdf: number
  otherProblems: number
  notAttempted: number
}

export interface Report {
  generatedAt: Date
  /**
   * What the report is called, on the sheet and at the top of the CSV.
   *
   * The four fields below it exist for the same reason: both HR tools save a
   * report and the columns, the totals, the spreadsheet styling and the CSV
   * encoding are identical, but the words are not. One implementation with
   * four labels beats two implementations that drift.
   */
  title: string
  /** e.g. `Attendance period`, or `Document sent`. */
  periodLabel: string
  period: string
  /** Header of the column naming the attached file. */
  attachmentHeader: string
  /** Start of the suggested file name, before the date. */
  fileStem: string
  senderName: string
  senderEmail: string
  totals: ReportTotals
  rows: ReportRow[]
}

/** The wording each matching status gets in the report. */
const MATCH_OUTCOME: Record<RowStatus, string> = {
  READY: 'Ready',
  MISSING_PDF: 'Not sent — no PDF found',
  INVALID_PDF_FILENAME: 'Not sent — PDF file name unreadable',
  DUPLICATE_PDF: 'Not sent — more than one PDF',
  NAME_MISMATCH: 'Not sent — name does not match the PDF',
  SENT: 'Sent',
  FAILED: 'Failed'
}

export function buildReport(input: {
  match: MatchResult
  runRows: Record<string, RunRowState>
  summary: RunSummary | null
  senderName: string
  senderEmail: string
  now?: Date
}): Report {
  const { match, runRows, summary, senderName, senderEmail } = input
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
      pdfFileName: row.pdf?.fileName ?? '',
      outcome,
      reason,
      at: state?.at ? new Date(state.at).toLocaleString() : ''
    }
  })

  const sent = rows.filter((r) => r.outcome === 'Sent').length
  const failed = rows.filter((r) => r.outcome === 'Failed').length

  return {
    generatedAt: now,
    title: 'Attendance report',
    periodLabel: 'Attendance period',
    period: match.period ? `${match.period.start} to ${match.period.end}` : 'unknown',
    attachmentHeader: 'Attendance PDF',
    fileStem: 'attendance-report',
    senderName,
    senderEmail,
    totals: {
      totalEmployees: match.rows.length,
      matchedPdfs: match.rows.filter((r) => r.pdf !== null).length,
      sent,
      failed,
      missingPdf: match.counts.MISSING_PDF,
      otherProblems:
        match.counts.DUPLICATE_PDF +
        match.counts.NAME_MISMATCH +
        match.counts.INVALID_PDF_FILENAME,
      notAttempted: rows.filter((r) => r.outcome === 'Ready — not sent').length
    },
    rows,
    ...(summary ? {} : {})
  }
}

/** Column order, shared by both the spreadsheet and the CSV. */
export function reportColumns(
  attachmentHeader: string
): { key: keyof ReportRow; header: string; width: number }[] {
  return [
    { key: 'employeeId', header: 'Employee ID', width: 14 },
    { key: 'fullName', header: 'Employee', width: 28 },
    { key: 'email', header: 'Email', width: 42 },
    { key: 'pdfFileName', header: attachmentHeader, width: 52 },
    { key: 'outcome', header: 'Outcome', width: 34 },
    { key: 'reason', header: 'Reason', width: 60 },
    { key: 'at', header: 'Time', width: 20 }
  ]
}

/** A default file name, so the operator is not asked to invent one. */
export function suggestedFileName(report: Report, extension: 'xlsx' | 'csv'): string {
  const stamp = report.generatedAt.toISOString().slice(0, 10)
  const period = report.period.replace(/[^0-9]/g, '').slice(0, 8)
  return `${report.fileStem}-${period || stamp}.${extension}`
}

/** The summary block that heads the report. */
export function summaryLines(report: Report): [string, string][] {
  return [
    ['Generated', report.generatedAt.toLocaleString()],
    [report.periodLabel, report.period],
    ['Sent from', `${report.senderName} <${report.senderEmail}>`],
    ['Total employees', String(report.totals.totalEmployees)],
    ['Files matched', String(report.totals.matchedPdfs)],
    ['Successfully sent', String(report.totals.sent)],
    ['Failed', String(report.totals.failed)],
    ['No file matched', String(report.totals.missingPdf)],
    ['Other problems', String(report.totals.otherProblems)],
    ['Ready but not sent', String(report.totals.notAttempted)]
  ]
}

/** Turns the report into CSV text, with a BOM so Excel reads Thai correctly. */
export function toCsv(report: Report): string {
  const lines: string[] = []

  for (const [label, value] of summaryLines(report)) {
    lines.push(`${escapeCsv(label)},${escapeCsv(value)}`)
  }
  lines.push('')
  const columns = reportColumns(report.attachmentHeader)
  lines.push(columns.map((c) => escapeCsv(c.header)).join(','))

  for (const row of report.rows) {
    lines.push(columns.map((c) => escapeCsv(row[c.key])).join(','))
  }

  // Excel on Windows assumes the system code page unless a BOM says otherwise,
  // which is what turns Thai names into mojibake on opening.
  return '﻿' + lines.join('\r\n') + '\r\n'
}

function escapeCsv(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`
  return value
}

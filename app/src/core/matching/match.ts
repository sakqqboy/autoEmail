import type {
  AttendancePeriod,
  Employee,
  MatchedRow,
  MatchResult,
  ParsedPdfName,
  RowStatus,
  UnparsedPdfName
} from '@shared/types'
import { describeFilenameProblem, fileNameStartsWithId } from '../pdf/filename'

export type { MatchedRow, MatchResult }

/**
 * Matching employees to their attendance PDFs.
 *
 * The rule, as the client specified it on 2026-08-22: take the ID column from
 * the employee list, and take the files in the folder whose name **starts with
 * that ID**. Nothing else decides which file belongs to whom.
 *
 * The one thing added on top is a boundary check — `TH1` must not claim
 * `TH1226_…` — because the cost of getting this wrong is sending one person's
 * attendance record to somebody else. See `fileNameStartsWithId`.
 */

/** Trimmed and upper-cased. Never stripped of its prefix: `TH5002` stays whole. */
export function normaliseId(id: string): string {
  return id.trim().toUpperCase()
}

/**
 * Reduces a name to letters and digits for comparison.
 *
 * File names separate names however they like — `Suda_Wanyee`, `Lar-on`,
 * `Ehsan Hossain` — so the separators are removed from both sides rather than
 * guessed at.
 */
function flatten(value: string): string {
  return value
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * Whether the file's descriptor agrees with the employee's name.
 *
 * This can only ever reject. A descriptor that holds neither the first nor the
 * last name is evidence the file belongs to somebody else; a descriptor that
 * cannot be read tells us nothing, so the row is left alone.
 */
function namesAgree(employee: Employee, descriptor: string): boolean {
  const haystack = flatten(descriptor)
  if (haystack === '') return true

  const first = flatten(employee.firstName)
  const last = flatten(employee.lastName)

  const firstOk = first === '' || haystack.includes(first)
  const lastOk = last === '' || haystack.includes(last)

  return firstOk && lastOk
}

export function match(
  employees: readonly Employee[],
  parsed: readonly ParsedPdfName[],
  unparsed: readonly UnparsedPdfName[]
): MatchResult {
  const claimed = new Set<string>()
  const rows: MatchedRow[] = []

  for (const employee of employees) {
    const candidates = parsed.filter((file) =>
      fileNameStartsWithId(file.fileName, employee.employeeId)
    )
    for (const file of candidates) claimed.add(file.fileName)

    // Files whose names could not be read, but which do start with this ID —
    // used only to turn a dead end into an actionable message.
    const nearMisses = unparsed.filter((file) =>
      fileNameStartsWithId(file.fileName, employee.employeeId)
    )

    rows.push(resolve(employee, candidates, nearMisses))
  }

  const orphans = parsed.filter((file) => !claimed.has(file.fileName))

  const periods = distinct(
    rows.filter((row) => row.pdf !== null).map((row) => (row.pdf as ParsedPdfName).period)
  )

  return {
    rows,
    orphans,
    unparsed: [...unparsed],
    period: periods.length === 1 ? (periods[0] as AttendancePeriod) : null,
    mixedPeriods: periods.length > 1 ? periods : [],
    counts: countByStatus(rows),
    totalPdfs: parsed.length + unparsed.length
  }
}

function resolve(
  employee: Employee,
  candidates: ParsedPdfName[],
  nearMisses: UnparsedPdfName[]
): MatchedRow {
  const base = { employee, candidates } as const

  if (candidates.length > 1) {
    return {
      ...base,
      status: 'DUPLICATE_PDF',
      pdf: null,
      reason:
        `${candidates.length} PDFs in the folder start with employee ID ${employee.employeeId}. ` +
        `Remove all but one and scan again.`
    }
  }

  if (candidates.length === 1) {
    const pdf = candidates[0] as ParsedPdfName

    if (!namesAgree(employee, pdf.descriptor)) {
      return {
        ...base,
        status: 'NAME_MISMATCH',
        pdf: null,
        reason:
          `The file starts with ${employee.employeeId} but is named “${pdf.descriptor}”, ` +
          `which does not match ${employee.fullName}.`
      }
    }

    return { ...base, status: 'READY', pdf, reason: '' }
  }

  if (nearMisses.length > 0) {
    const file = nearMisses[0] as UnparsedPdfName
    return {
      ...base,
      status: 'INVALID_PDF_FILENAME',
      pdf: null,
      reason:
        `A file for ${employee.employeeId} is in the folder, but its name cannot be read. ` +
        describeFilenameProblem(file.problem)
    }
  }

  return {
    ...base,
    status: 'MISSING_PDF',
    pdf: null,
    reason: `No PDF in the folder starts with employee ID ${employee.employeeId}.`
  }
}

function distinct(periods: readonly AttendancePeriod[]): AttendancePeriod[] {
  const seen = new Map<string, AttendancePeriod>()
  for (const period of periods) seen.set(`${period.start}|${period.end}`, period)
  return [...seen.values()]
}

function countByStatus(rows: readonly MatchedRow[]): Record<RowStatus, number> {
  const counts: Record<RowStatus, number> = {
    READY: 0,
    MISSING_PDF: 0,
    INVALID_PDF_FILENAME: 0,
    DUPLICATE_PDF: 0,
    NAME_MISMATCH: 0,
    SENT: 0,
    FAILED: 0
  }
  for (const row of rows) counts[row.status] += 1
  return counts
}

/** Only these rows may ever be sent. */
export function sendableRows(result: MatchResult): MatchedRow[] {
  return result.rows.filter((row) => row.status === 'READY' && row.pdf !== null)
}

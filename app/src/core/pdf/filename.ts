import type { FilenameProblem, ParsedPdfName, UnparsedPdfName } from '@shared/types'

export type { FilenameProblem, ParsedPdfName, UnparsedPdfName }

/**
 * Reading an attendance PDF file name.
 *
 * Real file names look like this:
 *
 *     1205_Narissara_Saejew_nickname_ 2026-07-20_2026-08-21.pdf
 *     TH1226_Suda_Wanyee_(s6URK4) 2026-07-20-2026-08-21.pdf
 *     TH5002_Surasak_Nakngam_Sak_2026-07-21-2026-08-20.pdf
 *
 * The employee ID may be numeric or carry a prefix, the separator before the
 * period is sometimes a space and sometimes an underscore, nicknames can
 * carry brackets or be missing, and the middle can hold anything.
 * So this deliberately does NOT try to parse the name into fields — an earlier
 * version demanded exactly four underscore-separated parts and failed on every
 * real file.
 *
 * Only two things are read:
 *
 * 1. **The leading token** — everything up to the first separator. Matching
 *    uses the employee ID directly against the start of the file name, so this
 *    is only for showing the operator which file was seen.
 * 2. **The attendance period** — needed for the month in the subject line.
 *
 * Everything between them is kept verbatim as the descriptor, and used only as
 * a cross-check that the file really belongs to the person it was matched to.
 */

/**
 * The two dates on the end, whatever separates them from the rest.
 *
 * Both are fixed at ten characters, which is what makes the pair unambiguous:
 * `2026-07-20-2026-08-21` splits into 20 July and 21 August, and
 * `2026-07-21-2026-08-20` into 21 July and 20 August. The first ten characters
 * are always the start and the last ten always the end.
 *
 * The two are joined by either a hyphen or an underscore. Both forms have come
 * out of the attendance system, so both are read rather than one being chosen
 * and the other rejected as malformed.
 */
const PERIOD_PATTERN = /(\d{4}-\d{2}-\d{2})[-_](\d{4}-\d{2}-\d{2})\s*\.pdf$/i

/** Anything that can separate the ID from what follows it. */
const SEPARATOR = /[^A-Za-z0-9]/

export type PdfNameResult =
  | ({ ok: true } & ParsedPdfName)
  | ({ ok: false } & UnparsedPdfName)

export function parsePdfName(fileName: string): PdfNameResult {
  const leadingId = leadingTokenOf(fileName)

  if (!/\.pdf$/i.test(fileName)) {
    return { ok: false, fileName, problem: 'extension', looseId: leadingId }
  }

  const match = PERIOD_PATTERN.exec(fileName)
  if (!match) {
    return { ok: false, fileName, problem: 'period', looseId: leadingId }
  }

  const start = match[1] as string
  const end = match[2] as string

  if (!isRealDate(start) || !isRealDate(end)) {
    return { ok: false, fileName, problem: 'date', looseId: leadingId }
  }
  if (start > end) {
    return { ok: false, fileName, problem: 'order', looseId: leadingId }
  }

  if (leadingId === null) {
    return { ok: false, fileName, problem: 'fields', looseId: null }
  }

  // Whatever sits between the ID and the period: names, nickname, brackets.
  const descriptor = fileName.slice(leadingId.length, match.index).trim()

  return { ok: true, fileName, employeeId: leadingId, descriptor, period: { start, end } }
}

/**
 * The run of letters and digits the file name opens with.
 *
 * `1205_Narissara…` gives `1205`, `TH1226_Suda…` gives `TH1226`. A name
 * starting with a separator has none.
 */
function leadingTokenOf(fileName: string): string | null {
  const match = /^[A-Za-z0-9]+/.exec(fileName)
  return match ? match[0] : null
}

/** Rejects 2026-02-30 and friends, which `new Date` would silently roll over. */
function isRealDate(iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  if (m < 1 || m > 12 || d < 1) return false
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/**
 * Whether a file name belongs to this employee ID.
 *
 * The rule is: the name starts with the ID, and the ID is not simply the first
 * part of a longer one. Without that second half, `TH1` would claim
 * `TH1226_…`, `TH1065_…` and every other ID beginning with those characters —
 * which means sending one person's attendance record to somebody else.
 */
export function fileNameStartsWithId(fileName: string, employeeId: string): boolean {
  const id = employeeId.trim().toUpperCase()
  if (id === '') return false

  const upper = fileName.toUpperCase()
  if (!upper.startsWith(id)) return false

  const next = upper.charAt(id.length)
  return next === '' || SEPARATOR.test(next)
}

/** What the operator is told about a file name that could not be read. */
export function describeFilenameProblem(problem: FilenameProblem): string {
  switch (problem) {
    case 'extension':
      return 'This is not a PDF file.'
    case 'period':
      return 'The file name does not end with an attendance period, such as 2026-07-20_2026-08-21.'
    case 'fields':
      return 'The file name does not start with an employee ID.'
    case 'date':
      return 'The file name contains a date that does not exist.'
    case 'order':
      return 'The attendance period in the file name ends before it starts.'
  }
}

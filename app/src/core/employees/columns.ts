import type { DetectedColumns } from '@shared/types'

/**
 * Finding the three columns the application needs, whatever the file calls
 * them.
 *
 * The real list uses `e-mail`, `Name` and `ID ` — note the trailing space —
 * while the HR master workbook uses `Email Address (TCF)`, `Employee name` and
 * `Employee No.`. Rather than demand one exact spelling, headers are reduced to
 * letters and digits and matched against a list of known spellings.
 */

/** `Email Address (TCF)` → `emailaddresstcf`; `ID ` → `id`. */
export function normaliseHeader(header: string): string {
  return header
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9฀-๿]/g, '')
}

/**
 * Known spellings, most specific first. Order matters: the HR master has both
 * `Employee No.` and `No.`, and `employeeno` must win.
 */
const CANDIDATES = {
  employeeId: [
    'employeeid',
    'employeeno',
    'employeenumber',
    'empid',
    'staffid',
    'รหัสพนักงาน',
    'id'
  ],
  email: [
    'emailaddresstcf',
    'emailaddress',
    'email',
    'emailtcf',
    'mail',
    'อีเมล',
    'อีเมล์'
  ],
  /*
   * Order matters more here than anywhere else in this file.
   *
   * The real department lists carry **two** name columns — `Thai name` and
   * `English name` — and only one of them can be matched against a file name.
   * Attendance PDFs and HR documents are named in roman letters
   * (`Surasak_Nakngam`, `Piyatida_Kalaboot`), so the English column has to win
   * whenever both are present. Taking the Thai one would not fail loudly: it
   * would match nothing, and every row would come back as having no file.
   *
   * `Thai name` is still listed, last, so a file that has only that one is read
   * rather than refused. Matching will then report it honestly — the operator
   * sees "no file matched" against names they can read, which points at the
   * problem far better than "this file has no name column" would when the file
   * plainly does.
   *
   * `EngName` is here because `Downloads/alluser.xlsx` spells it that way.
   */
  name: [
    'englishname',
    'engname',
    'nameenglish',
    'nameeng',
    'employeename',
    'fullname',
    'staffname',
    'ชื่อสกุล',
    'ชื่อนามสกุล',
    'name',
    'thainame',
    'namethai'
  ]
} as const satisfies Record<keyof DetectedColumns, readonly string[]>

export interface ColumnMatch {
  /** Zero-based index into the header row. */
  index: number
  /** The header exactly as the file spelled it. */
  header: string
}

/**
 * `employeeId` is optional because a list for Document Mail Sender does not
 * need one — it matches on the person's name. Attendance Mail Sender does need
 * it, and asks for it through `detectColumns`' second argument.
 */
export type ColumnMap = {
  employeeId?: ColumnMatch
  email: ColumnMatch
  name: ColumnMatch
}

export interface ColumnDetection {
  ok: boolean
  columns?: ColumnMap
  /** Fields that could not be found, for the error message. */
  missing: (keyof DetectedColumns)[]
  /** Headers exactly as the file spelled them, for the error message. */
  headers: string[]
}

/**
 * Matches headers to fields. A header is only claimed once, so a file with
 * both `Name` and `Employee name` cannot have the same column serve twice.
 */
export function detectColumns(
  headerRow: readonly string[],
  options: { employeeIdRequired?: boolean } = {}
): ColumnDetection {
  const employeeIdRequired = options.employeeIdRequired ?? true

  const headers = headerRow.map((h) => (h ?? '').trim())
  const normalised = headers.map(normaliseHeader)

  const claimed = new Set<number>()
  const found: Partial<ColumnMap> = {}
  const missing: (keyof DetectedColumns)[] = []

  for (const field of ['employeeId', 'email', 'name'] as const) {
    let match: ColumnMatch | undefined

    for (const candidate of CANDIDATES[field]) {
      const index = normalised.findIndex((h, i) => h === candidate && !claimed.has(i))
      if (index !== -1) {
        match = { index, header: headers[index] ?? '' }
        break
      }
    }

    if (match) {
      claimed.add(match.index)
      found[field] = match
    } else if (field !== 'employeeId' || employeeIdRequired) {
      missing.push(field)
    }
  }

  if (missing.length > 0) return { ok: false, missing, headers }
  return { ok: true, columns: found as ColumnMap, missing: [], headers }
}

/** What the operator is told when a column is missing. */
export function describeMissingColumn(field: keyof DetectedColumns): string {
  switch (field) {
    case 'employeeId':
      return 'an employee ID column (for example “ID” or “Employee No.”)'
    case 'email':
      return 'an email column (for example “e-mail” or “Email Address”)'
    case 'name':
      return 'a name column (for example “Name” or “Employee name”)'
  }
}

/**
 * The worked example the dashboard shows, and the workbook it hands out.
 *
 * Two questions arrive together every time somebody uses this for the first
 * time: what should the employee list look like, and what should the PDFs be
 * called. Both are answered on the screen where those two files are chosen,
 * from the data below — and the same data is written into the downloadable
 * template, so the file and the screen cannot disagree.
 *
 * This lives in `shared/` because both processes need it: the renderer draws
 * the example, and the main process writes the workbook. It imports nothing,
 * the way `thai.ts` and `steps.ts` do not.
 *
 * ── This is documentation, and documentation drifts ───────────────────────
 *
 * The rules described here are not enforced here — `core/pdf/filename.ts` and
 * `core/matching/match.ts` are the only things that decide what matches. A
 * screen that explains a rule the program no longer follows is worse than no
 * screen at all, so `tests/sample.test.ts` runs every example below through
 * the real importer and the real matcher: the accepted names must come back
 * READY against these very employees, and each rejected name must fail for the
 * reason given next to it. Change a rule and the guide fails the build.
 */

/**
 * Header spellings the template ships with.
 *
 * Any of the spellings in `core/employees/columns.ts` are read, so a list that
 * already exists does not have to be rewritten to these. They are what the
 * template offers to somebody starting from nothing.
 */
export const SAMPLE_HEADERS = {
  employeeId: 'ID',
  email: 'e-mail',
  name: 'Name'
} as const

export interface SampleEmployee {
  employeeId: string
  /** One column, the way the real list holds it — see `employees/names.ts`. */
  name: string
  email: string
}

/**
 * Three rows, deliberately not three hundred: enough to show the shape.
 *
 * `MM101` is there on purpose. Employee IDs are not all `TH…`, and a template
 * that only ever showed one prefix would quietly suggest they had to be.
 *
 * The addresses are on `example.com`, which exists to be used this way and
 * reaches nobody. If these rows are left in by mistake they cannot cause a
 * wrong email either: no PDF starts with `TH1001`, so they arrive at the
 * matching screen as MISSING_PDF and are excluded from the run.
 */
export const SAMPLE_EMPLOYEES: readonly SampleEmployee[] = [
  { employeeId: 'TH1001', name: 'Somchai Jaidee', email: 'somchai@example.com' },
  { employeeId: 'TH1002', name: 'Ploy Wongsawat', email: 'ploy@example.com' },
  { employeeId: 'MM101', name: 'Thandar Aung', email: 'thandar@example.com' }
] as const

/** The period the example file names carry. Reported as สิงหาคม 2569. */
export const SAMPLE_PERIOD = { start: '2026-07-21', end: '2026-08-20' } as const

/**
 * One piece of the example file name, and what it is.
 *
 * Kept as parts rather than one string so the screen can label each piece
 * under the characters it belongs to, instead of describing them in prose
 * beside a name the reader then has to line up by eye.
 */
export interface FilenamePart {
  text: string
  label: string
  kind: 'id' | 'middle' | 'period' | 'extension'
}

export const SAMPLE_FILENAME_PARTS: readonly FilenamePart[] = [
  { text: 'TH1001', label: 'Employee ID', kind: 'id' },
  { text: '_Somchai_Jaidee_Chai', label: 'anything at all', kind: 'middle' },
  { text: '_2026-07-21-2026-08-20', label: 'attendance period', kind: 'period' },
  { text: '.pdf', label: '', kind: 'extension' }
] as const

/** The whole example, for the places that want it in one piece. */
export const SAMPLE_FILENAME = SAMPLE_FILENAME_PARTS.map((p) => p.text).join('')

export interface Rule {
  text: string
  /** The part of the file name the rule is about. */
  about: FilenamePart['kind']
}

export const FILENAME_RULES: readonly Rule[] = [
  {
    about: 'id',
    text: 'The name must start with the employee ID, spelled exactly as the list spells it.'
  },
  {
    about: 'id',
    text:
      'Something that is not a letter or a digit must follow the ID — an underscore, a hyphen ' +
      'or a space. That is what stops TH1 claiming TH1226’s file.'
  },
  {
    about: 'period',
    text:
      'The name must end with the attendance period: two dates written 2026-07-21, joined by ' +
      'a hyphen or an underscore.'
  },
  {
    about: 'middle',
    text:
      'Between them anything is allowed — names, a nickname, brackets. Whatever is there is ' +
      'checked against the person’s name, and a file naming somebody else is not sent.'
  },
  {
    about: 'period',
    text: 'The month in the email comes from the second date, never from the first.'
  }
] as const

/** A name the matcher will not accept, and the sentence that says why. */
export interface RejectedFilename {
  fileName: string
  why: string
}

export const REJECTED_FILENAMES: readonly RejectedFilename[] = [
  {
    fileName: 'Somchai_TH1001_2026-07-21-2026-08-20.pdf',
    why: 'The ID is not at the start.'
  },
  {
    fileName: 'TH1001_Somchai_Jaidee.pdf',
    why: 'No attendance period at the end.'
  },
  {
    fileName: 'TH1001_Somchai_2026-07-21.pdf',
    why: 'Only one date — the period needs both.'
  },
  {
    fileName: 'TH1001_Somchai_2026-02-30-2026-08-20.pdf',
    why: 'That date does not exist.'
  }
] as const

/** The file name the matcher expects for one of the sample people. */
export function samplePdfName(employee: SampleEmployee): string {
  const parts = employee.name.trim().split(/\s+/).join('_')
  return `${employee.employeeId}_${parts}_${SAMPLE_PERIOD.start}-${SAMPLE_PERIOD.end}.pdf`
}

/** Every accepted example, in the order the sample employees are listed. */
export const SAMPLE_PDF_NAMES: readonly string[] = SAMPLE_EMPLOYEES.map(samplePdfName)

/** What the downloadable workbook is called before the operator renames it. */
export const TEMPLATE_FILE_NAME = 'Employee list template.xlsx'

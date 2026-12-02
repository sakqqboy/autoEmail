/**
 * Types shared by the main process and the renderer.
 *
 * Nothing in here may import from Electron, React, or `src/core` — both sides
 * depend on this file, so it stays a plain vocabulary of the domain.
 */

/** The seven steps of the workflow, in the order the operator walks them. */
export type StepId =
  | 'employee-list'
  | 'pdf-folder'
  | 'match'
  | 'review'
  | 'send'
  | 'results'
  | 'report'

/** Screens the shell can show. `settings` sits outside the seven steps. */
export type ScreenId = StepId | 'settings'

/** Status of one employee row through matching and sending. */
export type RowStatus =
  | 'READY'
  | 'MISSING_PDF'
  | 'INVALID_PDF_FILENAME'
  | 'DUPLICATE_PDF'
  | 'NAME_MISMATCH'
  | 'SENT'
  | 'FAILED'

/**
 * One employee as read from the imported list.
 *
 * The real list carries a single `Name` column rather than separate first and
 * last name columns, so `firstName` and `lastName` are derived — see
 * `core/employees/names.ts`. `fullName` keeps what the file actually said.
 */
export interface Employee {
  /** Row number in the source file, used in validation messages. */
  sourceRow: number
  /**
   * Exactly as written in the file, trimmed. e.g. `TH5002`.
   *
   * **May be empty.** Document Mail Sender matches on the person's name, so a
   * list for it does not have to carry an ID column at all. Attendance Mail
   * Sender matches on this and refuses a list without it. Use
   * {@link employeeKey} wherever a row has to be *identified* rather than
   * displayed.
   */
  employeeId: string
  email: string
  fullName: string
  firstName: string
  lastName: string
}

/**
 * What identifies one row, for as long as the run lasts.
 *
 * The employee ID was this until lists without one had to be supported, and
 * the failure it would have caused is worth naming: `runRows` is keyed by it,
 * and so is the main process's record of who has already been sent. Twelve
 * people with no ID would all have shared the key `''` — one of them would
 * have appeared to send, and the other eleven would have been skipped as
 * already done.
 *
 * The email is the fallback because it is the one field the importer
 * guarantees: present on every row it lets through, and unique across the file
 * — `rejectDuplicates` drops every row involved in a repeat.
 */
export function employeeKey(employee: Employee): string {
  const id = employee.employeeId.trim().toUpperCase()
  return id !== '' ? id : employee.email.trim().toLowerCase()
}

/** Something wrong with one row, or with the file as a whole. */
export interface ImportIssue {
  /** Row number in the source file. 0 when the problem is the file itself. */
  sourceRow: number
  /**
   * `error` keeps the row out of the import entirely.
   * `warning` lets it through but flags it for the operator.
   */
  severity: 'error' | 'warning'
  field: 'employeeId' | 'email' | 'name' | 'file'
  /** Written for the operator, not for a log. */
  message: string
  /** The offending value, when showing it helps. */
  value?: string
}

/** Which column in the source file each field was found in. */
export interface DetectedColumns {
  employeeId: string
  email: string
  name: string
}

export interface EmployeeImport {
  /** Only the rows that passed. These are the rows matching will work from. */
  employees: Employee[]
  issues: ImportIssue[]
  /** Rows that held any data at all, valid or not. */
  totalRows: number
  columns: DetectedColumns
  /** Worksheet the data came from; absent for CSV. */
  sheetName?: string
  fileName: string
}

/** An attendance period parsed out of a PDF file name. */
export interface AttendancePeriod {
  /** ISO date, e.g. `2026-07-21`. */
  start: string
  /** ISO date, e.g. `2026-08-20`. */
  end: string
}

// ---------------------------------------------------------------------------
// PDF file names and matching
// ---------------------------------------------------------------------------

/** One attendance PDF whose name was read successfully. */
export interface ParsedPdfName {
  fileName: string
  /** The leading token of the file name — what matching compares against. */
  employeeId: string
  /**
   * Everything between the ID and the period: names, nickname, brackets,
   * whatever the generator put there. Kept verbatim and used only to check
   * that the file really belongs to the person it was matched to.
   */
  descriptor: string
  period: AttendancePeriod
}

export type FilenameProblem = 'period' | 'fields' | 'date' | 'order' | 'extension'

/** One attendance PDF whose name could not be read. */
export interface UnparsedPdfName {
  fileName: string
  problem: FilenameProblem
  /** Whatever sits before the first `_`. Never used to match — only to explain. */
  looseId: string | null
}

/** One employee, with whatever the matcher concluded about them. */
export interface MatchedRow {
  employee: Employee
  status: RowStatus
  /** The file to attach. Only ever set when the status is READY. */
  pdf: ParsedPdfName | null
  /** Files considered for this employee, however many. */
  candidates: ParsedPdfName[]
  /** Written for the operator. Empty when the row is READY. */
  reason: string
}

export interface MatchResult {
  rows: MatchedRow[]
  /** Parsed files whose ID belongs to nobody on the list. */
  orphans: ParsedPdfName[]
  /** Files whose names could not be read at all. */
  unparsed: UnparsedPdfName[]
  /** The period the run is for. Null when nothing matched, or files disagree. */
  period: AttendancePeriod | null
  /** Set when the folder holds more than one period — a likely mistake. */
  mixedPeriods: AttendancePeriod[]
  counts: Record<RowStatus, number>
  /** Every `.pdf` seen in the folder, readable name or not. */
  totalPdfs: number
}

// ---------------------------------------------------------------------------
// IPC payloads
// ---------------------------------------------------------------------------

export interface EmployeeListSelection {
  /** Absolute path to the chosen .xlsx or .csv file. */
  path: string
  /** File name on its own, for display. */
  fileName: string
  /** Size in bytes. */
  size: number
}

export interface PdfFolderSelection {
  /** Absolute path to the chosen folder. */
  path: string
  /** How many `.pdf` files sit directly in it. Subfolders are not scanned. */
  pdfCount: number
}

/**
 * Every IPC call returns one of these rather than throwing across the bridge,
 * so the renderer always has a message it can put on screen.
 */
export type IpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AppError }

/** Cancelling a file dialog is a normal outcome, not an error. */
export type Cancellable<T> = { canceled: true } | ({ canceled: false } & T)

/**
 * An error shaped for the person using the application: `message` is what they
 * read, `detail` is what goes behind "Technical details".
 */
export interface AppError {
  message: string
  detail?: string
}

// ---------------------------------------------------------------------------
// The email itself
// ---------------------------------------------------------------------------

/** One HR person the application can send as, and their signature file. */
export interface SenderProfile {
  id: string
  displayName: string
  displayNameThai: string
  email: string
  /** Used to keep department-specific sender pickers inside their own team. */
  department?: string
  /** Personal details used by the current department signature builder. */
  jobTitle?: string
  mobile?: string
  /** File name of the signature XML, relative to the templates folder. */
  file: string
}

/** Everything the review screen needs to show what will go out. */
export interface MessagePreview {
  profile: SenderProfile
  /** The `name` attribute from the signature, for reassurance. */
  signatureName: string
  subject: string
  /** The large line naming the month. */
  heading: string
  /** The greeting, which names the recipient this preview was built for. */
  greeting: string
  html: string
  text: string
}

// ---------------------------------------------------------------------------
// A sending run
// ---------------------------------------------------------------------------

/**
 * Which tool a run belongs to.
 *
 * Only one run happens at a time whichever tool started it — there is one mail
 * server and one rule about one message at a time. But both tools listen to the
 * same progress channel, so each event says who it is for rather than leaving
 * the interface to work it out from which of them looks busy.
 */
export type ToolId = 'attendance' | 'documents'

/**
 * One thing that happened during a run, pushed to the renderer as it happens.
 *
 * `employeeKey`, not `employeeId`: a list without an ID column still has to
 * name which row an event is about. See {@link employeeKey}.
 */
export type RunProgress = { tool: ToolId } & (
  | { type: 'sending'; employeeKey: string; index: number; total: number }
  | { type: 'sent'; employeeKey: string; index: number; total: number; at: string }
  | {
      type: 'failed'
      employeeKey: string
      index: number
      total: number
      at: string
      message: string
      detail?: string
    }
  | { type: 'stopped'; sentSoFar: number; remaining: number }
)

export interface RunFailure {
  employeeKey: string
  message: string
  detail?: string
}

export interface RunSummary {
  /** Row keys, in the order they were sent. See {@link employeeKey}. */
  sent: string[]
  failed: RunFailure[]
  /** Never attempted, because the run was stopped. */
  skipped: string[]
  stopped: boolean
  startedAt: string
  finishedAt: string
}

/** What one row of the run looks like to the interface. */
export interface RunRowState {
  status: 'waiting' | 'sending' | 'sent' | 'failed'
  at?: string
  message?: string
  detail?: string
}

/** How the connection to the mail server is secured. */
export type SmtpEncryption = 'starttls' | 'tls' | 'none'

/**
 * Mail-server settings. The password is deliberately not here: it is encrypted
 * separately and never travels to the renderer.
 */
export interface SmtpSettings {
  host: string
  port: number
  encryption: SmtpEncryption
  username: string
}

/** Application settings that are safe to hold in plain text. */
export interface AppSettings {
  smtp: SmtpSettings
  /** Which HR signature/sender profile to send as. */
  senderProfileId: string | null
  /** Milliseconds to wait between messages during a run. */
  sendDelayMs: number
}

/** Whether a password has been stored, without revealing it. */
export interface SettingsStatus {
  settings: AppSettings
  hasPassword: boolean
  /** False on a profile where Windows cannot encrypt — then no password is kept. */
  canStoreSecrets: boolean
  delivery?: 'local' | 'central'
  canManageMail?: boolean
  mailConfigured?: boolean
}

export const DEFAULT_SETTINGS: AppSettings = {
  smtp: {
    host: 'mail-359.thaidata.cloud',
    port: 587,
    encryption: 'starttls',
    username: ''
  },
  senderProfileId: null,
  sendDelayMs: 1000
}

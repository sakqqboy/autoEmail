import type { Employee } from './types'

/**
 * Document Mail Sender — the vocabulary both processes need.
 *
 * The second tool in HR. Attendance Mail Sender exists to send one particular
 * report every month, and knows a great deal about it: the period is in the
 * file name, the month is derived from it, the wording is fixed. This one
 * knows almost nothing. It sends *whatever is in the folder* to whoever it is
 * named after, and the operator says in one sentence what it is.
 *
 * The two therefore differ in exactly two places — how a file is matched to a
 * person, and what the message says — and share everything after that: one
 * message at a time, no automatic retry, no history, a report saved by hand.
 */

/** How much evidence a match rests on. See `core/documents/match.ts`. */
export type MatchConfidence =
  /** Both names are in the file name. */
  | 'full'
  /** The employee ID is there as a token, and one of the names. */
  | 'id'
  /** One name only, and nobody else fits. The weakest thing that is sent. */
  | 'partial'

export type DocumentRowStatus =
  | 'READY'
  | 'MISSING_FILE'
  /** Two or more files fit this person equally well. */
  | 'DUPLICATE_FILE'
  /** One file, but it fits somebody else exactly as well. */
  | 'AMBIGUOUS_FILE'
  | 'SENT'
  | 'FAILED'

/** One attachable file found in the chosen folder. */
export interface DocumentFile {
  fileName: string
  /** Bytes, for the review list. Nothing is read but the directory entry. */
  size: number
}

export interface DocumentRow {
  employee: Employee
  status: DocumentRowStatus
  /** The file to attach. Only ever set when the status is READY. */
  file: DocumentFile | null
  /** How the match was made. Null unless the row is READY. */
  confidence: MatchConfidence | null
  /** Files considered for this employee, however many. */
  candidates: DocumentFile[]
  /** Written for the operator. Empty when the row is READY. */
  reason: string
}

export interface DocumentMatchResult {
  rows: DocumentRow[]
  /**
   * Files nobody is being sent.
   *
   * Not the attendance matcher's `orphans`, which means "its ID belongs to
   * nobody". This is the more useful question here: which files in the folder
   * will be left behind — whether because they name nobody on the list, or
   * because the person they name is getting a better-named file instead, or
   * because two people fit them and the row was refused.
   */
  unmatched: DocumentFile[]
  counts: Record<DocumentRowStatus, number>
  totalFiles: number
}

// ---------------------------------------------------------------------------
// What the message says
// ---------------------------------------------------------------------------

/**
 * The wording.
 *
 * Given by the client on 2026-08-27 as two lines, the second carrying a fixed
 * opening:
 *
 *     เรียนคุณ [ชื่อผู้รับ]
 *     ฝ่าย HR ขอนำส่ง [ส่วนนี้ให้ผู้ใช้ใส่เอง]
 *
 * Two changes on the same day, in this order. First the opening went: the
 * department wanted that line to be theirs entirely, not a phrase with a slot
 * in it. Then the subject was separated from it — until that point the one
 * line served as both, and a subject is not a body.
 *
 * So there are now two things the operator writes and one the program does:
 *
 *     subject   typed, sent as the subject line and nowhere else
 *     body      typed, may run to several lines, sent under the greeting
 *     greeting  built per recipient — the only part that differs between them
 */
export const GREETING_PREFIX = 'เรียนคุณ'

export function documentGreeting(name: string): string {
  return `${GREETING_PREFIX} ${name.trim()}`.trim()
}

/** A subject line has to fit in a mail client's list. */
export const MAX_SUBJECT_LENGTH = 160

/**
 * Generous, and there for the same reason a field has a `maxLength`: to stop a
 * paste going wrong rather than to tell anybody how much to write.
 */
export const MAX_BODY_LENGTH = 4000

/** What the operator writes, once per run, for everybody. */
export interface DocumentMessageDraft {
  subject: string
  /** The message itself. Blank lines separate paragraphs. */
  body: string
}

/**
 * Whether a draft can be sent, and what to say when it cannot.
 *
 * The subject is checked first because that is the order the fields are in;
 * an operator told about the second problem while the first is still on screen
 * has to be told twice.
 */
export function draftProblem(draft: DocumentMessageDraft): string | null {
  const subject = draft.subject.trim()
  const body = draft.body.trim()

  if (subject === '') return 'The email needs a subject line.'
  if (subject.length > MAX_SUBJECT_LENGTH) {
    return `That subject is too long. Keep it under ${MAX_SUBJECT_LENGTH} characters.`
  }
  if (body === '') return 'The email needs something in it — write the message below.'
  if (body.length > MAX_BODY_LENGTH) {
    return `That message is too long. Keep it under ${MAX_BODY_LENGTH} characters.`
  }
  return null
}

/**
 * The body, split the way it will be rendered.
 *
 * A blank line starts a new paragraph; a single line break inside one stays a
 * line break. Shared so the HTML, the plain-text alternative and anything that
 * needs to count paragraphs all agree on what the operator typed.
 */
export function bodyParagraphs(body: string): string[][] {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((block) =>
      block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    )
    .filter((lines) => lines.length > 0)
}

// ---------------------------------------------------------------------------
// What the review screen is shown
// ---------------------------------------------------------------------------

/**
 * One built message, for the review screen.
 *
 * Built for a real recipient — the first in the sending order — and the
 * greeting names them, so the screen can say whose copy is on show rather than
 * implying every message is identical. Everything below the greeting is.
 */
export interface DocumentPreview {
  senderName: string
  senderEmail: string
  /** The `name` attribute from the signature, for reassurance. */
  signatureName: string
  subject: string
  greeting: string
  html: string
  text: string
}

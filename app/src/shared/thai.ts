import type { AttendancePeriod } from './types'

/**
 * Turning an attendance period into the month it is reported as, in Thai.
 *
 * This lives in `shared/` rather than `core/` because both processes need it:
 * main builds the subject line for the outgoing email, and the renderer shows
 * the operator which month they are about to send before they commit. It is
 * pure — a lookup table and an addition, no I/O — so sharing it costs nothing.
 *
 * ── Which month? ──────────────────────────────────────────────────────────
 *
 * The reporting month is the month of the period's END date, and the year is
 * that same date's year in the Buddhist Era.
 *
 *     2026-07-21 → 2026-08-20   becomes   สิงหาคม 2569
 *     2026-12-21 → 2027-01-20   becomes   มกราคม 2570
 *
 * Both examples were given by the client on 2026-08-21 and both are consistent
 * with the end date, including across the year boundary.
 *
 * Note for whoever reads this later: the original written brief said the
 * opposite — that the first period must be reported as กรกฎาคม 2569, and
 * explicitly "do NOT determine the reporting month simply from the End Date".
 * That was raised with the client twice and confirmed wrong on 2026-08-21:
 * "ขอยืนยันว่าเป็น สิงหาคม ถูกแล้ว". The brief is the stale document here, not
 * this file. `REPORTING_ANCHOR` below is the only line that decides it.
 */

/** Which end of the period names the reporting month. */
const REPORTING_ANCHOR: 'start' | 'end' = 'end'

/** Difference between the Gregorian and Buddhist Era years. */
const BUDDHIST_ERA_OFFSET = 543

/** Index 0 is January, matching `Date.getUTCMonth()`. */
export const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม'
] as const

export interface ReportingMonth {
  /** 1–12. */
  month: number
  /** Gregorian, e.g. 2026. */
  year: number
  /** Buddhist Era, e.g. 2569. */
  yearBE: number
  /** e.g. `สิงหาคม`. */
  monthThai: string
  /** e.g. `สิงหาคม 2569`. */
  label: string
}

export function toBuddhistEra(gregorianYear: number): number {
  return gregorianYear + BUDDHIST_ERA_OFFSET
}

export function thaiMonthName(month: number): string {
  const name = THAI_MONTHS[month - 1]
  if (!name) throw new RangeError(`There is no month ${month}.`)
  return name
}

export function reportingMonth(period: AttendancePeriod): ReportingMonth {
  const anchor = REPORTING_ANCHOR === 'end' ? period.end : period.start
  const [year, month] = anchor.split('-').map(Number) as [number, number]

  const yearBE = toBuddhistEra(year)
  const monthThai = thaiMonthName(month)

  return { month, year, yearBE, monthThai, label: `${monthThai} ${yearBE}` }
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

/**
 * The Thai wording the emails carry, exactly as the client supplied it.
 *
 * All of it lives here rather than in the code that builds the message, so the
 * wording can be adjusted without touching the email engine.
 *
 * `{name}` is the employee's name from the Name column of the list, which is
 * what makes each message different from the next — before 2026-08-22 every
 * recipient received an identical email.
 */

/** The subject line. Unchanged since it was confirmed on 2026-08-21. */
export const SUBJECT_FORMAT = 'บันทึกเวลา เข้า-ออก งาน {month} {yearBE}'

/**
 * The body, Thai first with an English translation under each line.
 *
 * The template's own bilingual style is Thai then English, so the message
 * follows it. English uses the Gregorian year, since 2569 means nothing to an
 * English reader.
 */
export const GREETING_FORMAT = 'เรียนคุณ {name}'
export const GREETING_FORMAT_EN = 'Dear {name}'

export const INTRO_LINE = 'ฝ่ายทรัพยากรบุคคลขอนำส่ง'
export const INTRO_LINE_EN = 'The Human Resources Department is pleased to send you'

/** The large line naming the month. */
export const HEADING_FORMAT = 'สรุปตารางเวลาการเข้า-ออกงาน ประจำเดือน{month} {yearBE}'
export const HEADING_FORMAT_EN = 'Attendance Summary for {monthEn} {year}'

export const CLOSING_LINE =
  'โปรดดูไฟล์สรุปตารางการเข้างานที่แนบมาพร้อมอีเมลนี้'
export const CLOSING_LINE_EN =
  'Please see the attendance summary attached to this email.'

/** English month names, for the translated heading. */
const ENGLISH_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
] as const

export function englishMonthName(month: number): string {
  const name = ENGLISH_MONTHS[month - 1]
  if (!name) throw new RangeError(`There is no month ${month}.`)
  return name
}

/** Fills `{month}`, `{yearBE}` and `{name}` in any of the formats above. */
export function applyFormat(
  format: string,
  reporting: ReportingMonth,
  name = ''
): string {
  return format
    .replaceAll('{month}', reporting.monthThai)
    .replaceAll('{monthEn}', englishMonthName(reporting.month))
    .replaceAll('{yearBE}', String(reporting.yearBE))
    .replaceAll('{year}', String(reporting.year))
    .replaceAll('{name}', name)
}

export function subjectFor(period: AttendancePeriod): string {
  return applyFormat(SUBJECT_FORMAT, reportingMonth(period))
}

export function headingFor(period: AttendancePeriod): string {
  return applyFormat(HEADING_FORMAT, reportingMonth(period))
}

export function headingForEn(period: AttendancePeriod): string {
  return applyFormat(HEADING_FORMAT_EN, reportingMonth(period))
}

/**
 * The greeting. A missing name falls back to a general form rather than
 * letting the word "undefined" reach somebody's inbox.
 */
export function greetingFor(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim()
  if (trimmed === '') return 'เรียนคุณพนักงาน'
  return GREETING_FORMAT.replaceAll('{name}', trimmed)
}

export function greetingForEn(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim()
  if (trimmed === '') return 'Dear colleague'
  return GREETING_FORMAT_EN.replaceAll('{name}', trimmed)
}

/** `21 Jul – 20 Aug 2026`, for the interface rather than the email. */
export function formatPeriodRange(period: AttendancePeriod): string {
  return `${period.start} → ${period.end}`
}

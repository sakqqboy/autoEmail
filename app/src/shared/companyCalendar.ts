/** Company-approved dates transcribed from the signed 2026/2027 holiday notices.
 * Weekdays use JavaScript's Sunday=0 convention. Saturday/Sunday are the
 * company's configured weekly days off; annual holidays are never inferred.
 */
export interface CompanyHoliday { date: string; name: string; details?: string; sourceYear: number }
export const COMPANY_WEEKLY_DAYS_OFF: readonly number[] = [0, 6]
export const COMPANY_HOLIDAY_YEARS = [2026, 2027] as const
const rows: readonly [string, string, string?][] = [
  ['2026-01-01', 'New Year’s Day'],
  ['2026-01-02', 'Additional special holiday'],
  ['2026-03-03', 'Makha Bucha Day'],
  ['2026-04-06', 'Chakri Memorial Day'],
  ['2026-04-13', 'Songkran Festival'],
  ['2026-04-14', 'Songkran Festival'],
  ['2026-04-15', 'Songkran Festival'],
  ['2026-05-01', 'National Labor Day'],
  ['2026-05-04', 'Coronation Day'],
  ['2026-06-01', 'Substitution for Visakha Bucha Day', 'Substitutes for Sunday, 31 May 2026.'],
  ['2026-06-03', 'H.M. Queen Suthida Bajrasudhabimalalakshana’s Birthday'],
  ['2026-07-28', 'H.M. King Maha Vajiralongkorn Phra Vajiraklaochaoyuhua’s Birthday'],
  ['2026-07-29', 'Asarnha Bucha Day'],
  ['2026-08-12', 'H.M. Queen Sirikit the Queen Mother’s Birthday and Mother’s Day'],
  ['2026-10-13', 'H.M. King Bhumibol Adulyadej the Great Memorial Day'],
  ['2026-10-23', 'H.M. King Chulalongkorn the Great Memorial Day'],
  ['2026-12-07', 'Substitution for H.M. King Bhumibol Adulyadej the Great’s Birthday, National Day and Father’s Day', 'Substitutes for Saturday, 5 December 2026.'],
  ['2026-12-30', 'Additional holiday moved from Constitution Day', 'Moved from 10 December 2026.'],
  ['2026-12-31', 'New Year’s Eve'],
  ['2027-01-01', 'New Year’s Day'],
  ['2027-02-22', 'Substitution for Makha Bucha Day', 'Substitutes for Sunday, 21 February 2027.'],
  ['2027-04-06', 'King Phra Phutthayotfa Chulalok the Great Day and Chakri Memorial Day'],
  ['2027-04-13', 'Songkran Festival'],
  ['2027-04-14', 'Songkran Festival'],
  ['2027-04-15', 'Songkran Festival'],
  ['2027-05-03', 'Substitute holiday for National Labour Day', 'Substitutes for Saturday, 1 May 2027.'],
  ['2027-05-04', 'Coronation Day'],
  ['2027-05-20', 'Visakha Bucha Day'],
  ['2027-06-03', 'H.M. Queen Suthida Bajrasudhabimalalakshana’s Birthday'],
  ['2027-07-19', 'Substitution for Asarnha Bucha Day', 'Substitutes for Sunday, 18 July 2027.'],
  ['2027-07-28', 'His Majesty the King’s Birthday Anniversary'],
  ['2027-08-12', 'H.M. Queen Sirikit the Queen Mother’s Birthday and Mother’s Day'],
  ['2027-10-13', 'H.M. King Bhumibol Adulyadej the Great Memorial Day'],
  ['2027-10-25', 'Substitution for King Chulalongkorn Memorial Day', 'Substitutes for Saturday, 23 October 2027.'],
  ['2027-12-06', 'Substitute holiday for the Birthday Anniversary of His Majesty King Bhumibol Adulyadej the Great, National Day and National Father’s Day', 'Substitutes for Sunday, 5 December 2027.'],
  ['2027-12-30', 'Additional holiday moved from Constitution Day', 'The 2027 notice lists this holiday on Thursday, 30 December 2027. Its explanatory note refers to “Constitution day 10th Dec 2026”.'],
  ['2027-12-31', 'New Year’s Eve']
]
export const COMPANY_HOLIDAYS: readonly CompanyHoliday[] = rows.map(([date, name, details]) => ({ date, name, details, sourceYear: Number(date.slice(0, 4)) }))

export function companyDayInfo(date: string, weeklyDaysOff: readonly number[] = COMPANY_WEEKLY_DAYS_OFF) {
  const stamp = new Date(`${date}T00:00:00Z`)
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 10) === date
  const holidays = valid ? COMPANY_HOLIDAYS.filter(holiday => holiday.date === date) : []
  const weeklyDayOff = valid && weeklyDaysOff.includes(stamp.getUTCDay())
  return { holidays, weeklyDayOff, isDayOff: weeklyDayOff || holidays.length > 0 }
}

export function bangkokDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

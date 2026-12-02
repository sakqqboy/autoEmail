import { describe, expect, it } from 'vitest'
import { COMPANY_HOLIDAYS, bangkokDateKey, companyDayInfo } from '../src/shared/companyCalendar'

describe('approved company holiday calendar', () => {
  it('matches the signed notice totals and weekday/date columns', () => {
    const weekdays: Record<string, string> = {
      '2026': 'Thursday Friday Tuesday Monday Monday Tuesday Wednesday Friday Monday Monday Wednesday Tuesday Wednesday Wednesday Tuesday Friday Monday Wednesday Thursday',
      '2027': 'Friday Monday Tuesday Tuesday Wednesday Thursday Monday Tuesday Thursday Thursday Monday Wednesday Thursday Wednesday Monday Monday Thursday Friday'
    }
    expect(new Set(COMPANY_HOLIDAYS.map(h => h.date)).size).toBe(37)
    for (const [year, days] of Object.entries(weekdays)) {
      const holidays = COMPANY_HOLIDAYS.filter(h => h.sourceYear === Number(year))
      expect(holidays).toHaveLength(year === '2026' ? 19 : 18)
      expect(holidays.map(h => new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(h.date)))).toEqual(days.split(' '))
    }
  })
  it('uses the moved company holidays, without inventing December 10 closures', () => {
    for (const year of [2026, 2027]) {
      expect(companyDayInfo(`${year}-12-30`).holidays).toHaveLength(1)
      expect(companyDayInfo(`${year}-12-10`).isDayOff).toBe(false)
    }
    expect(companyDayInfo('2027-12-30').holidays[0]?.details).toContain('2026')
  })
  it('uses the configured weekly days off independently of annual holidays', () => {
    expect(companyDayInfo('2026-11-14').weeklyDayOff).toBe(true)
    expect(companyDayInfo('2026-11-15').weeklyDayOff).toBe(true)
    expect(companyDayInfo('2026-11-16').isDayOff).toBe(false)
    expect(companyDayInfo('2026-11-14', [0]).isDayOff).toBe(false)
    expect(companyDayInfo('2026-01-01', []).isDayOff).toBe(true)
  })
  it('does not infer holidays in other years or normalize invalid dates', () => {
    expect(companyDayInfo('2028-12-30').holidays).toEqual([])
    for (const date of ['2026-02-30', '', 'not-a-date']) expect(companyDayInfo(date).isDayOff).toBe(false)
  })
  it('uses Bangkok dates when the host is in a different timezone', () => {
    expect(bangkokDateKey(new Date('2026-12-31T17:01:00Z'))).toBe('2027-01-01')
    expect(bangkokDateKey(new Date('2026-12-31T16:59:00Z'))).toBe('2026-12-31')
  })
})

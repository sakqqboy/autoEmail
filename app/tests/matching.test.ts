import { describe, expect, it } from 'vitest'
import type { Employee } from '@shared/types'
import { fileNameStartsWithId, parsePdfName } from '@core/pdf/filename'
import { classify } from '@core/pdf/scan'
import { match, sendableRows } from '@core/matching/match'
import {
  greetingFor,
  headingFor,
  reportingMonth,
  subjectFor,
  thaiMonthName,
  toBuddhistEra
} from '@shared/thai'

const PERIOD = '2026-07-21-2026-08-20'

/** The real shape: a space before the period, a bracketed nickname. */
const REAL = 'TH1226_Suda_Wanyee_(s6URK4) 2026-07-20-2026-08-21.pdf'

function employee(employeeId: string, firstName: string, lastName: string): Employee {
  return {
    sourceRow: 2,
    employeeId,
    email: `${firstName.toLowerCase()}@example.com`,
    fullName: `${firstName} ${lastName}`,
    firstName,
    lastName
  }
}

function scan(...fileNames: string[]) {
  return classify(fileNames)
}

// ===========================================================================
// File name parsing
// ===========================================================================

describe('parsePdfName', () => {
  it('reads the underscore form, numeric ID and all', () => {
    expect(parsePdfName('1205_Narissara_Saejew_nickname_ 2026-07-20_2026-08-21.pdf')).toMatchObject({
      ok: true,
      employeeId: '1205',
      descriptor: '_Narissara_Saejew_nickname_',
      period: { start: '2026-07-20', end: '2026-08-21' }
    })
  })

  it('reads the underscore form without a nickname', () => {
    expect(parsePdfName('1205_Narissara_Saejew_ 2026-07-20_2026-08-21.pdf')).toMatchObject({
      ok: true,
      employeeId: '1205',
      descriptor: '_Narissara_Saejew_',
      period: { start: '2026-07-20', end: '2026-08-21' }
    })
  })

  it('still splits the dates right when the joiner is an underscore', () => {
    // The joiner is not what tells the two dates apart — their fixed width is.
    expect(parsePdfName('1205_A_B_ 2026-12-21_2027-01-20.pdf')).toMatchObject({
      period: { start: '2026-12-21', end: '2027-01-20' }
    })
  })

  it('rejects a reversed period whichever joiner is used', () => {
    expect(parsePdfName('1205_A_B_ 2026-08-21_2026-07-20.pdf')).toMatchObject({
      ok: false,
      problem: 'order'
    })
  })

  it('reads a real file name, space before the period and all', () => {
    expect(parsePdfName(REAL)).toMatchObject({
      ok: true,
      employeeId: 'TH1226',
      descriptor: '_Suda_Wanyee_(s6URK4)',
      period: { start: '2026-07-20', end: '2026-08-21' }
    })
  })

  it('splits the two dates the same way whichever order the days fall in', () => {
    expect(
      parsePdfName('TH1226_Suda_Wanyee_(s6URK4) 2026-07-20-2026-08-21.pdf')
    ).toMatchObject({ period: { start: '2026-07-20', end: '2026-08-21' } })

    expect(
      parsePdfName('TH1226_Suda_Wanyee_(s6URK4) 2026-07-21-2026-08-20.pdf')
    ).toMatchObject({ period: { start: '2026-07-21', end: '2026-08-20' } })
  })

  it('still reads the older underscore-before-the-period form', () => {
    expect(parsePdfName(`TH5002_Surasak_Nakngam_Sak_${PERIOD}.pdf`)).toMatchObject({
      ok: true,
      employeeId: 'TH5002',
      period: { start: '2026-07-21', end: '2026-08-20' }
    })
  })

  it('copes with a name that is only an ID and a period', () => {
    expect(parsePdfName(`TH1226 ${PERIOD}.pdf`)).toMatchObject({
      ok: true,
      employeeId: 'TH1226',
      descriptor: ''
    })
  })

  it('keeps brackets, spaces and hyphens in the descriptor', () => {
    expect(parsePdfName(`TH1203_Wipawadee_Lar-on_(x y) ${PERIOD}.pdf`)).toMatchObject({
      descriptor: '_Wipawadee_Lar-on_(x y)'
    })
  })

  it('is not fooled by .PDF in capitals', () => {
    expect(parsePdfName(`TH1_A_B_C_${PERIOD}.PDF`)).toMatchObject({ ok: true })
  })

  it('rejects a name with no period on the end', () => {
    expect(parsePdfName('TH5002-Surasak-attendance.pdf')).toMatchObject({
      ok: false,
      problem: 'period',
      looseId: 'TH5002'
    })
  })

  it('rejects a date that does not exist', () => {
    expect(parsePdfName('TH1_A_B_C_2026-02-30-2026-03-20.pdf')).toMatchObject({
      ok: false,
      problem: 'date'
    })
  })

  it('rejects a period that ends before it starts', () => {
    expect(parsePdfName('TH1_A_B_C_2026-08-20-2026-07-21.pdf')).toMatchObject({
      ok: false,
      problem: 'order'
    })
  })

  it('remembers the leading token so a bad name can still be attributed', () => {
    expect(parsePdfName('TH5002_Surasak_attendance.pdf')).toMatchObject({
      ok: false,
      looseId: 'TH5002'
    })
  })
})

// ===========================================================================
// The matching rule itself
// ===========================================================================

describe('fileNameStartsWithId', () => {
  it('matches a numeric ID in the underscore form', () => {
    const file = '1205_Narissara_Saejew_nickname_ 2026-07-20_2026-08-21.pdf'
    expect(fileNameStartsWithId(file, '1205')).toBe(true)
    // The boundary check earns its keep here: numeric IDs share prefixes far
    // more often than the prefixed ones did.
    expect(fileNameStartsWithId(file, '120')).toBe(false)
    expect(fileNameStartsWithId(file, '12')).toBe(false)
    expect(fileNameStartsWithId(file, '12050')).toBe(false)
  })

  it('matches a file whose name opens with the ID', () => {
    expect(fileNameStartsWithId(REAL, 'TH1226')).toBe(true)
  })

  it('ignores case and stray spacing around the ID', () => {
    expect(fileNameStartsWithId(REAL, ' th1226 ')).toBe(true)
  })

  it('refuses to let a shorter ID claim a longer one', () => {
    // The whole reason for the boundary check: without it TH1 would take
    // TH1226's file, and somebody would receive another person's record.
    expect(fileNameStartsWithId(REAL, 'TH1')).toBe(false)
    expect(fileNameStartsWithId(REAL, 'TH12')).toBe(false)
    expect(fileNameStartsWithId(REAL, 'TH122')).toBe(false)
    expect(fileNameStartsWithId('TH888_A_B 2026-07-21-2026-08-20.pdf', 'TH88')).toBe(false)
  })

  it('accepts any separator after the ID', () => {
    for (const separator of ['_', ' ', '-', '.', '(']) {
      expect(
        fileNameStartsWithId(`TH1226${separator}rest 2026-07-21-2026-08-20.pdf`, 'TH1226')
      ).toBe(true)
    }
  })

  it('says no to an empty ID rather than matching everything', () => {
    expect(fileNameStartsWithId(REAL, '')).toBe(false)
    expect(fileNameStartsWithId(REAL, '   ')).toBe(false)
  })
})

describe('match', () => {
  const suda = employee('TH1226', 'Suda', 'Wanyee')

  it('matches the real file to the real employee', () => {
    const { parsed, unparsed } = scan(REAL)
    const result = match([suda], parsed, unparsed)

    expect(result.rows[0]?.status).toBe('READY')
    expect(result.rows[0]?.pdf?.fileName).toBe(REAL)
    expect(result.period).toEqual({ start: '2026-07-20', end: '2026-08-21' })
  })

  it('matches a whole folder in the underscore form, numeric IDs and all', () => {
    const people = [
      employee('1205', 'Narissara', 'Saejew'),
      employee('1206', 'Somchai', 'Jaidee'),
      employee('1250', 'Malee', 'Rungrote')
    ]
    const { parsed, unparsed } = scan(
      '1205_Narissara_Saejew_nickname_ 2026-07-20_2026-08-21.pdf',
      // No nickname on this one — the middle is allowed to be shorter.
      '1206_Somchai_Jaidee_ 2026-07-20_2026-08-21.pdf',
      '1250_Malee_Rungrote_may_ 2026-07-20_2026-08-21.pdf'
    )
    const result = match(people, parsed, unparsed)

    expect(result.counts.READY).toBe(3)
    expect(result.orphans).toEqual([])
    expect(result.period).toEqual({ start: '2026-07-20', end: '2026-08-21' })
    // 1205 must not have taken 1250's file, nor the other way round.
    expect(result.rows[0]?.pdf?.fileName).toContain('Narissara')
    expect(result.rows[2]?.pdf?.fileName).toContain('Malee')
  })

  it('matches a whole realistic folder', () => {
    const people = [
      employee('TH1065', 'Piyatida', 'Kalaboot'),
      employee('TH1226', 'Suda', 'Wanyee'),
      employee('TH5002', 'Surasak', 'Nakngam'),
      employee('MM144', 'Thandar', 'Aung'),
      employee('TH1180', 'Quazi', 'Ehsan Hossain')
    ]
    const { parsed, unparsed } = scan(
      `TH1065_Piyatida_Kalaboot_(a1) ${PERIOD}.pdf`,
      `TH1226_Suda_Wanyee_(s6URK4) ${PERIOD}.pdf`,
      `TH5002_Surasak_Nakngam_Sak_${PERIOD}.pdf`,
      `MM144_Thandar_Aung_(mm) ${PERIOD}.pdf`,
      `TH1180_Quazi_Ehsan Hossain_(q) ${PERIOD}.pdf`
    )
    const result = match(people, parsed, unparsed)

    expect(result.counts.READY).toBe(5)
    expect(sendableRows(result)).toHaveLength(5)
    expect(result.orphans).toEqual([])
  })

  it('never gives one employee another employee file', () => {
    const { parsed, unparsed } = scan(REAL)
    const result = match([employee('TH1', 'Someone', 'Else')], parsed, unparsed)

    expect(result.rows[0]?.status).toBe('MISSING_PDF')
    expect(result.orphans).toHaveLength(1)
    expect(sendableRows(result)).toHaveLength(0)
  })

  it('refuses to choose when two files start with the same ID', () => {
    const { parsed, unparsed } = scan(
      `TH1226_Suda_Wanyee_(a) ${PERIOD}.pdf`,
      `TH1226_Suda_Wanyee_(b) ${PERIOD}.pdf`
    )
    const result = match([suda], parsed, unparsed)

    expect(result.rows[0]?.status).toBe('DUPLICATE_PDF')
    expect(result.rows[0]?.candidates).toHaveLength(2)
    expect(sendableRows(result)).toHaveLength(0)
  })

  it('blocks a file whose name belongs to somebody else', () => {
    const { parsed, unparsed } = scan(`TH1226_Somchai_Jaidee_(x) ${PERIOD}.pdf`)
    const result = match([suda], parsed, unparsed)

    expect(result.rows[0]?.status).toBe('NAME_MISMATCH')
    expect(result.rows[0]?.pdf).toBeNull()
  })

  it('accepts a descriptor that separates the name differently', () => {
    for (const descriptor of [
      '_Suda_Wanyee_(x)',
      ' Suda Wanyee (x)',
      '-Suda-Wanyee',
      '_SUDA_WANYEE_'
    ]) {
      const { parsed, unparsed } = scan(`TH1226${descriptor} ${PERIOD}.pdf`)
      expect(match([suda], parsed, unparsed).rows[0]?.status).toBe('READY')
    }
  })

  it('does not block when the file carries no name at all', () => {
    const { parsed, unparsed } = scan(`TH1226 ${PERIOD}.pdf`)
    expect(match([suda], parsed, unparsed).rows[0]?.status).toBe('READY')
  })

  it('keeps a hyphenated surname matching', () => {
    const { parsed, unparsed } = scan(`TH1203_Wipawadee_Lar-on_(x) ${PERIOD}.pdf`)
    const result = match([employee('TH1203', 'Wipawadee', 'Lar-on')], parsed, unparsed)
    expect(result.rows[0]?.status).toBe('READY')
  })

  it('keeps a multi-word surname matching', () => {
    const { parsed, unparsed } = scan(`TH1180_Quazi_Ehsan Hossain_(q) ${PERIOD}.pdf`)
    const result = match([employee('TH1180', 'Quazi', 'Ehsan Hossain')], parsed, unparsed)
    expect(result.rows[0]?.status).toBe('READY')
  })

  it('reports a missing PDF in words the operator can act on', () => {
    const result = match([suda], [], [])
    expect(result.rows[0]?.status).toBe('MISSING_PDF')
    expect(result.rows[0]?.reason).toContain('TH1226')
    expect(result.rows[0]?.reason).not.toContain('MISSING_PDF')
  })

  it('turns an unreadable file name into an attributed message', () => {
    const { parsed, unparsed } = scan('TH1226_Suda_Wanyee.pdf')
    const result = match([suda], parsed, unparsed)

    expect(result.rows[0]?.status).toBe('INVALID_PDF_FILENAME')
    expect(result.rows[0]?.reason).toContain('TH1226')
    expect(result.rows[0]?.reason).toContain('attendance period')
  })

  it('lists files belonging to nobody on the list', () => {
    const { parsed, unparsed } = scan(REAL, `TH7777_Nobody_Here_(x) ${PERIOD}.pdf`)
    const result = match([suda], parsed, unparsed)
    expect(result.orphans.map((o) => o.employeeId)).toEqual(['TH7777'])
  })

  it('counts every status', () => {
    const people = [
      employee('TH1', 'A', 'One'),
      employee('TH2', 'B', 'Two'),
      employee('TH3', 'C', 'Three')
    ]
    const { parsed, unparsed } = scan(
      `TH1_A_One_(x) ${PERIOD}.pdf`,
      `TH2_Wrong_Person_(x) ${PERIOD}.pdf`
    )
    const result = match(people, parsed, unparsed)

    expect(result.counts.READY).toBe(1)
    expect(result.counts.NAME_MISMATCH).toBe(1)
    expect(result.counts.MISSING_PDF).toBe(1)
  })

  it('flags a folder holding two different periods instead of picking one', () => {
    const { parsed, unparsed } = scan(
      `TH1_A_One_(x) ${PERIOD}.pdf`,
      `TH2_B_Two_(x) 2026-08-21-2026-09-20.pdf`
    )
    const result = match(
      [employee('TH1', 'A', 'One'), employee('TH2', 'B', 'Two')],
      parsed,
      unparsed
    )
    expect(result.period).toBeNull()
    expect(result.mixedPeriods).toHaveLength(2)
  })

  it('only ever offers READY rows for sending', () => {
    const people = [employee('TH1', 'A', 'One'), employee('TH2', 'B', 'Two')]
    const { parsed, unparsed } = scan(`TH1_A_One_(x) ${PERIOD}.pdf`)
    const sendable = sendableRows(match(people, parsed, unparsed))

    expect(sendable).toHaveLength(1)
    expect(sendable[0]?.employee.employeeId).toBe('TH1')
    expect(sendable.every((row) => row.pdf !== null)).toBe(true)
  })
})

// ===========================================================================
// Reporting month
// ===========================================================================

describe('Buddhist Era and Thai months', () => {
  it('converts the year', () => {
    expect(toBuddhistEra(2026)).toBe(2569)
    expect(toBuddhistEra(2027)).toBe(2570)
  })

  it('names all twelve months', () => {
    expect(thaiMonthName(1)).toBe('มกราคม')
    expect(thaiMonthName(7)).toBe('กรกฎาคม')
    expect(thaiMonthName(8)).toBe('สิงหาคม')
    expect(thaiMonthName(12)).toBe('ธันวาคม')
  })

  it('refuses a month that does not exist', () => {
    expect(() => thaiMonthName(0)).toThrow()
    expect(() => thaiMonthName(13)).toThrow()
  })
})

describe('reportingMonth', () => {
  /**
   * Both cases were given by the client and confirmed on 2026-08-21. They are
   * the specification: if the rule is ever changed back to the start date,
   * these are the tests that must change with it.
   */
  it('reports 21 Jul – 20 Aug 2026 as สิงหาคม 2569', () => {
    expect(reportingMonth({ start: '2026-07-21', end: '2026-08-20' }).label).toBe(
      'สิงหาคม 2569'
    )
  })

  it('reports 21 Dec 2026 – 20 Jan 2027 as มกราคม 2570, crossing the year', () => {
    expect(reportingMonth({ start: '2026-12-21', end: '2027-01-20' }).label).toBe(
      'มกราคม 2570'
    )
  })

  it('reports 20 Jul – 21 Aug 2026 as สิงหาคม 2569 too', () => {
    expect(reportingMonth({ start: '2026-07-20', end: '2026-08-21' }).label).toBe(
      'สิงหาคม 2569'
    )
  })

  it('handles a plain calendar month', () => {
    expect(reportingMonth({ start: '2026-08-01', end: '2026-08-31' }).label).toBe(
      'สิงหาคม 2569'
    )
  })
})

describe('wording', () => {
  const period = { start: '2026-07-21', end: '2026-08-20' }

  it('builds the subject line', () => {
    expect(subjectFor(period)).toBe('บันทึกเวลา เข้า-ออก งาน สิงหาคม 2569')
  })

  it('builds the large line that goes into the message body', () => {
    expect(headingFor(period)).toBe('สรุปตารางเวลาการเข้า-ออกงาน ประจำเดือนสิงหาคม 2569')
  })

  it('greets the recipient by name', () => {
    expect(greetingFor('Suda Wanyee')).toBe('เรียนคุณ Suda Wanyee')
  })

  it('changes with the period rather than being hard-coded', () => {
    expect(subjectFor({ start: '2026-12-21', end: '2027-01-20' })).toBe(
      'บันทึกเวลา เข้า-ออก งาน มกราคม 2570'
    )
  })
})

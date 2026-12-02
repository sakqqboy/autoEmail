import { describe, expect, it } from 'vitest'
import { detectColumns, normaliseHeader } from '@core/employees/columns'
import { namesMatch, splitName } from '@core/employees/names'
import { countIssues, importEmployees, type RawTable } from '@core/employees/import'
import { decodeCsv } from '@core/employees/read'

/**
 * Header rows taken verbatim from the two real workbooks, trailing space and
 * all — the trailing space in `'ID '` is the whole reason column detection
 * normalises rather than compares exactly.
 */
const REAL_SEND_LIST_HEADER = ['e-mail', 'Name', 'ID ']
const REAL_MASTER_HEADER = [
  'No.',
  'Remark',
  'Employee No.',
  'Nick Name',
  'Employee name',
  'ชื่อ-สกุล ภาษาไทย',
  'Department',
  'Email Address (TCF)'
]

function table(header: string[], rows: string[][]): RawTable {
  return {
    header,
    rows: rows.map((cells, i) => ({ sourceRow: i + 2, cells })),
    fileName: 'test.xlsx',
    sheetName: 'Sheet1'
  }
}

// ---------------------------------------------------------------------------

describe('normaliseHeader', () => {
  it('ignores case, punctuation and stray spacing', () => {
    expect(normaliseHeader('ID ')).toBe('id')
    expect(normaliseHeader('e-mail')).toBe('email')
    expect(normaliseHeader('Employee No.')).toBe('employeeno')
    expect(normaliseHeader('Email Address (TCF)')).toBe('emailaddresstcf')
  })

  it('keeps Thai headers intact', () => {
    expect(normaliseHeader('รหัสพนักงาน')).toBe('รหัสพนักงาน')
  })
})

describe('detectColumns', () => {
  it('reads the real send list header', () => {
    const result = detectColumns(REAL_SEND_LIST_HEADER)
    expect(result.ok).toBe(true)
    expect(result.columns?.email.index).toBe(0)
    expect(result.columns?.name.index).toBe(1)
    expect(result.columns?.employeeId?.index).toBe(2)
    // The header is reported exactly as the file spelled it, space included.
    expect(result.columns?.employeeId?.header).toBe('ID')
  })

  it('reads the HR master header, preferring Employee No. over No.', () => {
    const result = detectColumns(REAL_MASTER_HEADER)
    expect(result.ok).toBe(true)
    expect(result.columns?.employeeId?.index).toBe(2)
    expect(result.columns?.name.index).toBe(4)
    expect(result.columns?.email.index).toBe(7)
  })

  it('never lets one column serve two fields', () => {
    const result = detectColumns(['Name', 'Employee name', 'ID', 'email'])
    expect(result.ok).toBe(true)
    expect(result.columns?.name.index).toBe(1)
  })

  it('reports what is missing rather than guessing', () => {
    const result = detectColumns(['Name', 'e-mail'])
    expect(result.ok).toBe(false)
    expect(result.missing).toEqual(['employeeId'])
  })
})

// ---------------------------------------------------------------------------

describe('splitName', () => {
  it('trims the leading space the real file has on 35 of 48 rows', () => {
    expect(splitName(' Surasak Nakngam')).toEqual({
      fullName: 'Surasak Nakngam',
      firstName: 'Surasak',
      lastName: 'Nakngam'
    })
  })

  it('gives every word after the first to the surname', () => {
    expect(splitName('Quazi Ehsan Hossain').lastName).toBe('Ehsan Hossain')
    expect(splitName('Williamakira Gatanseehatrai Watanabe').lastName).toBe(
      'Gatanseehatrai Watanabe'
    )
  })

  it('keeps a hyphenated surname whole', () => {
    expect(splitName('Wipawadee Lar-on').lastName).toBe('Lar-on')
  })

  it('strips a courtesy title, spaced or glued on', () => {
    expect(splitName('Mr. Surasak Nakngam').firstName).toBe('Surasak')
    expect(splitName('Mr.Shuhei Takahashi').firstName).toBe('Shuhei')
    expect(splitName('Ms.Preamrutai Jeensorn').lastName).toBe('Jeensorn')
  })

  it('does not mistake a name that merely starts with those letters', () => {
    expect(splitName('Missaka Perera').firstName).toBe('Missaka')
    expect(splitName('Drake Wilson').firstName).toBe('Drake')
  })

  it('handles a single-word name without inventing a surname', () => {
    expect(splitName('Somchai')).toEqual({
      fullName: 'Somchai',
      firstName: 'Somchai',
      lastName: ''
    })
  })

  it('handles an empty cell', () => {
    expect(splitName('   ').fullName).toBe('')
  })
})

describe('namesMatch', () => {
  it('ignores case and spacing', () => {
    expect(namesMatch('Surasak', 'surasak')).toBe(true)
    expect(namesMatch(' Nakngam ', 'Nakngam')).toBe(true)
  })

  it('still says no when the spelling differs', () => {
    expect(namesMatch('Thongdee', 'Thongdi')).toBe(false)
  })
})

// ---------------------------------------------------------------------------

describe('importEmployees', () => {
  it('imports the real shape of row 5 of the send list', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['ssurasak@tokyoconsultingfirmthailand.com', ' Surasak Nakngam', 'TH5002']
      ])
    )

    expect(result.issues).toEqual([])
    expect(result.employees).toHaveLength(1)
    expect(result.employees[0]).toMatchObject({
      employeeId: 'TH5002',
      email: 'ssurasak@tokyoconsultingfirmthailand.com',
      fullName: 'Surasak Nakngam',
      firstName: 'Surasak',
      lastName: 'Nakngam'
    })
  })

  it('keeps the employee ID exactly as written, prefix and all', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['a@b.com', 'A B', 'TH5002'],
        ['c@d.com', 'C D', 'MM123']
      ])
    )
    expect(result.employees.map((e) => e.employeeId)).toEqual(['TH5002', 'MM123'])
  })

  it('rejects a row with no employee ID', () => {
    const result = importEmployees(table(REAL_SEND_LIST_HEADER, [['a@b.com', 'A B', '']]))
    expect(result.employees).toHaveLength(0)
    expect(result.issues[0]).toMatchObject({ field: 'employeeId', severity: 'error' })
  })

  it('rejects an invalid email and names the row', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['ok@example.com', 'A B', 'TH1'],
        ['wsuchada@tokyoconsulting', 'C D', 'TH2']
      ])
    )
    expect(result.employees).toHaveLength(1)
    const issue = result.issues.find((i) => i.field === 'email')
    expect(issue?.sourceRow).toBe(3)
    expect(issue?.value).toBe('wsuchada@tokyoconsulting')
  })

  it('drops every row of a duplicated ID, not just the later one', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['a@b.com', 'A B', 'TH5002'],
        ['c@d.com', 'C D', 'TH5002'],
        ['e@f.com', 'E F', 'TH5003']
      ])
    )
    expect(result.employees.map((e) => e.employeeId)).toEqual(['TH5003'])
    expect(result.issues.filter((i) => i.field === 'employeeId')).toHaveLength(2)
    expect(result.issues[0]?.message).toContain('rows 2 and 3')
  })

  it('treats a duplicated ID as the same regardless of case', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['a@b.com', 'A B', 'TH5002'],
        ['c@d.com', 'C D', 'th5002']
      ])
    )
    expect(result.employees).toHaveLength(0)
  })

  it('drops both rows of a duplicated email', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['Same@Example.com', 'A B', 'TH1'],
        ['same@example.com', 'C D', 'TH2']
      ])
    )
    expect(result.employees).toHaveLength(0)
    expect(result.issues.filter((i) => i.field === 'email')).toHaveLength(2)
  })

  it('warns about a one-word name but still imports the row', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [['a@b.com', 'Somchai', 'TH1']])
    )
    expect(result.employees).toHaveLength(1)
    expect(countIssues(result.issues)).toEqual({ errors: 0, warnings: 1 })
  })

  it('skips blank spacing rows without counting or complaining', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [
        ['a@b.com', 'A B', 'TH1'],
        ['', '', ''],
        ['c@d.com', 'C D', 'TH2']
      ])
    )
    expect(result.totalRows).toBe(2)
    expect(result.issues).toEqual([])
  })

  it('refuses a file with no ID column and says what it found', () => {
    const result = importEmployees(table(['Name', 'e-mail'], [['A B', 'a@b.com']]))
    expect(result.employees).toEqual([])
    expect(result.issues[0]?.field).toBe('file')
    expect(result.issues[0]?.message).toContain('employee ID column')
    expect(result.issues[0]?.message).toContain('Name, e-mail')
  })

  it('reports the column headers it settled on', () => {
    const result = importEmployees(
      table(REAL_SEND_LIST_HEADER, [['a@b.com', 'A B', 'TH1']])
    )
    expect(result.columns).toEqual({ employeeId: 'ID', email: 'e-mail', name: 'Name' })
  })
})

// ---------------------------------------------------------------------------

describe('decodeCsv', () => {
  const thai = 'ชื่อ,อีเมล\nสุรศักดิ์,a@b.com'

  it('reads UTF-8 with a byte-order mark', () => {
    const buffer = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(thai, 'utf-8')])
    expect(decodeCsv(buffer)).toBe(thai)
  })

  it('reads plain UTF-8', () => {
    expect(decodeCsv(Buffer.from(thai, 'utf-8'))).toBe(thai)
  })

  it('falls back to Windows-874 when the bytes are not valid UTF-8', () => {
    // 'สุรศักดิ์' as Excel would write it in the Thai code page.
    const cp874 = Buffer.from([0xca, 0xd8, 0xc3, 0xc8, 0xd1, 0xa1, 0xb4, 0xd4, 0xec])
    expect(decodeCsv(cp874)).toBe('สุรศักดิ์')
  })

  it('does not mistake ASCII for Windows-874', () => {
    expect(decodeCsv(Buffer.from('id,name\nTH1,Surasak', 'ascii'))).toBe('id,name\nTH1,Surasak')
  })
})

describe('detectColumns when the ID is optional', () => {
  it('accepts a header with no ID column at all', () => {
    const result = detectColumns(['Name', 'e-mail'], { employeeIdRequired: false })

    expect(result.ok).toBe(true)
    expect(result.columns?.employeeId).toBeUndefined()
    expect(result.columns?.name.index).toBe(0)
    expect(result.columns?.email.index).toBe(1)
  })

  it('still refuses that header when the ID is required', () => {
    const result = detectColumns(['Name', 'e-mail'])

    expect(result.ok).toBe(false)
    expect(result.missing).toEqual(['employeeId'])
  })

  it('still finds the ID column when the file has one', () => {
    const result = detectColumns(['ID', 'Name', 'e-mail'], { employeeIdRequired: false })
    expect(result.columns?.employeeId?.index).toBe(0)
  })
})

describe('the name column, on the lists this office actually keeps', () => {
  /**
   * Every header below was read off a real file on the operator's machine on
   * 2026-08-27, after `alluser.xlsx` was refused and nobody could see why.
   */

  it('reads EngName, which is all `alluser.xlsx` calls it', () => {
    const result = detectColumns(['EngName', 'Email'], { employeeIdRequired: false })

    expect(result.ok).toBe(true)
    expect(result.columns?.name.header).toBe('EngName')
    expect(result.columns?.email.header).toBe('Email')
  })

  it('takes the English name over the Thai one when a file has both', () => {
    // The department files are laid out exactly like this. Documents are named
    // in roman letters, so choosing the Thai column would match nothing at all
    // — and would do it silently, as "no file found" against every row.
    const result = detectColumns(
      ['Thai name', 'English name', 'Position', 'Department', 'Tel', 'Email'],
      { employeeIdRequired: false }
    )

    expect(result.columns?.name.header).toBe('English name')
  })

  it('does the same when the columns arrive in a different order', () => {
    const result = detectColumns(
      ['Email', 'Thai name', 'English name', 'Tel', 'Department', 'Position'],
      { employeeIdRequired: false }
    )

    expect(result.columns?.name.header).toBe('English name')
    expect(result.columns?.email.header).toBe('Email')
  })

  it('falls back to a Thai-only column rather than refusing the file', () => {
    const result = detectColumns(['Thai name', 'Email'], { employeeIdRequired: false })

    expect(result.ok).toBe(true)
    expect(result.columns?.name.header).toBe('Thai name')
  })

  it('still prefers Employee name on the HR master, which has no English column', () => {
    const result = detectColumns(REAL_MASTER_HEADER)
    expect(result.columns?.name.header).toBe('Employee name')
  })
})

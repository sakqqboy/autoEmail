import { describe, expect, it } from 'vitest'
import { employeeKey, type Employee } from '../src/shared/types'
import { importEmployees, type RawTable } from '../src/core/employees/import'
import type { DocumentFile } from '../src/shared/documents'
import {
  matchDocuments,
  sendableDocumentRows,
  weakMatches,
  withoutExtension
} from '../src/core/documents/match'
import {
  bodyParagraphs,
  documentGreeting,
  draftProblem,
  MAX_BODY_LENGTH,
  MAX_SUBJECT_LENGTH
} from '../src/shared/documents'

/**
 * Matching documents to people by name.
 *
 * This is the part of Document Mail Sender that can send one person's document
 * to another, so it gets the most tests in the project after the attendance
 * matcher. The cases below are in three groups: the client's own examples,
 * which must work; the collisions two people with similar names produce, which
 * must be refused; and the ways a file name can be almost-right.
 */

function employee(employeeId: string, fullName: string): Employee {
  const [firstName = '', ...rest] = fullName.split(' ')
  return {
    sourceRow: 2,
    employeeId,
    email: `${firstName.toLowerCase()}@example.com`,
    fullName,
    firstName,
    lastName: rest.join(' ')
  }
}

function file(fileName: string): DocumentFile {
  return { fileName, size: 1024 }
}

const SURASAK = employee('5002', 'Surasak Nakngam')

describe('the client’s own examples', () => {
  // Given on 2026-08-27 as the shapes the file names actually come in.
  const accepted = [
    'Surasak_nakngam.pdf',
    'Surasaknakngam.pdf',
    'surasak nakngam.pdf',
    '5002_surasak.pdf'
  ]

  for (const fileName of accepted) {
    it(`matches ${fileName}`, () => {
      const result = matchDocuments([SURASAK], [file(fileName)])

      expect(result.rows[0]?.status).toBe('READY')
      expect(result.rows[0]?.file?.fileName).toBe(fileName)
      expect(result.unmatched).toEqual([])
    })
  }

  it('does not care about case anywhere', () => {
    const result = matchDocuments(
      [employee('TH5002', 'Surasak Nakngam')],
      [file('SURASAK_NAKNGAM.PDF')]
    )
    expect(result.rows[0]?.status).toBe('READY')
  })

  it('records how each one was matched', () => {
    const byName = matchDocuments([SURASAK], [file('Surasak_nakngam.pdf')])
    expect(byName.rows[0]?.confidence).toBe('full')

    const byId = matchDocuments([SURASAK], [file('5002_surasak.pdf')])
    expect(byId.rows[0]?.confidence).toBe('id')

    const byOneName = matchDocuments([SURASAK], [file('surasak.pdf')])
    expect(byOneName.rows[0]?.confidence).toBe('partial')
  })
})

describe('names in an order the list did not use', () => {
  it('accepts the surname first', () => {
    const result = matchDocuments([SURASAK], [file('Nakngam_Surasak.pdf')])
    expect(result.rows[0]?.status).toBe('READY')
    expect(result.rows[0]?.confidence).toBe('full')
  })

  it('accepts extra words around the name', () => {
    const result = matchDocuments(
      [SURASAK],
      [file('payslip_2026-08_Surasak_Nakngam_final.pdf')]
    )
    expect(result.rows[0]?.status).toBe('READY')
  })

  it('reads any extension, and none at all', () => {
    for (const fileName of ['Surasak_Nakngam.xlsx', 'Surasak_Nakngam.docx', 'Surasak_Nakngam']) {
      expect(matchDocuments([SURASAK], [file(fileName)]).rows[0]?.status).toBe('READY')
    }
  })
})

describe('two people the same file could belong to', () => {
  const nakngam = employee('5002', 'Surasak Nakngam')
  const jaidee = employee('5100', 'Surasak Jaidee')

  it('gives a first-name-only file to neither of them', () => {
    const result = matchDocuments([nakngam, jaidee], [file('surasak.pdf')])

    expect(result.rows.map((r) => r.status)).toEqual(['AMBIGUOUS_FILE', 'AMBIGUOUS_FILE'])
    expect(sendableDocumentRows(result)).toEqual([])
  })

  it('names the other person in the reason, so the operator can fix it', () => {
    const result = matchDocuments([nakngam, jaidee], [file('surasak.pdf')])
    expect(result.rows[0]?.reason).toContain('Surasak Jaidee')
    expect(result.rows[1]?.reason).toContain('Surasak Nakngam')
  })

  it('still gives each their own file when both names are there', () => {
    const result = matchDocuments(
      [nakngam, jaidee],
      [file('Surasak_Nakngam.pdf'), file('Surasak_Jaidee.pdf')]
    )

    expect(result.rows.map((r) => r.status)).toEqual(['READY', 'READY'])
    expect(result.rows[0]?.file?.fileName).toBe('Surasak_Nakngam.pdf')
    expect(result.rows[1]?.file?.fileName).toBe('Surasak_Jaidee.pdf')
  })

  it('prefers the full-name file over a first-name one for the same person', () => {
    // `surasak.pdf` fits only at `partial`; the full name outranks it, so the
    // weaker file is left over rather than making the row a duplicate.
    const result = matchDocuments([nakngam], [file('surasak.pdf'), file('Surasak_Nakngam.pdf')])

    expect(result.rows[0]?.status).toBe('READY')
    expect(result.rows[0]?.file?.fileName).toBe('Surasak_Nakngam.pdf')
    expect(result.unmatched.map((o) => o.fileName)).toEqual(['surasak.pdf'])
  })
})

describe('one name inside another', () => {
  const surasak = employee('5002', 'Surasak Nakngam')
  const surasakul = employee('5003', 'Surasakul Nakngam')

  it('does not let the shorter name take the longer one’s file', () => {
    const result = matchDocuments([surasak, surasakul], [file('Surasakul_Nakngam.pdf')])

    // `surasaknakngam` is not inside `surasakulnakngam`, so only one of them
    // reaches `full` and the file is not contested.
    expect(result.rows[0]?.status).toBe('MISSING_FILE')
    expect(result.rows[1]?.status).toBe('READY')
  })

  it('gives each of them the right file when both are present', () => {
    const result = matchDocuments(
      [surasak, surasakul],
      [file('Surasak_Nakngam.pdf'), file('Surasakul_Nakngam.pdf')]
    )
    expect(result.rows.map((r) => r.file?.fileName)).toEqual([
      'Surasak_Nakngam.pdf',
      'Surasakul_Nakngam.pdf'
    ])
  })
})

describe('the employee ID', () => {
  it('only counts as a whole token', () => {
    // `5002` sits inside `15002`, and reading it there is how a numeric ID
    // hands somebody else's document over.
    const result = matchDocuments([SURASAK], [file('15002_surachai.pdf')])
    expect(result.rows[0]?.status).toBe('MISSING_FILE')
  })

  it('is not enough on its own without a name', () => {
    const result = matchDocuments([SURASAK], [file('5002.pdf')])
    expect(result.rows[0]?.status).toBe('MISSING_FILE')
  })

  it('separates two people who share a first name', () => {
    const a = employee('5002', 'Surasak Nakngam')
    const b = employee('5100', 'Surasak Jaidee')

    const result = matchDocuments([a, b], [file('5002_surasak.pdf')])

    expect(result.rows[0]?.status).toBe('READY')
    expect(result.rows[0]?.confidence).toBe('id')
    // The other Surasak fits the same file only at `partial`, which is a
    // weaker rank, so the file is not contested.
    expect(result.rows[1]?.status).toBe('MISSING_FILE')
  })
})

describe('more than one file for the same person', () => {
  it('refuses rather than choosing', () => {
    const result = matchDocuments(
      [SURASAK],
      [file('Surasak_Nakngam.pdf'), file('Surasak_Nakngam_v2.pdf')]
    )

    expect(result.rows[0]?.status).toBe('DUPLICATE_FILE')
    expect(result.rows[0]?.file).toBeNull()
    expect(result.rows[0]?.candidates).toHaveLength(2)
  })
})

describe('a single-word name', () => {
  const madonna = employee('7001', 'Thandar')

  it('can never reach a full match, because there is nothing to confirm it', () => {
    const result = matchDocuments([madonna], [file('Thandar.pdf')])
    expect(result.rows[0]?.status).toBe('READY')
    expect(result.rows[0]?.confidence).toBe('partial')
  })

  it('is refused as soon as anybody else shares that name', () => {
    const other = employee('7002', 'Thandar Aung')
    const result = matchDocuments([madonna, other], [file('Thandar.pdf')])
    expect(result.rows.map((r) => r.status)).toEqual(['AMBIGUOUS_FILE', 'AMBIGUOUS_FILE'])
  })
})

describe('what is left over', () => {
  it('reports every file nobody is being sent', () => {
    const result = matchDocuments([SURASAK], [file('Surasak_Nakngam.pdf'), file('notes.txt')])

    expect(result.rows[0]?.status).toBe('READY')
    expect(result.unmatched.map((o) => o.fileName)).toEqual(['notes.txt'])
    expect(result.totalFiles).toBe(2)
  })

  it('counts every status', () => {
    const result = matchDocuments(
      [SURASAK, employee('5100', 'Ploy Wongsawat')],
      [file('Surasak_Nakngam.pdf')]
    )

    expect(result.counts.READY).toBe(1)
    expect(result.counts.MISSING_FILE).toBe(1)
  })

  it('has nothing to send when the folder is empty', () => {
    const result = matchDocuments([SURASAK], [])
    expect(result.rows[0]?.status).toBe('MISSING_FILE')
    expect(sendableDocumentRows(result)).toEqual([])
  })
})

describe('weak matches', () => {
  it('are listed so the review screen can point at them', () => {
    const result = matchDocuments(
      [SURASAK, employee('6001', 'Ploy Wongsawat')],
      [file('surasak.pdf'), file('Ploy_Wongsawat.pdf')]
    )

    expect(weakMatches(result).map((r) => r.employee.employeeId)).toEqual(['5002'])
  })
})

describe('withoutExtension', () => {
  it('drops the last extension and nothing else', () => {
    expect(withoutExtension('Surasak_Nakngam.pdf')).toBe('Surasak_Nakngam')
    expect(withoutExtension('report.2026.xlsx')).toBe('report.2026')
    expect(withoutExtension('Surasak')).toBe('Surasak')
    // A leading dot is the whole name of a hidden file, not an extension.
    expect(withoutExtension('.gitignore')).toBe('.gitignore')
  })
})

describe('the message', () => {
  it('greets the recipient by name', () => {
    expect(documentGreeting('Surasak Nakngam')).toBe('เรียนคุณ Surasak Nakngam')
  })

  it('needs a subject and a message, and says which is missing', () => {
    expect(draftProblem({ subject: '', body: 'x' })).toContain('subject')
    expect(draftProblem({ subject: '   ', body: 'x' })).toContain('subject')
    expect(draftProblem({ subject: 'สลิปเงินเดือน', body: '' })).toContain('message')
    expect(draftProblem({ subject: 'สลิปเงินเดือน', body: 'เรียนมาเพื่อทราบ' })).toBeNull()
  })

  it('complains about the subject first, because it is the first field', () => {
    // Being told about the second problem while the first is still wrong means
    // being told twice.
    expect(draftProblem({ subject: '', body: '' })).toContain('subject')
  })

  it('refuses a subject too long for a mail client to show', () => {
    expect(
      draftProblem({ subject: 'ก'.repeat(MAX_SUBJECT_LENGTH + 1), body: 'x' })
    ).not.toBeNull()
  })

  it('refuses a message longer than the field allows', () => {
    expect(draftProblem({ subject: 'x', body: 'ก'.repeat(MAX_BODY_LENGTH + 1) })).not.toBeNull()
  })
})

describe('the body the operator typed', () => {
  it('keeps its paragraphs, and its line breaks inside them', () => {
    const typed = ['first line', 'second line', '', 'a new paragraph'].join('\n')

    expect(bodyParagraphs(typed)).toEqual([['first line', 'second line'], ['a new paragraph']])
  })

  it('treats any run of blank lines as one paragraph break', () => {
    expect(bodyParagraphs('one\n\n\n\ntwo')).toEqual([['one'], ['two']])
  })

  it('reads a file saved with Windows line endings', () => {
    expect(bodyParagraphs('one\r\n\r\ntwo')).toEqual([['one'], ['two']])
  })

  it('is empty when nothing but whitespace was typed', () => {
    expect(bodyParagraphs('   \n  \n ')).toEqual([])
  })
})

describe('a list with no employee ID column', () => {
  /**
   * The client's lists do not all carry one, and this tool does not need it:
   * it matches on the person's name. Attendance Mail Sender still refuses such
   * a list, because the ID is the only thing it matches on.
   */
  function table(header: string[], rows: string[][]): RawTable {
    return {
      header,
      rows: rows.map((cells, index) => ({ sourceRow: index + 2, cells })),
      fileName: 'people.xlsx',
      sheetName: 'Sheet1'
    }
  }

  const NAMES_AND_ADDRESSES = table(
    ['Name', 'e-mail'],
    [
      ['Surasak Nakngam', 'ssurasak@example.com'],
      ['Ploy Wongsawat', 'ploy@example.com']
    ]
  )

  it('is read without complaint when the ID is optional', () => {
    const result = importEmployees(NAMES_AND_ADDRESSES, { employeeIdRequired: false })

    expect(result.issues).toEqual([])
    expect(result.employees).toHaveLength(2)
    expect(result.employees.map((e) => e.employeeId)).toEqual(['', ''])
  })

  it('is still refused by the tool that matches on the ID', () => {
    const result = importEmployees(NAMES_AND_ADDRESSES)

    expect(result.employees).toEqual([])
    expect(result.issues[0]?.message).toContain('employee ID column')
  })

  it('does not treat every blank ID as a duplicate of every other', () => {
    // The rows all share the ID `''`. Grouping on it without a guard would
    // reject the entire file — every row is "involved in a duplicate".
    const result = importEmployees(NAMES_AND_ADDRESSES, { employeeIdRequired: false })
    expect(result.employees).toHaveLength(2)
  })

  it('gives every row a distinct identity anyway', () => {
    // `runRows` and the record of who has been sent are keyed by this. Twelve
    // rows sharing one key is twelve people sharing one outcome.
    const { employees } = importEmployees(NAMES_AND_ADDRESSES, { employeeIdRequired: false })
    const keys = employees.map(employeeKey)

    expect(new Set(keys).size).toBe(employees.length)
    expect(keys).toEqual(['ssurasak@example.com', 'ploy@example.com'])
  })

  it('prefers the ID for identity when there is one', () => {
    expect(employeeKey(employee('5002', 'Surasak Nakngam'))).toBe('5002')
  })

  it('matches those rows on the name alone', () => {
    const { employees } = importEmployees(NAMES_AND_ADDRESSES, { employeeIdRequired: false })
    const result = matchDocuments(employees, [
      file('Surasak_Nakngam.pdf'),
      file('Ploy_Wongsawat.pdf')
    ])

    expect(result.rows.map((r) => r.status)).toEqual(['READY', 'READY'])
    expect(result.rows.map((r) => r.confidence)).toEqual(['full', 'full'])
  })

  it('refuses a row with neither an ID nor a name', () => {
    // With no ID to fall back on there is nothing left to match, so what is a
    // warning for the attendance tool has to be a refusal here.
    const result = importEmployees(
      table(['Name', 'e-mail'], [['', 'nobody@example.com']]),
      { employeeIdRequired: false }
    )

    expect(result.employees).toEqual([])
    expect(result.issues[0]?.severity).toBe('error')
    expect(result.issues[0]?.message).toContain('no name and no employee ID')
  })

  it('still reads the ID column when the file happens to have one', () => {
    const result = importEmployees(
      table(
        ['ID', 'Name', 'e-mail'],
        [['5002', 'Surasak Nakngam', 'ssurasak@example.com']]
      ),
      { employeeIdRequired: false }
    )

    expect(result.employees[0]?.employeeId).toBe('5002')
    // And it is still used as evidence, which is the whole point of keeping it.
    const matched = matchDocuments(result.employees, [file('5002_surasak.pdf')])
    expect(matched.rows[0]?.confidence).toBe('id')
  })
})

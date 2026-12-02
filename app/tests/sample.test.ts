import { describe, expect, it } from 'vitest'
import {
  FILENAME_RULES,
  REJECTED_FILENAMES,
  SAMPLE_EMPLOYEES,
  SAMPLE_FILENAME,
  SAMPLE_FILENAME_PARTS,
  SAMPLE_HEADERS,
  SAMPLE_PDF_NAMES,
  SAMPLE_PERIOD,
  samplePdfName
} from '../src/shared/sample'
import { importEmployees, type RawTable } from '../src/core/employees/import'
import { classify } from '../src/core/pdf/scan'
import { match } from '../src/core/matching/match'
import { reportingMonth } from '../src/shared/thai'
import { readEmployeeTable } from '../src/core/employees/read'
import { writeEmployeeListTemplate } from '../src/main/employees/template'

/**
 * The worked example on the dashboard, checked against the real thing.
 *
 * `shared/sample.ts` is documentation: it tells the operator what a good
 * employee list looks like and what a PDF has to be called. Documentation that
 * describes a rule the program no longer follows is worse than none at all,
 * because it is believed. So every example is run through the actual importer
 * and the actual matcher here — the accepted names have to come back READY,
 * and the rejected ones have to be rejected.
 *
 * If the matching rules change, this fails, and the screen gets corrected
 * along with them.
 */

/** The sample rows, shaped the way `read.ts` hands a real file over. */
function sampleTable(): RawTable {
  return {
    header: [SAMPLE_HEADERS.employeeId, SAMPLE_HEADERS.email, SAMPLE_HEADERS.name],
    rows: SAMPLE_EMPLOYEES.map((employee, index) => ({
      sourceRow: index + 2,
      cells: [employee.employeeId, employee.email, employee.name]
    })),
    fileName: 'Employee list template.xlsx',
    sheetName: 'Employees'
  }
}

describe('the employee list template', () => {
  it('is read without a single complaint', () => {
    const result = importEmployees(sampleTable())

    expect(result.issues).toEqual([])
    expect(result.employees).toHaveLength(SAMPLE_EMPLOYEES.length)
  })

  it('has headers the column detector recognises', () => {
    const { columns } = importEmployees(sampleTable())

    expect(columns).toEqual({
      employeeId: SAMPLE_HEADERS.employeeId,
      email: SAMPLE_HEADERS.email,
      name: SAMPLE_HEADERS.name
    })
  })

  it('splits each single Name column into a first and last name', () => {
    const { employees } = importEmployees(sampleTable())

    expect(employees.map((e) => [e.firstName, e.lastName])).toEqual([
      ['Somchai', 'Jaidee'],
      ['Ploy', 'Wongsawat'],
      ['Thandar', 'Aung']
    ])
  })

  it('does not show only one employee-ID prefix', () => {
    // A template where every row began `TH` would suggest that was required.
    const prefixes = new Set(
      SAMPLE_EMPLOYEES.map((e) => e.employeeId.replace(/[0-9]+$/, ''))
    )
    expect(prefixes.size).toBeGreaterThan(1)
  })

  it('uses addresses that reach nobody', () => {
    for (const employee of SAMPLE_EMPLOYEES) {
      expect(employee.email.endsWith('@example.com')).toBe(true)
    }
  })
})

describe('the example PDF file names', () => {
  const employees = importEmployees(sampleTable()).employees

  it('match the sample employees, one file each', () => {
    const scan = classify(SAMPLE_PDF_NAMES)
    expect(scan.unparsed).toEqual([])

    const result = match(employees, scan.parsed, scan.unparsed)

    expect(result.rows.map((row) => row.status)).toEqual(['READY', 'READY', 'READY'])
    expect(result.orphans).toEqual([])
    expect(result.rows.map((row) => row.pdf?.fileName)).toEqual([
      samplePdfName(SAMPLE_EMPLOYEES[0]!),
      samplePdfName(SAMPLE_EMPLOYEES[1]!),
      samplePdfName(SAMPLE_EMPLOYEES[2]!)
    ])
  })

  it('carry the period the guide says they carry', () => {
    const scan = classify(SAMPLE_PDF_NAMES)
    const result = match(employees, scan.parsed, scan.unparsed)

    expect(result.period).toEqual({ start: SAMPLE_PERIOD.start, end: SAMPLE_PERIOD.end })
  })

  it('report the month the guide claims — the period’s end, not its start', () => {
    expect(reportingMonth(SAMPLE_PERIOD).label).toBe('สิงหาคม 2569')
  })
})

describe('the annotated example', () => {
  it('spells a name the matcher accepts', () => {
    const scan = classify([SAMPLE_FILENAME])
    expect(scan.unparsed).toEqual([])

    const result = match(importEmployees(sampleTable()).employees, scan.parsed, scan.unparsed)
    const row = result.rows.find((r) => r.employee.employeeId === 'TH1001')

    // The annotated example carries a nickname the plain one does not, which
    // is the point of showing it: the middle really can hold anything.
    expect(row?.status).toBe('READY')
    expect(row?.pdf?.fileName).toBe(SAMPLE_FILENAME)
  })

  it('labels every part of that name, and nothing else', () => {
    expect(SAMPLE_FILENAME_PARTS.map((p) => p.text).join('')).toBe(SAMPLE_FILENAME)
  })

  it('has a rule for each part the operator has to get right', () => {
    const explained = new Set(FILENAME_RULES.map((rule) => rule.about))
    expect(explained).toContain('id')
    expect(explained).toContain('period')
    expect(explained).toContain('middle')
  })
})

describe('the names the guide says will not work', () => {
  const employees = importEmployees(sampleTable()).employees

  for (const rejected of REJECTED_FILENAMES) {
    it(`refuses ${rejected.fileName} — ${rejected.why}`, () => {
      const scan = classify([rejected.fileName])
      const result = match(employees, scan.parsed, scan.unparsed)

      // However it fails — unreadable name, or a name that belongs to nobody —
      // what matters is that it never becomes an attachment.
      expect(result.rows.every((row) => row.status !== 'READY')).toBe(true)
      expect(result.rows.every((row) => row.pdf === null)).toBe(true)
    })
  }

  it('are all things a careless rename would actually produce', () => {
    // Guarding against a counter-example that is wrong for a second reason and
    // so does not demonstrate what it claims to.
    for (const rejected of REJECTED_FILENAMES) {
      expect(rejected.fileName.toLowerCase().endsWith('.pdf')).toBe(true)
      expect(rejected.why.trim()).not.toBe('')
    }
  })
})

describe('the downloadable workbook', () => {
  /**
   * The whole round trip: write the template, then read it back with the same
   * reader the application uses on a file the operator picked.
   *
   * This is the check that matters. Everything above tests the data; this
   * tests the file somebody actually receives — that the employee rows are on
   * the sheet the reader looks at, that the second sheet of guidance does not
   * get read as data, and that the result imports without a complaint.
   */
  it('reads back through the real importer with nothing to fix', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')

    const dir = await mkdtemp(join(tmpdir(), 'tcf-template-'))
    const path = join(dir, 'Employee list template.xlsx')

    try {
      await writeEmployeeListTemplate(path)

      const table = await readEmployeeTable(path)
      // Sheet 1 is the one the reader takes, and it holds only employees.
      expect(table.sheetName).toBe('Employees')

      const imported = importEmployees(table)

      expect(imported.issues).toEqual([])
      expect(imported.employees.map((e) => e.employeeId)).toEqual(
        SAMPLE_EMPLOYEES.map((e) => e.employeeId)
      )
      expect(imported.employees.map((e) => e.email)).toEqual(
        SAMPLE_EMPLOYEES.map((e) => e.email)
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('leaves the guidance on a sheet the reader never opens', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const ExcelJS = (await import('exceljs')).default

    const dir = await mkdtemp(join(tmpdir(), 'tcf-template-'))
    const path = join(dir, 'template.xlsx')

    try {
      await writeEmployeeListTemplate(path)

      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(path)

      expect(workbook.worksheets.map((s) => s.name)).toEqual([
        'Employees',
        'How to name the PDFs'
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

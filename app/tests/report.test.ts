import { describe, expect, it } from 'vitest'
import type { Employee, MatchedRow, MatchResult, RunRowState } from '@shared/types'
import { buildReport, suggestedFileName, summaryLines, toCsv } from '@core/report/build'

function employee(id: string, name: string): Employee {
  const [firstName, ...rest] = name.split(' ')
  return {
    sourceRow: 2,
    employeeId: id,
    email: `${id.toLowerCase()}@example.com`,
    fullName: name,
    firstName: firstName ?? '',
    lastName: rest.join(' ')
  }
}

function row(id: string, name: string, status: MatchedRow['status'], reason = ''): MatchedRow {
  const hasPdf = status === 'READY'
  return {
    employee: employee(id, name),
    status,
    pdf: hasPdf
      ? {
          fileName: `${id}_x.pdf`,
          employeeId: id,
          descriptor: '_x_y',
          period: { start: '2026-07-21', end: '2026-08-20' }
        }
      : null,
    candidates: [],
    reason
  }
}

const MATCH: MatchResult = {
  rows: [
    row('TH1', 'Alice One', 'READY'),
    row('TH2', 'Bob Two', 'READY'),
    row('TH3', 'Carol Three', 'READY'),
    row('TH4', 'Dan Four', 'MISSING_PDF', 'No attendance PDF was found for employee ID TH4.'),
    row('TH5', 'Eve Five', 'NAME_MISMATCH', 'The PDF is named Eve Six, but the list says Eve Five.')
  ],
  orphans: [],
  unparsed: [],
  period: { start: '2026-07-21', end: '2026-08-20' },
  mixedPeriods: [],
  counts: {
    READY: 3,
    MISSING_PDF: 1,
    INVALID_PDF_FILENAME: 0,
    DUPLICATE_PDF: 0,
    NAME_MISMATCH: 1,
    SENT: 0,
    FAILED: 0
  },
  totalPdfs: 3
}

const RUN_ROWS: Record<string, RunRowState> = {
  TH1: { status: 'sent', at: '2026-08-22T02:30:00.000Z' },
  TH2: { status: 'failed', at: '2026-08-22T02:30:02.000Z', message: 'The email server rejected this address — it may no longer exist.', detail: 'EENVELOPE · 550' },
  TH3: { status: 'waiting' }
}

const report = () =>
  buildReport({
    match: MATCH,
    runRows: RUN_ROWS,
    summary: null,
    senderName: 'Lalmisa Phacharahemwong',
    senderEmail: 'plalmisa@example.com',
    now: new Date('2026-08-22T03:00:00.000Z')
  })

describe('buildReport', () => {
  it('includes every employee, not only the ones that were sent', () => {
    expect(report().rows).toHaveLength(5)
  })

  it('counts what actually happened', () => {
    expect(report().totals).toMatchObject({
      totalEmployees: 5,
      matchedPdfs: 3,
      sent: 1,
      failed: 1,
      missingPdf: 1,
      otherProblems: 1,
      notAttempted: 1
    })
  })

  it('carries the failure reason across', () => {
    const failed = report().rows.find((r) => r.employeeId === 'TH2')
    expect(failed?.outcome).toBe('Failed')
    expect(failed?.reason).toContain('rejected this address')
    expect(failed?.at).not.toBe('')
  })

  it('explains why an employee was never eligible', () => {
    const missing = report().rows.find((r) => r.employeeId === 'TH4')
    expect(missing?.outcome).toBe('Not sent — no PDF found')
    expect(missing?.reason).toContain('TH4')
    expect(missing?.at).toBe('')
  })

  it('distinguishes ready-but-not-sent from never eligible', () => {
    const notAttempted = report().rows.find((r) => r.employeeId === 'TH3')
    expect(notAttempted?.outcome).toBe('Ready — not sent')
  })

  it('never writes an enum name into the report', () => {
    for (const r of report().rows) {
      expect(r.outcome).not.toMatch(/[A-Z]{2,}_[A-Z]/)
    }
  })

  it('records who it was sent from and for which period', () => {
    const built = report()
    expect(built.period).toBe('2026-07-21 to 2026-08-20')
    expect(built.senderEmail).toBe('plalmisa@example.com')
  })
})

describe('summaryLines', () => {
  it('leads with the facts somebody checking the run would want', () => {
    const labels = summaryLines(report()).map(([label]) => label)
    expect(labels).toContain('Attendance period')
    expect(labels).toContain('Successfully sent')
    expect(labels).toContain('Failed')
    // Worded for both tools since Document Mail Sender arrived: what is
    // missing is a file, and only one of the two sends PDFs.
    expect(labels).toContain('No file matched')
  })
})

describe('toCsv', () => {
  it('starts with a byte-order mark, so Excel reads Thai correctly', () => {
    expect(toCsv(report()).charCodeAt(0)).toBe(0xfeff)
  })

  it('has one line per employee under the header', () => {
    const csv = toCsv(report())
    const headerIndex = csv.split('\r\n').findIndex((l) => l.startsWith('Employee ID'))
    const dataLines = csv.split('\r\n').slice(headerIndex + 1).filter(Boolean)
    expect(dataLines).toHaveLength(5)
  })

  it('quotes a reason containing a comma rather than splitting the row', () => {
    const withComma = buildReport({
      match: MATCH,
      runRows: {
        TH1: { status: 'failed', message: 'Rejected, permanently, by the server.' }
      },
      summary: null,
      senderName: 'x',
      senderEmail: 'x@example.com'
    })
    const line = toCsv(withComma).split('\r\n').find((l) => l.startsWith('TH1'))
    expect(line).toContain('"Rejected, permanently, by the server."')
    expect(line?.split(',').length).toBeGreaterThan(3)
  })

  it('escapes a quote inside a value', () => {
    const withQuote = buildReport({
      match: MATCH,
      runRows: { TH1: { status: 'failed', message: 'Server said "no".' } },
      summary: null,
      senderName: 'x',
      senderEmail: 'x@example.com'
    })
    expect(toCsv(withQuote)).toContain('"Server said ""no""."')
  })

  it('keeps Thai intact', () => {
    const thai = buildReport({
      match: {
        ...MATCH,
        rows: [row('TH9', 'สุรศักดิ์ นาคงาม', 'READY')]
      },
      runRows: {},
      summary: null,
      senderName: 'x',
      senderEmail: 'x@example.com'
    })
    expect(toCsv(thai)).toContain('สุรศักดิ์ นาคงาม')
  })
})

describe('suggestedFileName', () => {
  it('names the file after the period rather than making the operator invent one', () => {
    expect(suggestedFileName(report(), 'xlsx')).toMatch(/^attendance-report-\d+\.xlsx$/)
    expect(suggestedFileName(report(), 'csv')).toMatch(/\.csv$/)
  })
})

// ---------------------------------------------------------------------------
// Writing the file for real
// ---------------------------------------------------------------------------

describe('writeReport', () => {
  it('writes an .xlsx that reads back with every employee in it', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const ExcelJS = (await import('exceljs')).default
    const { writeReport } = await import('../src/main/report/write')

    const dir = await mkdtemp(join(tmpdir(), 'ams-report-'))
    const path = join(dir, 'report.xlsx')

    try {
      await writeReport(path, report())

      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(path)
      const sheet = workbook.worksheets[0]!

      const cells: string[] = []
      sheet.eachRow((r) => {
        r.eachCell((c) => cells.push(String(c.value ?? '')))
      })
      const all = cells.join('|')

      for (const id of ['TH1', 'TH2', 'TH3', 'TH4', 'TH5']) {
        expect(all).toContain(id)
      }
      expect(all).toContain('Successfully sent')
      expect(all).toContain('Failed')
      expect(all).toContain('rejected this address')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 30_000)

  it('writes a .csv when the chosen name ends in .csv', async () => {
    const { mkdtemp, readFile, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { writeReport } = await import('../src/main/report/write')

    const dir = await mkdtemp(join(tmpdir(), 'ams-report-'))
    const path = join(dir, 'report.csv')

    try {
      await writeReport(path, report())
      const text = await readFile(path, 'utf-8')
      expect(text.charCodeAt(0)).toBe(0xfeff)
      expect(text).toContain('Employee ID')
      expect(text).toContain('TH4')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

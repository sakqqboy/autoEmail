import type { Employee, EmployeeImport, ImportIssue } from '@shared/types'
import { detectColumns, describeMissingColumn } from './columns'
import { splitName } from './names'

/**
 * Turning rows of text into validated employees.
 *
 * This is pure: it takes strings and returns a result. Reading the .xlsx or
 * .csv happens in `read.ts`, which is the only part that touches the disk.
 */

export interface RawTable {
  /** Row 1 of the file. */
  header: string[]
  /**
   * Everything after the header, each with the row number it came from so
   * messages can say "Row 24" and mean it.
   */
  rows: { sourceRow: number; cells: string[] }[]
  fileName: string
  sheetName?: string
}

/** Deliberately permissive — this rejects nonsense, not unusual addresses. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Employee IDs seen so far are `TH5002`, `MM123`. Letters and digits only. */
const EMPLOYEE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export interface ImportOptions {
  /**
   * Whether a list without an employee ID column is refused.
   *
   * True for Attendance Mail Sender, which matches on the ID and has nothing
   * to work with without one. False for Document Mail Sender, which matches on
   * the person's name — there the ID is extra evidence when it is present and
   * simply absent when it is not.
   */
  employeeIdRequired?: boolean
}

export function importEmployees(
  table: RawTable,
  options: ImportOptions = {}
): EmployeeImport {
  const employeeIdRequired = options.employeeIdRequired ?? true
  const detection = detectColumns(table.header, { employeeIdRequired })

  if (!detection.ok || !detection.columns) {
    const wanted = detection.missing.map(describeMissingColumn).join(', and ')
    return {
      employees: [],
      issues: [
        {
          sourceRow: 0,
          severity: 'error',
          field: 'file',
          message:
            `This file cannot be used as an employee list: it is missing ${wanted}. ` +
            `The columns found were: ${detection.headers.filter(Boolean).join(', ') || '(none)'}.`
        }
      ],
      totalRows: 0,
      columns: { employeeId: '', email: '', name: '' },
      sheetName: table.sheetName,
      fileName: table.fileName
    }
  }

  const columns = detection.columns
  const issues: ImportIssue[] = []
  const candidates: Employee[] = []
  let totalRows = 0

  for (const { sourceRow, cells } of table.rows) {
    // Absent entirely when the file has no such column, which is allowed.
    const employeeId =
      columns.employeeId ? (cells[columns.employeeId.index] ?? '').trim() : ''
    const email = (cells[columns.email.index] ?? '').trim()
    const rawName = cells[columns.name.index] ?? ''

    // A row with nothing in any of the three columns is blank spacing, not a
    // person, and is not worth complaining about.
    if (employeeId === '' && email === '' && rawName.trim() === '') continue
    totalRows += 1

    const { fullName, firstName, lastName } = splitName(rawName)
    let rowIsUsable = true

    if (employeeId === '') {
      // Only a problem for the tool that matches on it. Where the ID is
      // optional a blank one is ordinary, and the name carries the row.
      if (employeeIdRequired) {
        issues.push({
          sourceRow,
          severity: 'error',
          field: 'employeeId',
          message: 'This row has no employee ID.'
        })
        rowIsUsable = false
      }
    } else if (employeeIdRequired && !EMPLOYEE_ID_PATTERN.test(employeeId)) {
      issues.push({
        sourceRow,
        severity: 'error',
        field: 'employeeId',
        message: 'This employee ID contains characters that cannot appear in a file name.',
        value: employeeId
      })
      rowIsUsable = false
    }

    if (email === '') {
      issues.push({
        sourceRow,
        severity: 'error',
        field: 'email',
        message: 'This row has no email address.'
      })
      rowIsUsable = false
    } else if (!EMAIL_PATTERN.test(email)) {
      issues.push({
        sourceRow,
        severity: 'error',
        field: 'email',
        message: 'This email address is not valid.',
        value: email
      })
      rowIsUsable = false
    }

    if (fullName === '') {
      // With no ID to fall back on, a nameless row cannot be matched at all,
      // so what is a warning for one tool is a refusal for the other.
      const nameIsTheOnlyHandle = !employeeIdRequired && employeeId === ''
      issues.push({
        sourceRow,
        severity: nameIsTheOnlyHandle ? 'error' : 'warning',
        field: 'name',
        message: nameIsTheOnlyHandle
          ? 'This row has no name and no employee ID, so nothing can be matched to it.'
          : 'This row has no name, so the PDF cannot be checked against it.'
      })
      if (nameIsTheOnlyHandle) rowIsUsable = false
    } else if (lastName === '') {
      issues.push({
        sourceRow,
        severity: 'warning',
        field: 'name',
        message:
          'This name is a single word, so only the first name can be checked against the PDF.',
        value: fullName
      })
    }

    if (rowIsUsable) {
      candidates.push({ sourceRow, employeeId, email, fullName, firstName, lastName })
    }
  }

  // Duplicates are checked across the whole file rather than row by row, so
  // both offending rows can be named in the message.
  const employees = rejectDuplicates(candidates, issues)

  return {
    employees,
    issues: issues.sort((a, b) => a.sourceRow - b.sourceRow),
    totalRows,
    columns: {
      employeeId: columns.employeeId?.header ?? '',
      email: columns.email.header,
      name: columns.name.header
    },
    sheetName: table.sheetName,
    fileName: table.fileName
  }
}

/**
 * Drops every row involved in a duplicate — including the first one.
 *
 * Keeping the first and dropping the rest would silently pick a winner, and
 * with an attendance report the cost of picking wrong is sending one person's
 * record to another. The operator resolves it in the spreadsheet instead.
 */
function rejectDuplicates(candidates: Employee[], issues: ImportIssue[]): Employee[] {
  const byId = groupBy(candidates, (e) => e.employeeId.toUpperCase())
  const byEmail = groupBy(candidates, (e) => e.email.toLowerCase())
  const rejected = new Set<number>()

  for (const [id, group] of byId) {
    // Rows with no ID are not duplicates of each other — a list without an ID
    // column would otherwise reject every one of its own rows.
    if (id === '' || group.length < 2) continue
    const rows = group.map((e) => e.sourceRow)
    for (const employee of group) {
      rejected.add(employee.sourceRow)
      issues.push({
        sourceRow: employee.sourceRow,
        severity: 'error',
        field: 'employeeId',
        message: `Employee ID ${employee.employeeId} appears on rows ${rows.join(' and ')}.`,
        value: employee.employeeId
      })
    }
  }

  for (const [, group] of byEmail) {
    if (group.length < 2) continue
    const rows = group.map((e) => e.sourceRow)
    for (const employee of group) {
      rejected.add(employee.sourceRow)
      issues.push({
        sourceRow: employee.sourceRow,
        severity: 'error',
        field: 'email',
        message: `This email address appears on rows ${rows.join(' and ')}.`,
        value: employee.email
      })
    }
  }

  return candidates.filter((e) => !rejected.has(e.sourceRow))
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    const existing = map.get(k)
    if (existing) existing.push(item)
    else map.set(k, [item])
  }
  return map
}

/** Convenience for the UI: how many issues of each severity. */
export function countIssues(issues: readonly ImportIssue[]): {
  errors: number
  warnings: number
} {
  return {
    errors: issues.filter((i) => i.severity === 'error').length,
    warnings: issues.filter((i) => i.severity === 'warning').length
  }
}

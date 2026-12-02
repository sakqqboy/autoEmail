import ExcelJS from 'exceljs'
import {
  FILENAME_RULES,
  REJECTED_FILENAMES,
  SAMPLE_EMPLOYEES,
  SAMPLE_HEADERS,
  SAMPLE_PDF_NAMES,
  samplePdfName
} from '../../shared/sample'

/**
 * Writes the employee-list template the dashboard offers for download.
 *
 * The rows and the rules come from `shared/sample.ts`, the same data the
 * screen draws, so the workbook and the screen cannot say different things.
 *
 * Two things about the layout are load-bearing rather than decorative:
 *
 * 1. **The employee rows are on the first sheet, and that sheet holds nothing
 *    else.** `core/employees/read.ts` reads `worksheets[0]`, treats row 1 as
 *    the header and every row after it as an employee. A note left in a spare
 *    cell would come back as a row with an invalid email in it.
 * 2. **The guidance is on a second sheet**, which is also why it can be as
 *    long as it needs to be. The file is likely to be forwarded to whoever
 *    produces the PDFs, and it carries its own instructions when it goes.
 */

const NAVY = 'FF0E2A47'
const GOLD = 'FFC8A02C'
const HAIRLINE = 'FFDDE3EC'

export async function writeEmployeeListTemplate(path: string): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'TCF Connect - Attendance Mail Sender'

  employeesSheet(workbook)
  namingSheet(workbook)

  await workbook.xlsx.writeFile(path)
}

/** Sheet 1: exactly what the application reads, and nothing else. */
function employeesSheet(workbook: ExcelJS.Workbook): void {
  const sheet = workbook.addWorksheet('Employees', {
    views: [{ state: 'frozen', ySplit: 1 }]
  })

  sheet.columns = [
    { key: 'employeeId', width: 16 },
    { key: 'email', width: 38 },
    { key: 'name', width: 30 }
  ]

  const header = sheet.addRow([
    SAMPLE_HEADERS.employeeId,
    SAMPLE_HEADERS.email,
    SAMPLE_HEADERS.name
  ])
  header.height = 22
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    cell.alignment = { vertical: 'middle' }
  })

  for (const employee of SAMPLE_EMPLOYEES) {
    sheet.addRow([employee.employeeId, employee.email, employee.name])
  }

  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 3 } }
}

/** Sheet 2: how to name the PDFs, so the file explains itself. */
function namingSheet(workbook: ExcelJS.Workbook): void {
  const sheet = workbook.addWorksheet('How to name the PDFs')
  sheet.columns = [{ width: 58 }, { width: 58 }]

  const title = (text: string): void => {
    const row = sheet.addRow([text])
    row.font = { bold: true, size: 12, color: { argb: NAVY } }
    row.height = 20
  }

  const body = (text: string, second?: string): void => {
    const row = sheet.addRow([text, second ?? ''])
    row.alignment = { vertical: 'top', wrapText: true }
  }

  title('Filling in the Employees sheet')
  body(
    'Replace the three example rows with your own people. Leave the header row as it is — ' +
      'or rename it to whatever your existing list already calls these columns; the ' +
      'application recognises the usual spellings.'
  )
  body(
    'If an example row is left in by mistake nothing goes wrong: no attendance PDF starts ' +
      'with TH1001, so it is reported as having no PDF and is left out of the run.'
  )
  sheet.addRow([])

  title('Naming the attendance PDFs')
  body('A file the application will match:')

  const good = sheet.addRow([SAMPLE_PDF_NAMES[0] ?? samplePdfName(SAMPLE_EMPLOYEES[0]!)])
  good.font = { name: 'Consolas', color: { argb: NAVY } }
  sheet.addRow([])

  for (const rule of FILENAME_RULES) {
    body(`•  ${rule.text}`)
  }
  sheet.addRow([])

  title('Names that will not match')
  const columnHeader = sheet.addRow(['File name', 'Why it is not accepted'])
  columnHeader.font = { bold: true, color: { argb: NAVY } }
  columnHeader.eachCell((cell) => {
    cell.border = { bottom: { style: 'thin', color: { argb: HAIRLINE } } }
  })

  for (const rejected of REJECTED_FILENAMES) {
    const row = sheet.addRow([rejected.fileName, rejected.why])
    row.getCell(1).font = { name: 'Consolas' }
    row.alignment = { vertical: 'top', wrapText: true }
  }

  sheet.addRow([])
  const note = sheet.addRow([
    'The month named in the email is taken from the second date in the file name, never typed in by hand.'
  ])
  note.font = { italic: true, color: { argb: GOLD } }
  note.alignment = { wrapText: true }
}

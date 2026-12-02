import { extname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { reportColumns, summaryLines, toCsv, type Report } from '../../core/report/build'

/**
 * Writing the report to wherever the operator chose.
 *
 * Only ever called from the Save Report action. Nothing is written on its own,
 * and no copy is kept anywhere else.
 */

export async function writeReport(path: string, report: Report): Promise<void> {
  if (extname(path).toLowerCase() === '.csv') {
    await writeFile(path, toCsv(report), 'utf-8')
    return
  }
  await writeXlsx(path, report)
}

const NAVY = 'FF0E2A47'
const GOLD = 'FFC8A02C'

async function writeXlsx(path: string, report: Report): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'TCF Connect - Attendance Mail Sender'
  workbook.created = report.generatedAt

  const columns = reportColumns(report.attachmentHeader)

  const sheet = workbook.addWorksheet(report.title, {
    views: [{ state: 'frozen', ySplit: summaryLines(report).length + 3 }]
  })

  sheet.columns = columns.map((c) => ({ key: c.key, width: c.width }))

  const title = sheet.addRow([report.title])
  title.font = { bold: true, size: 14, color: { argb: NAVY } }
  sheet.addRow([])

  for (const [label, value] of summaryLines(report)) {
    const row = sheet.addRow([label, value])
    row.getCell(1).font = { bold: true, color: { argb: NAVY } }
  }

  sheet.addRow([])

  const header = sheet.addRow(columns.map((c) => c.header))
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }
    cell.alignment = { vertical: 'middle' }
  })
  header.height = 20

  for (const row of report.rows) {
    const added = sheet.addRow(columns.map((c) => row[c.key]))

    // A failed row is tinted, so a problem is visible without reading across.
    if (row.outcome === 'Failed') {
      added.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFBE9E6' } }
      })
    } else if (row.outcome.startsWith('Not sent') || row.outcome.startsWith('Ready')) {
      added.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8EDE0' } }
      })
    }
    added.alignment = { vertical: 'top', wrapText: true }
  }

  sheet.autoFilter = {
    from: { row: header.number, column: 1 },
    to: { row: header.number, column: columns.length }
  }

  const note = sheet.addRow([])
  note.getCell(1).value =
    'This file is the only record of the run — the application keeps no history of its own.'
  note.getCell(1).font = { italic: true, color: { argb: GOLD } }

  await workbook.xlsx.writeFile(path)
}

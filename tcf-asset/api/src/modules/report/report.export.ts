import ExcelJS from 'exceljs'

export type ReportFormat = 'csv' | 'xlsx'
export interface ReportTable { title: string; columns: { key: string; label: string }[]; rows: Record<string, unknown>[] }

function valueAt(row: Record<string, unknown>, key: string): string | number {
  let value: unknown = row
  for (const piece of key.split('.')) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[piece] : undefined
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return value
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

const csvCell = (value: string | number): string => `"${String(value).replaceAll('"', '""')}"`

export async function exportReport(table: ReportTable, format: ReportFormat): Promise<Buffer> {
  if (format === 'csv') {
    const lines = [table.columns.map((column) => csvCell(column.label)).join(',')]
    for (const row of table.rows) lines.push(table.columns.map((column) => csvCell(valueAt(row, column.key))).join(','))
    return Buffer.from(`\ufeff${lines.join('\r\n')}\r\n`, 'utf8')
  }
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'TCF ASSET'
  const sheet = workbook.addWorksheet(table.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] })
  sheet.columns = table.columns.map((column) => ({ header: column.label, key: column.key, width: Math.max(14, column.label.length + 4) }))
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF172554' } }
  for (const row of table.rows) sheet.addRow(Object.fromEntries(table.columns.map((column) => [column.key, valueAt(row, column.key)])))
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: table.columns.length } }
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

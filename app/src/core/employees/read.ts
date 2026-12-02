import { basename, extname } from 'node:path'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import type { RawTable } from './import'

/**
 * Reading a .xlsx or .csv into rows of plain text.
 *
 * This is the only part of the employee import that touches the disk, and it
 * makes no judgements — every cell comes back as a string and validation
 * happens in `import.ts`.
 */

export class UnreadableFileError extends Error {
  constructor(
    message: string,
    readonly detail?: string
  ) {
    super(message)
    this.name = 'UnreadableFileError'
  }
}

export async function readEmployeeTable(path: string): Promise<RawTable> {
  const extension = extname(path).toLowerCase()
  if (extension === '.csv') return readCsv(path)
  if (extension === '.xlsx') return readXlsx(path)
  throw new UnreadableFileError(
    'Only Excel (.xlsx) and CSV (.csv) employee lists can be opened.',
    `unsupported extension: ${extension || '(none)'}`
  )
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

async function readXlsx(path: string): Promise<RawTable> {
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.readFile(path)
  } catch (error) {
    throw new UnreadableFileError(
      'This Excel file could not be opened. It may be corrupted, or still open in Excel.',
      error instanceof Error ? error.message : undefined
    )
  }

  const sheet = workbook.worksheets[0]
  if (!sheet) {
    throw new UnreadableFileError('This Excel file has no worksheets in it.')
  }

  const header = rowToStrings(sheet.getRow(1), sheet.columnCount)
  const rows: RawTable['rows'] = []

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    rows.push({
      sourceRow: rowNumber,
      cells: rowToStrings(sheet.getRow(rowNumber), sheet.columnCount)
    })
  }

  return { header, rows, fileName: basename(path), sheetName: sheet.name }
}

function rowToStrings(row: ExcelJS.Row, columnCount: number): string[] {
  const cells: string[] = []
  for (let column = 1; column <= columnCount; column += 1) {
    cells.push(cellToString(row.getCell(column).value))
  }
  return cells
}

/**
 * Excel cells are not simply strings.
 *
 * In the real list 47 of 48 email cells are hyperlink objects rather than text,
 * so reading `cell.value` naively yields `[object Object]`. Formulas, rich
 * text and dates each need unwrapping too.
 */
function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)

  if (typeof value === 'object') {
    if ('text' in value && value.text !== undefined) return String(value.text)
    if ('richText' in value) return value.richText.map((part) => part.text).join('')
    if ('result' in value && value.result !== undefined) return String(value.result)
    if ('formula' in value) return ''
    if ('error' in value) return ''
  }

  return String(value)
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

async function readCsv(path: string): Promise<RawTable> {
  let buffer: Buffer
  try {
    buffer = await readFile(path)
  } catch (error) {
    throw new UnreadableFileError(
      'This CSV file could not be opened.',
      error instanceof Error ? error.message : undefined
    )
  }

  const text = decodeCsv(buffer)
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false })

  const table = parsed.data
  const header = table[0]
  if (!header) {
    throw new UnreadableFileError('This CSV file is empty.')
  }

  return {
    header: header.map((h) => h ?? ''),
    rows: table.slice(1).map((cells, index) => ({
      // +2 because row 1 is the header and spreadsheet rows are 1-based.
      sourceRow: index + 2,
      cells: (cells ?? []).map((c) => c ?? '')
    })),
    fileName: basename(path)
  }
}

/**
 * Works out how the CSV is encoded.
 *
 * Thai CSV exported from Excel is often Windows-874 (TIS-620) rather than
 * UTF-8, and decoding one as the other turns every Thai name into mojibake
 * silently. So: honour a byte-order mark, otherwise try UTF-8 strictly, and
 * only fall back to Windows-874 when UTF-8 genuinely cannot decode the bytes.
 */
export function decodeCsv(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3))
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2))
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer.subarray(2))
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-874').decode(buffer)
  }
}

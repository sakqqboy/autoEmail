import { readdir } from 'node:fs/promises'
import { parsePdfName, type ParsedPdfName, type UnparsedPdfName } from './filename'

/**
 * Reading the attendance folder.
 *
 * Only files sitting directly in the chosen folder are read. Subfolders are
 * deliberately skipped: an `archive/` or `old/` folder holding last month's
 * reports would otherwise turn every employee into a duplicate.
 *
 * Nothing here opens, renames, moves or changes a file — it reads the
 * directory listing and no more.
 */

export interface ScanResult {
  parsed: ParsedPdfName[]
  unparsed: UnparsedPdfName[]
  /** Every `.pdf` seen, readable name or not. */
  totalPdfs: number
}

export class UnreadableFolderError extends Error {
  constructor(
    message: string,
    readonly detail?: string
  ) {
    super(message)
    this.name = 'UnreadableFolderError'
  }
}

export async function scanPdfFolder(folder: string): Promise<ScanResult> {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch (error) {
    throw new UnreadableFolderError(
      'The attendance folder could not be opened. It may have been moved or renamed.',
      error instanceof Error ? error.message : undefined
    )
  }

  const fileNames = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.pdf'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))

  return classify(fileNames)
}

/** Split out from the folder read so it can be tested without a disk. */
export function classify(fileNames: readonly string[]): ScanResult {
  const parsed: ParsedPdfName[] = []
  const unparsed: UnparsedPdfName[] = []

  for (const fileName of fileNames) {
    const result = parsePdfName(fileName)
    if (result.ok) {
      const { ok: _ok, ...rest } = result
      parsed.push(rest)
    } else {
      const { ok: _ok, ...rest } = result
      unparsed.push(rest)
    }
  }

  return { parsed, unparsed, totalPdfs: fileNames.length }
}

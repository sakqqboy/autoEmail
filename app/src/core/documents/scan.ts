import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DocumentFile } from '@shared/documents'

/**
 * Reading the folder of documents.
 *
 * Two differences from `core/pdf/scan.ts`, both because this tool knows less
 * about what it is sending:
 *
 * 1. **Every extension is read, not only `.pdf`.** A payslip is a PDF, a tax
 *    form might be an .xlsx, a letter a .docx. Filtering to one type here
 *    would silently drop files and report the people they belong to as having
 *    none — a confusing way to fail.
 * 2. **The size is read.** The attendance scanner needs only the name; here
 *    the review list shows what is about to be attached, and a 0-byte file is
 *    worth seeing before seventy of them go out.
 *
 * Unchanged: only files sitting directly in the chosen folder are read.
 * Subfolders are skipped, because an `old/` or `sent/` folder would turn every
 * employee into a duplicate.
 *
 * Nothing here opens, renames, moves or changes a file.
 */

export interface DocumentScanResult {
  files: DocumentFile[]
  /**
   * Names that were skipped rather than considered.
   *
   * Kept so the count on screen adds up: a folder of 71 entries that produced
   * 70 files should be able to say what the seventy-first was.
   */
  skipped: string[]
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

/**
 * Files Windows and Office leave lying about that nobody means to send.
 *
 * `~$…` are Office lock files, written whenever a document is open and deleted
 * when it closes. They carry the real document's name, so they would match the
 * same person and turn a perfectly good row into a duplicate.
 */
function isNoise(fileName: string): boolean {
  if (fileName.startsWith('~$')) return true
  if (fileName.startsWith('.')) return true
  return ['thumbs.db', 'desktop.ini', 'ehthumbs.db'].includes(fileName.toLowerCase())
}

export async function scanDocumentFolder(folder: string): Promise<DocumentScanResult> {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch (error) {
    throw new UnreadableFolderError(
      'The documents folder could not be opened. It may have been moved or renamed.',
      error instanceof Error ? error.message : undefined
    )
  }

  const files: DocumentFile[] = []
  const skipped: string[] = []

  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (isNoise(entry.name)) {
      skipped.push(entry.name)
      continue
    }

    let size = 0
    try {
      size = (await stat(join(folder, entry.name))).size
    } catch {
      // The size is for display. A file that cannot be measured is still a
      // file, and refusing to list it would hide it from the operator.
    }

    files.push({ fileName: entry.name, size })
  }

  files.sort((a, b) => a.fileName.localeCompare(b.fileName))
  return { files, skipped }
}

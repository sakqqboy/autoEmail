import { requireOfficeFile } from '../network-monitor/office-target'
import { basename, extname } from 'node:path'
import { readdir, stat } from 'node:fs/promises'
import { dialog, ipcMain, BrowserWindow } from 'electron'
import type {
  Cancellable,
  EmployeeListSelection,
  IpcResult,
  PdfFolderSelection
} from '../../shared/types'
import { toAppError } from './result'

export const CHANNEL_SELECT_EMPLOYEE_LIST = 'dialog:select-employee-list'
export const CHANNEL_SELECT_PDF_FOLDER = 'dialog:select-pdf-folder'

function ownerWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender)
}

/**
 * Counts the `.pdf` files sitting directly in a folder.
 *
 * Subfolders are deliberately ignored: an `archive/` or `old/` folder full of
 * last month's reports would otherwise produce duplicate matches.
 */
export async function countTopLevelPdfs(folder: string): Promise<number> {
  await requireOfficeFile(folder, 'attendance-mail-sender')
  const entries = await readdir(folder, { withFileTypes: true })
  return entries.filter((e) => e.isFile() && extname(e.name).toLowerCase() === '.pdf').length
}

export function registerDialogHandlers(): void {
  ipcMain.handle(
    CHANNEL_SELECT_EMPLOYEE_LIST,
    async (event): Promise<IpcResult<Cancellable<EmployeeListSelection>>> => {
      try {
        const window = ownerWindow(event)
        const result = window
          ? await dialog.showOpenDialog(window, employeeListOptions())
          : await dialog.showOpenDialog(employeeListOptions())

        const path = result.filePaths[0]
        if (result.canceled || !path) return { ok: true, value: { canceled: true } }

        await requireOfficeFile(path)
        const info = await stat(path)
        return {
          ok: true,
          value: {
            canceled: false,
            path,
            fileName: basename(path),
            size: info.size
          }
        }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'The employee list could not be opened.')
        }
      }
    }
  )

  ipcMain.handle(
    CHANNEL_SELECT_PDF_FOLDER,
    async (event): Promise<IpcResult<Cancellable<PdfFolderSelection>>> => {
      try {
        const window = ownerWindow(event)
        const result = window
          ? await dialog.showOpenDialog(window, pdfFolderOptions())
          : await dialog.showOpenDialog(pdfFolderOptions())

        const path = result.filePaths[0]
        if (result.canceled || !path) return { ok: true, value: { canceled: true } }

        return {
          ok: true,
          value: { canceled: false, path, pdfCount: await countTopLevelPdfs(path) }
        }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'The attendance folder could not be read.')
        }
      }
    }
  )
}

function employeeListOptions(): Electron.OpenDialogOptions {
  return {
    title: 'Select the employee list',
    buttonLabel: 'Use this list',
    properties: ['openFile'],
    filters: [
      { name: 'Employee list', extensions: ['xlsx', 'csv'] },
      { name: 'Excel workbook', extensions: ['xlsx'] },
      { name: 'CSV file', extensions: ['csv'] }
    ]
  }
}

function pdfFolderOptions(): Electron.OpenDialogOptions {
  return {
    title: 'Select the folder holding this period’s attendance PDFs',
    buttonLabel: 'Use this folder',
    properties: ['openDirectory']
  }
}

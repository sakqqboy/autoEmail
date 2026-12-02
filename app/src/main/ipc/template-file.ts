import { requireOfficeFile } from '../network-monitor/office-target'
import { dialog, ipcMain, BrowserWindow } from 'electron'
import type { IpcResult } from '../../shared/types'
import { TEMPLATE_FILE_NAME } from '../../shared/sample'
import { writeEmployeeListTemplate } from '../employees/template'
import { toAppError } from './result'

/**
 * Handing out the blank employee list.
 *
 * Named `template-file` rather than `template` because `ipc/template.ts`
 * already exists and means the email signature — a different sort of template
 * entirely, and one channel collision away from a confusing bug.
 *
 * The operator chooses where it goes, like everything else this application
 * writes. Nothing is dropped into Downloads on their behalf.
 */

export const CHANNEL_SAVE_EMPLOYEE_TEMPLATE = 'template-file:save-employee-list'

export function registerTemplateFileHandlers(): void {
  ipcMain.handle(
    CHANNEL_SAVE_EMPLOYEE_TEMPLATE,
    async (
      event
    ): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> => {
      try {
        const window = BrowserWindow.fromWebContents(event.sender)

        const options: Electron.SaveDialogOptions = {
          title: 'Save the employee list template',
          defaultPath: TEMPLATE_FILE_NAME,
          filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }]
        }

        const chosen = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)

        if (chosen.canceled || !chosen.filePath) {
          return { ok: true, value: { canceled: true } }
        }

        await requireOfficeFile(chosen.filePath)
        await writeEmployeeListTemplate(chosen.filePath)

        return { ok: true, value: { canceled: false, path: chosen.filePath } }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'The template could not be saved.')
        }
      }
    }
  )
}

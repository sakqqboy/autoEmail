import { requireOfficeFile } from '../network-monitor/office-target'
import { dialog, ipcMain, shell, BrowserWindow } from 'electron'
import type { IpcResult, MatchResult, RunRowState, RunSummary } from '../../shared/types'
import { buildReport, suggestedFileName } from '../../core/report/build'
import { writeReport } from '../report/write'
import { markReportSaved } from '../email/runner'
import { toAppError } from './result'

export const CHANNEL_SAVE_REPORT = 'report:save'
export const CHANNEL_REVEAL = 'report:reveal'

interface SaveArgs {
  match: MatchResult
  runRows: Record<string, RunRowState>
  summary: RunSummary | null
  senderName: string
  senderEmail: string
}

export function registerReportHandlers(): void {
  ipcMain.handle(
    CHANNEL_SAVE_REPORT,
    async (
      event,
      args: SaveArgs
    ): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> => {
      try {
        const report = buildReport(args)
        const window = BrowserWindow.fromWebContents(event.sender)

        const options: Electron.SaveDialogOptions = {
          title: 'Save the report',
          defaultPath: suggestedFileName(report, 'xlsx'),
          filters: [
            { name: 'Excel workbook', extensions: ['xlsx'] },
            { name: 'CSV file', extensions: ['csv'] }
          ]
        }

        const chosen = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)

        if (chosen.canceled || !chosen.filePath) {
          return { ok: true, value: { canceled: true } }
        }

        await requireOfficeFile(chosen.filePath, 'attendance-mail-sender')
        await writeReport(chosen.filePath, report)

        // A record now exists outside the application, so closing is safe.
        markReportSaved('attendance')

        return { ok: true, value: { canceled: false, path: chosen.filePath } }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The report could not be saved.') }
      }
    }
  )

  ipcMain.handle(CHANNEL_REVEAL, (_event, path: string): IpcResult<null> => {
    shell.showItemInFolder(path)
    return { ok: true, value: null }
  })
}

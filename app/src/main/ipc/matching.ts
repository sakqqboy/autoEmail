import { requireOfficeFile } from '../network-monitor/office-target'
import { ipcMain } from 'electron'
import type { Employee, IpcResult, MatchResult } from '../../shared/types'
import { match } from '../../core/matching/match'
import { scanPdfFolder, UnreadableFolderError } from '../../core/pdf/scan'
import { toAppError } from './result'

export const CHANNEL_RUN_MATCH = 'matching:run'

export function registerMatchingHandlers(): void {
  ipcMain.handle(
    CHANNEL_RUN_MATCH,
    async (
      _event,
      folder: string,
      employees: Employee[]
    ): Promise<IpcResult<MatchResult>> => {
      try {
        await requireOfficeFile(folder, 'attendance-mail-sender')
        const { parsed, unparsed } = await scanPdfFolder(folder)
        return { ok: true, value: match(employees, parsed, unparsed) }
      } catch (error) {
        if (error instanceof UnreadableFolderError) {
          return { ok: false, error: { message: error.message, detail: error.detail } }
        }
        return {
          ok: false,
          error: toAppError(error, 'The attendance folder could not be scanned.')
        }
      }
    }
  )
}

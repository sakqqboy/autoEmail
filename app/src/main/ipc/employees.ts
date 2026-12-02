import { requireOfficeFile } from '../network-monitor/office-target'
import { ipcMain } from 'electron'
import type { EmployeeImport, IpcResult } from '../../shared/types'
import { importEmployees, type ImportOptions } from '../../core/employees/import'
import { readEmployeeTable, UnreadableFileError } from '../../core/employees/read'
import { toAppError } from './result'

export const CHANNEL_IMPORT_EMPLOYEES = 'employees:import'

export function registerEmployeeHandlers(): void {
  ipcMain.handle(
    CHANNEL_IMPORT_EMPLOYEES,
    async (
      _event,
      path: string,
      // Which tool is asking. Attendance Mail Sender needs the ID column;
      // Document Mail Sender matches on the name and does not.
      options: ImportOptions = {}
    ): Promise<IpcResult<EmployeeImport>> => {
      try {
        await requireOfficeFile(path, options.employeeIdRequired === false ? 'document-mail-sender' : 'attendance-mail-sender')
        return { ok: true, value: importEmployees(await readEmployeeTable(path), options) }
      } catch (error) {
        // `UnreadableFileError` already carries a sentence written for the
        // operator; anything else gets a general one.
        if (error instanceof UnreadableFileError) {
          return { ok: false, error: { message: error.message, detail: error.detail } }
        }
        return {
          ok: false,
          error: toAppError(error, 'The employee list could not be read.')
        }
      }
    }
  )
}

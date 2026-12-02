import { requireProgramAccess } from '../auth/program-access'
import { fetchTcgLeaveRecords, fetchTcgPhoto } from '../api/tcg-profile'
import { ipcMain } from 'electron'
import type {
  AttendanceEmployee,
  AttendancePdfBatch,
  AttendancePdfEmployee,
  AttendancePeriod,
  AttendanceRecordSet
} from '../../shared/attendance'
import { attendancePeriods } from '../../shared/attendance'
import type { IpcResult } from '../../shared/types'
import type { EmployeeLeaveBalance, EmployeeLeaveRecord } from '../../shared/employeeProfile'
import { fetchTcgLeaveBalance } from '../api/tcg-workspace'
import { requestFromRenderer } from '../api/tcf-asset'
import { requireAccessToken, requireSignedIn } from '../auth/session'
import { getAppDatabase } from '../database/connection'
import { listStoredEmployees } from '../database/employees'
import { toAppError } from './result'
import { generateAttendancePdfBatch } from '../attendance/pdf'

export function registerAttendanceHandlers(): void {
  ipcMain.handle('profile:leave-records', async (_event, id: string): Promise<IpcResult<EmployeeLeaveRecord[]>> => {
    try {
      if (id !== requireSignedIn().user.id) throw new Error('Only your own profile can be opened.')
      return { ok: true, value: await fetchTcgLeaveRecords(requireAccessToken(), id) }
    } catch (error) { return { ok: false, error: toAppError(error, 'Leave records could not be loaded.') } }
  })
  ipcMain.handle('profile:photo', async (_event, id: string): Promise<IpcResult<string | null>> => {
    try {
      const user = requireSignedIn().user
      if (typeof id !== 'string' || !id || id.length > 200) throw new Error('Invalid employee.')
      const person = listStoredEmployees(getAppDatabase()).find((entry) => entry.externalId === id)
      return { ok: true, value: await fetchTcgPhoto(requireAccessToken(), id, id === user.id ? user.employeeId : person?.employeeCode) }
    } catch { return { ok: true, value: null } }
  })

  ipcMain.handle('profile:leave-balance', async (_event, employeeId: string): Promise<IpcResult<EmployeeLeaveBalance[]>> => {
    try {
      const session = requireSignedIn()
      const id = typeof employeeId === 'string' ? employeeId.trim() : ''
      if (id !== session.user.id) throw new Error('Only your own profile can be opened.')
      return { ok: true, value: await fetchTcgLeaveBalance(requireAccessToken(), id) }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'Leave balances could not be loaded from TCG Workspace.') }
    }
  })

  ipcMain.handle('profile:attendance-month', async (_event, employeeId: string, month: string): Promise<IpcResult<AttendanceEmployee | null>> => {
    try {
      const session = requireSignedIn()
      const id = typeof employeeId === 'string' ? employeeId.trim() : ''
      if (id !== session.user.id) throw new Error('Only your own profile can be opened.')
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('A valid attendance month is required.')
      const [year, number] = month.split('-').map(Number)
      const endDate = new Date(Date.UTC(year!, number!, 0)).toISOString().slice(0, 10)
      const records = await requestFromRenderer<AttendanceRecordSet>({ path: '/workforce/attendance',
        query: { startDate: month + '-01', endDate, employeeId: id } })
      return { ok: true, value: records.employees.find(person => person.id === id) ?? null }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'Attendance could not be loaded from the finger scanner.') }
    }
  })

  ipcMain.handle('attendance:periods', async (): Promise<IpcResult<AttendancePeriod[]>> => {
    try {
      requireSignedIn()
      return { ok: true, value: attendancePeriods(36) }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'Attendance periods could not be loaded.') }
    }
  })

  ipcMain.handle(
    'attendance:records',
    async (_event, period: { startDate: string; endDate: string }): Promise<IpcResult<AttendanceRecordSet>> => {
      try {
        requireSignedIn()
        return { ok: true, value: await requestFromRenderer<AttendanceRecordSet>({ path: '/workforce/attendance',
          query: { startDate: period.startDate, endDate: period.endDate } }) }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'Attendance records could not be loaded from the finger scanner.')
        }
      }
    }
  )

  /** Attendance Mail Sender is an HR-only module and needs the complete set. */
  ipcMain.handle(
    'attendance:mail-records',
    async (_event, period: Pick<AttendancePeriod, 'startDate' | 'endDate'>): Promise<IpcResult<AttendanceRecordSet>> => {
      try {
        requireSignedIn()
        return {
          ok: true,
          value: await requestFromRenderer<AttendanceRecordSet>({ path: '/workforce/attendance',
            query: { startDate: period.startDate, endDate: period.endDate, scope: 'mail' } })
        }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'Attendance records could not be loaded for the mail run.')
        }
      }
    }
  )

  ipcMain.handle(
    'attendance:generate-pdfs',
    async (
      _event,
      request: { period: AttendancePeriod; employees: AttendancePdfEmployee[] }
    ): Promise<IpcResult<AttendancePdfBatch>> => {
      try {
        requireSignedIn()
        await requireProgramAccess('attendance-mail-sender', true)
        return { ok: true, value: await generateAttendancePdfBatch(request.period, request.employees) }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'The attendance PDF files could not be generated.')
        }
      }
    }
  )
}

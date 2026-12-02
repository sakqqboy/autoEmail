import { app, ipcMain } from 'electron'
import type {
  CrossCompanyAssignment,
  CrossCompanyAssignmentRequest,
  EmployeeSyncSummary,
  ManualAssignmentRequest,
  OrganizationCatalog,
  OrganizationSummary,
  ReportingLineRequest,
  StoredEmployee
} from '../../shared/organization'
import type { IpcResult } from '../../shared/types'
import type { WorkforcePresenceSummary } from '../../shared/workforcePresence'
import { assetApiUrl, isCentralAssetApiConfigured, requestFromRenderer, usesProductionData } from '../api/tcf-asset'
import { readWorkforcePresence } from '../attendance/workforce-presence'
import { readSession, requireAccessToken, requireSignedIn } from '../auth/session'
import { watchLocalPresence } from '../attendance/local-presence-events'
import { databasePath, getAppDatabase } from '../database/connection'
import {
  listCrossCompanyAssignments,
  listStoredEmployees,
  readOrganizationCatalog,
  readOrganizationSummary
} from '../database/employees'
import { toAppError } from './result'
import { sharedEmployees, sharedCatalog, sharedSummary } from '../attendance/employee-directory'

export function registerOrganizationHandlers(): void {
  const presenceWatches=new Map<number,()=>void>()
  ipcMain.on('organization:presence-watch',(event,enabled)=>{
    if(event.senderFrame!==event.sender.mainFrame)return
    presenceWatches.get(event.sender.id)?.()
    if(enabled!==true)return
    try{
      requireSignedIn()
      const unwatch=watchLocalPresence({local:!usesProductionData()&&process.env['TCF_CONNECT_LOCAL_PROFILE']==='1',baseUrl:assetApiUrl(),
        owner:()=>readSession()?.user.id??'',token:requireAccessToken,version:app.getVersion(),
        changed:()=>{if(!event.sender.isDestroyed())event.sender.send('organization:presence-changed')}
      })
      const stop=()=>{unwatch();presenceWatches.delete(event.sender.id);event.sender.removeListener('destroyed',stop)}
      presenceWatches.set(event.sender.id,stop);event.sender.once('destroyed',stop)
    }catch{/* Normal authenticated Home reads still report a missing Local connection. */}
  })
  ipcMain.handle('organization:summary', async (_event, force = false): Promise<IpcResult<OrganizationSummary>> => {
    try {
      requireSignedIn()
      return {
        ok: true,
        value: await centralOrFallback(
          () => sharedSummary(force === true),
          () => readOrganizationSummary(getAppDatabase(), databasePath())
        )
      }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'The employee database could not be read.') }
    }
  })

  ipcMain.handle('organization:employees', async (_event, force = false): Promise<IpcResult<StoredEmployee[]>> => {
    try {
      requireSignedIn()
      return {
        ok: true,
        value: await centralOrFallback(
          async () => {
            const people = await sharedEmployees(force === true)
            return people.length > 0 || isCentralAssetApiConfigured() ? people : listStoredEmployees(getAppDatabase())
          },
          () => listStoredEmployees(getAppDatabase())
        )
      }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'Employees could not be read from the database.') }
    }
  })

  ipcMain.handle(
    'organization:workforce-presence',
    async (_event, force = false): Promise<IpcResult<WorkforcePresenceSummary>> => {
      try {
        requireSignedIn()
        const central = () => requestFromRenderer<WorkforcePresenceSummary>({
          path: '/workforce/presence', query: force === true ? { force: true } : undefined
        })
        return { ok: true, value: isCentralAssetApiConfigured()
          ? await central()
          : await centralOrFallback(central, () => readWorkforcePresence(getAppDatabase(), { force: force === true })) }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, 'Today\'s workforce attendance could not be read.')
        }
      }
    }
  )

  ipcMain.handle(
    'organization:sync-employees',
    async (): Promise<IpcResult<EmployeeSyncSummary>> => {
      try {
        requireSignedIn()
        return {
          ok: true,
          value: await requestFromRenderer<EmployeeSyncSummary>({
            method: 'POST', path: '/workspace/directory/sync-tcg', body: {}
          })
        }
      } catch (error) {
        return {
          ok: false,
          error: toAppError(error, error instanceof Error ? error.message : 'Employees could not be synchronized from TCG Workspace.')
        }
      }
    }
  )

  ipcMain.handle('organization:catalog', async (_event, force = false): Promise<IpcResult<OrganizationCatalog>> => {
    try {
      requireSignedIn()
      return {
        ok: true,
        value: await centralOrFallback(
          async () => {
            const catalog = await sharedCatalog(force === true)
            return catalog.units.length > 0 || isCentralAssetApiConfigured() ? catalog : readOrganizationCatalog(getAppDatabase())
          },
          () => readOrganizationCatalog(getAppDatabase())
        )
      }
    } catch (error) {
      return { ok: false, error: toAppError(error, 'The organization structure could not be read.') }
    }
  })

  ipcMain.handle(
    'organization:set-assignment',
    async (_event, request: ManualAssignmentRequest): Promise<IpcResult<null>> => {
      try {
        requireSignedIn()
        await requestFromRenderer({
          method: 'PUT',
          path: `/workspace/directory/employees/${encodeURIComponent(request.employeeId)}/assignment`,
          body: { organizationUnitId: request.organizationUnitId, positionId: request.positionId }
        })
        return { ok: true, value: null }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The employee assignment could not be saved.') }
      }
    }
  )

  ipcMain.handle(
    'organization:clear-assignment',
    async (_event, employeeId: string): Promise<IpcResult<null>> => {
      try {
        requireSignedIn()
        await requestFromRenderer({
          method: 'PUT',
          path: `/workspace/directory/employees/${encodeURIComponent(employeeId)}/assignment`,
          body: { organizationUnitId: null, positionId: null }
        })
        return { ok: true, value: null }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The manual assignment could not be cleared.') }
      }
    }
  )

  ipcMain.handle(
    'organization:set-manager',
    async (_event, request: ReportingLineRequest): Promise<IpcResult<null>> => {
      try {
        requireSignedIn()
        await requestFromRenderer({
          method: 'PUT',
          path: `/workspace/directory/employees/${encodeURIComponent(request.employeeId)}/manager`,
          body: { managerEmployeeId: request.managerEmployeeId }
        })
        return { ok: true, value: null }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The reporting line could not be saved.') }
      }
    }
  )

  ipcMain.handle(
    'organization:cross-company-list',
    async (_event, employeeId?: string): Promise<IpcResult<CrossCompanyAssignment[]>> => {
      try {
        requireSignedIn()
        return { ok: true, value: await centralOrFallback(
          () => requestFromRenderer<CrossCompanyAssignment[]>({
            path: '/workspace/directory/cross-company',
            query: employeeId ? { employeeId } : undefined
          }),
          () => listCrossCompanyAssignments(getAppDatabase(), employeeId)
        ) }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'Cross-company assignments could not be read.') }
      }
    }
  )

  ipcMain.handle(
    'organization:cross-company-add',
    async (_event, request: CrossCompanyAssignmentRequest): Promise<IpcResult<{ id: string }>> => {
      try {
        requireSignedIn()
        return { ok: true, value: await requestFromRenderer<{ id: string }>({
          method: 'POST', path: '/workspace/directory/cross-company', body: request
        }) }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The cross-company assignment could not be saved.') }
      }
    }
  )

  ipcMain.handle(
    'organization:cross-company-remove',
    async (_event, id: string): Promise<IpcResult<null>> => {
      try {
        requireSignedIn()
        await requestFromRenderer({
          method: 'DELETE', path: `/workspace/directory/cross-company/${encodeURIComponent(id)}`
        })
        return { ok: true, value: null }
      } catch (error) {
        return { ok: false, error: toAppError(error, 'The cross-company assignment could not be removed.') }
      }
    }
  )
}

async function centralOrFallback<T>(central: () => Promise<T>, fallback: () => T | Promise<T>): Promise<T> {
  if (isCentralAssetApiConfigured()) return central()
  try {
    return await central()
  } catch {
    return fallback()
  }
}

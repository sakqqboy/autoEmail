import type { RequestHandler } from 'express'
import type { Database } from '../../db/pool.ts'
import type { Caller } from '../../auth/identity.service.ts'
import { callerOf } from '../../auth/middleware.ts'
import { ApiError } from '../../common/errors.ts'

export const DEPARTMENTS = ['accounting', 'audit', 'hr', 'it', 'legal', 'ma'] as const
export const PROGRAM_IDS = [
  'attendance-mail-sender', 'time-attendance', 'document-mail-sender', 'email-signature',
  'employee-directory', 'it-issue-report', 'configuration-reminders', 'network-monitor',
  'new-employee-email', 'new-employee-computers', 'pc-setup', 'reset-email-password', 'app-control',
  ...DEPARTMENTS.flatMap(department => department === 'audit' ? ['announcement-audit'] : [`asset-${department}`, `announcement-${department}`])
]
export type AccessLevel = 'none' | 'view' | 'manage'
export interface AccessRow { department: string; moduleId: string; level: AccessLevel; revision: number }
export interface ProgramGroup { moduleId: string; scope: 'department' | 'public'; ownerDepartment: string; revision: number }

export async function programGroups(db: Database): Promise<ProgramGroup[]> {
  return db.query<ProgramGroup>('SELECT module_id AS "moduleId",scope,owner_department AS "ownerDepartment",revision FROM program_catalog ORDER BY module_id')
}

export async function accessRows(db: Database): Promise<AccessRow[]> {
  return db.query<AccessRow>('SELECT department,module_id AS "moduleId",level,revision FROM department_program_access ORDER BY department,module_id')
}

/** Reload for every request. Neither SYS_ADMIN nor an employee number overrides IT's policy. */
export async function accessFor(db: Database, department: string | null): Promise<Record<string, AccessLevel>> {
  const rows = await db.query<{ moduleId: string; level: AccessLevel }>(
    `SELECT a.module_id AS "moduleId",CASE WHEN c.enabled=false OR (p.scope='department' AND p.owner_department<>a.department) THEN 'none' ELSE a.level END AS level
     FROM department_program_access a JOIN program_catalog p ON p.module_id=a.module_id
     LEFT JOIN app_controls c ON c.module_id=a.module_id WHERE a.department=$1`, [department])
  return { ...Object.fromEntries(PROGRAM_IDS.map(id => [id, 'none' as const])),
    ...Object.fromEntries(rows.map(row => [row.moduleId, row.level])), 'app-control': department === 'it' ? 'manage' : 'none' }
}

export function programAllowed(caller: Caller, moduleId: string, write = false): boolean {
  const level = caller.programAccess?.[moduleId]
  return write ? level === 'manage' : level === 'view' || level === 'manage'
}
export function requireProgram(caller: Caller, moduleId: string, write = false): void {
  if (!programAllowed(caller, moduleId, write)) throw ApiError.forbidden(write
    ? 'Your department cannot perform actions in this program. Ask IT to grant Full access.'
    : 'IT has not granted your department access to this program.')
}

/** Restrict aggregate lists without discarding their existing business visibility. */
export async function readableProgramWarehouses(db: Database, caller: Caller, existing: number[] | null): Promise<number[] | null> {
  if (!caller.programAccess) return existing
  const departments = DEPARTMENTS.filter(department => programAllowed(caller, `asset-${department}`))
  const rows = await db.query<{id:number}>(`SELECT w.id::int AS id FROM warehouses w JOIN departments d ON d.id=w.department_id WHERE d.portal_department=ANY($1::text[])`, [departments])
  return rows.map(row => row.id).filter(id => existing === null || existing.includes(id))
}

/** Route selection uses server-owned resource identity, never a client-supplied module header. */
export function programAccessMiddleware(db: Database): RequestHandler {
  return async (request, _response, next) => {
    try {
      const original = callerOf(request)
      const caller = { ...original, programAccess: await accessFor(db, original.department?.portalDepartment ?? null) }
      request.caller = caller
      const path = decodeURIComponent(request.path).toLowerCase().replace(/\/+$/, '') || '/'
      let write = !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
      if (path.startsWith('/reports/') && path.endsWith('/export')) write = false
      let ids: string[] = []
      if (write && /^\/(users|role-assignments|department-aliases|departments)(\/|$)/.test(path) && caller.department?.portalDepartment !== 'it') {
        throw ApiError.forbidden('Only IT can change access identities and department mappings.')
      }
      if (path.startsWith('/network-monitor')) ids = ['network-monitor']
      else if (path.startsWith('/scanner-attendance')) ids = ['time-attendance']
      else if (path.startsWith('/configuration-reminders')) ids = ['configuration-reminders']
      else if (path.startsWith('/it-assets')) ids = ['asset-it']
      else if (path.startsWith('/it-issues')) ids = ['it-issue-report']
      else if (path.startsWith('/email-password-reset')) {
        ids = ['reset-email-password']; if (path.endsWith('/check')) write = false
      } else if (path.startsWith('/email-provisioning')) {
        if (path.endsWith('/new-starters/today')) ids = [] // Home's limited welcome feed.
        else if (path.endsWith('/computers/completed-handovers')) ids = ['new-employee-computers', 'email-signature']
        else if (/\/computers\/(availability|updates)$/.test(path)) ids = ['new-employee-computers', 'new-employee-email', 'email-signature']
        else ids = [path.includes('/computers/') ? 'new-employee-computers' : 'new-employee-email']
        if (/\/services\/[^/]+\/mailboxes$/.test(path) || path.endsWith('/preview')) write = false
      } else if (path.startsWith('/mail-jobs')) {
        if (path === '/mail-jobs/settings' || path === '/mail-jobs/settings/verify') ids = write ? ['configuration-reminders'] : ['attendance-mail-sender', 'document-mail-sender', 'email-signature', 'configuration-reminders']
        else {
          const jobId = /^\/mail-jobs\/(\d+)/.exec(path)?.[1]
          const job = jobId ? await db.one<{ tool: string }>('SELECT tool FROM mail_jobs WHERE id=$1', [jobId]) : null
          const tool = job?.tool ?? request.body?.tool
          ids = [tool === 'attendance' ? 'attendance-mail-sender' : tool === 'documents' ? 'document-mail-sender' : 'invalid-program']
        }
      } else if (path.startsWith('/workspace/organization') || (write && path.startsWith('/workspace/directory'))) ids = ['employee-directory']
      else if (path === '/workforce/attendance' && request.query.scope === 'mail') ids = ['attendance-mail-sender']
      else if (write && /^\/(users|role-assignments|department-aliases|departments|directory)(\/|$)/.test(path)) ids = ['employee-directory']
      else if (write && path === '/settings') ids = [`asset-${caller.department?.portalDepartment}`]
      else if (path.startsWith('/announcements/posted-by/')) ids = [`announcement-${path.split('/').at(-1)}`]
      else if (write && path === '/announcements') ids = [`announcement-${request.body?.sourceDepartment ?? caller.department?.portalDepartment}`]
      else if (/^\/(stock|count-sessions|requisitions|catalog|items|item-categories|units|barcodes|reports|dashboard|warehouses|locations)(\/|-|$)/.test(path)) {
        // These stores retain their existing ownership, warehouse and approval checks.
        let incomingTransferRead = false
        const warehouses = [request.body?.warehouseId, request.body?.toWarehouseId, request.body?.sourceWarehouseId, request.query.warehouseId, request.query.sourceWarehouseId]
          .filter((id): id is number | string => (typeof id === 'number' || typeof id === 'string') && /^\d+$/.test(String(id)))
        const warehousePath = /^\/warehouses\/(\d+)(?:\/|$)/.exec(path)?.[1] ?? /^\/items\/\d+\/warehouse-settings\/(\d+)$/.exec(path)?.[1]
        if (warehousePath) warehouses.push(warehousePath)
        const locationPath = /^\/locations\/(\d+)$/.exec(path)?.[1]
        if (locationPath) {
          const location = await db.one<{warehouseId:number}>('SELECT warehouse_id AS "warehouseId" FROM locations WHERE id=$1',[locationPath])
          if (location) warehouses.push(location.warehouseId)
        }
        const resource = /^\/(stock-documents|count-sessions|requisitions)\/(\d+)(?:\/|$)/.exec(path)
        if (resource) {
          const table = ({'stock-documents':'stock_documents','count-sessions':'count_sessions','requisitions':'requisitions'} as Record<string,string>)[resource[1]!]!
          const column = resource[1] === 'requisitions' ? 'source_warehouse_id' : 'warehouse_id'
          const extra = resource[1] === 'stock-documents' ? ',to_warehouse_id AS "toWarehouseId"' : ''
          const saved = await db.one<{warehouseId:number;toWarehouseId?:number|null}>(`SELECT ${column} AS "warehouseId"${extra} FROM ${table} WHERE id=$1`, [resource[2]])
          if (saved) {
            if (!write) warehouses.length = 0 // Ignore query hints for a persisted record.
            warehouses.push(saved.warehouseId)
            if (saved.toWarehouseId) warehouses.push(saved.toWarehouseId)
            incomingTransferRead = !write && Boolean(saved.toWarehouseId)
          }
        }
        const departments = warehouses.length ? await db.query<{department:string}>(
          'SELECT DISTINCT d.portal_department AS department FROM warehouses w JOIN departments d ON d.id=w.department_id WHERE w.id=ANY($1::bigint[])', [warehouses]) : []
        if (write && path === '/warehouses' && Number.isSafeInteger(request.body?.departmentId)) {
          const department=await db.one<{department:string}>('SELECT portal_department AS department FROM departments WHERE id=$1',[request.body.departmentId])
          if (department?.department) departments.push(department)
        }
        ids = departments.length ? departments.map(row => `asset-${row.department}`) : [`asset-${caller.department?.portalDepartment}`]
        if (!write && !warehouses.length && !resource && /^\/(stock-documents|count-sessions|reports)(\/|$)/.test(path)) {
          const all = DEPARTMENTS.filter(department => department !== 'audit').map(department => `asset-${department}`)
          ids = path === '/reports/cross-department' ? all : all.filter(id => programAllowed(caller,id))
          if (!ids.length) ids = ['invalid-program']
        }
        // A transfer cannot borrow write access from its other warehouse.
        if (!incomingTransferRead) for (const id of ids) requireProgram(caller, id, write)
        if (path.startsWith('/reports/') && path.endsWith('/export')) write = false
      }
      if (ids.length && !ids.some(id => programAllowed(caller, id, write))) requireProgram(caller, ids[0]!, write)
      next()
    } catch (error) { next(error) }
  }
}

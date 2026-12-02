import { Router } from 'express'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { ApiError } from '../../common/errors.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import { accessRows, programGroups, type ProgramGroup, DEPARTMENTS as ACCESS_DEPARTMENTS, PROGRAM_IDS as ACCESS_PROGRAMS } from './program-access.ts'

const PROGRAM_IDS = new Set(ACCESS_PROGRAMS.filter(id => id !== 'app-control'))

function requireIt(request: Parameters<typeof callerOf>[0]): void {
  const caller = callerOf(request)
  if (caller.department?.portalDepartment !== 'it') {
    throw ApiError.forbidden('Only IT can control program availability.')
  }
}

export function appControlRoutes(db: Database): Router {
  const routes = Router()
  routes.use('/app-control', (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    next()
  })

  routes.get('/app-control', async (request, response) => {
    const rows = await db.query<{ moduleId: string; enabled: boolean }>(
      `SELECT module_id AS "moduleId", enabled FROM app_controls ORDER BY module_id`
    )
    const caller = callerOf(request)
    sendData(response, {
      disabled: rows.filter((row) => !row.enabled).map((row) => row.moduleId),
      enabled: rows.filter((row) => row.enabled).map((row) => row.moduleId),
      access: caller.programAccess,
      department: caller.department?.portalDepartment ?? null,
      catalog: await programGroups(db),
      matrix: caller.department?.portalDepartment === 'it' ? await accessRows(db) : [],
      canManage: caller.department?.portalDepartment === 'it'
    })
  })

  routes.put('/app-control/catalog/:moduleId', async (request, response) => {
    requireIt(request)
    const moduleId = parse(z.enum(ACCESS_PROGRAMS as [string, ...string[]]), request.params.moduleId, 'path')
    if (moduleId === 'app-control' || moduleId === 'pc-setup') throw ApiError.validation('This program belongs to IT.')
    const { scope, ownerDepartment, revision, ownerAccess } = parse(z.object({
      scope: z.enum(['department','public']), ownerDepartment: z.enum(ACCESS_DEPARTMENTS),
      revision: z.number().int().positive(), ownerAccess: z.enum(['none','view','manage']).optional()
    }).strict(), request.body)
    const context = requestContext(db, request)
    const saved = await db.transaction({ ...context.audit, userId: context.caller.user.id }, async client => {
      const current = (await client.query<ProgramGroup>('SELECT module_id AS "moduleId",scope,owner_department AS "ownerDepartment",revision FROM program_catalog WHERE module_id=$1 FOR UPDATE', [moduleId])).rows[0]
      if (!current || current.revision !== revision) throw ApiError.conflict('This program group changed. Refresh and try again.')
      const existingAccess = (await client.query<{level:string}>('SELECT level FROM department_program_access WHERE module_id=$1 AND department=$2', [moduleId,ownerDepartment])).rows[0]?.level
      if (current.scope === scope && current.ownerDepartment === ownerDepartment && (scope === 'public' || !ownerAccess || ownerAccess === existingAccess)) return current
      const result = await client.query(`UPDATE program_catalog SET scope=$2,owner_department=$3,revision=revision+1,updated_at=now(),updated_by=$4
        WHERE module_id=$1 RETURNING module_id AS "moduleId",scope,owner_department AS "ownerDepartment",revision`, [moduleId,scope,ownerDepartment,context.caller.user.id])
      if (scope === 'department') {
        // Becoming department-only revokes other departments atomically. Old public grants cannot revive later.
        await client.query(`UPDATE department_program_access SET level=CASE WHEN department=$2 THEN $4 ELSE 'none' END,
          revision=revision+1,updated_at=now(),updated_by=$3 WHERE module_id=$1`, [moduleId,ownerDepartment,context.caller.user.id,ownerAccess ?? 'manage'])
      }
      return result.rows[0]
    })
    sendData(response, saved)
  })

  routes.put('/app-control/departments/:department/:moduleId', async (request, response) => {
    requireIt(request)
    const department = parse(z.enum(ACCESS_DEPARTMENTS), request.params.department, 'path')
    const moduleId = parse(z.string(), request.params.moduleId, 'path')
    if (!ACCESS_PROGRAMS.includes(moduleId) || moduleId === 'app-control') throw ApiError.validation('App control is reserved for IT.')
    const { level, revision } = parse(z.object({ level: z.enum(['none','view','manage']), revision: z.number().int().positive() }).strict(), request.body)
    const context = requestContext(db, request)
    const saved = await db.transaction({ ...context.audit, userId: context.caller.user.id }, async client => {
      const group = (await client.query<ProgramGroup>('SELECT scope,owner_department AS "ownerDepartment" FROM program_catalog WHERE module_id=$1 FOR UPDATE', [moduleId])).rows[0]
      if (!group || (group.scope === 'department' && group.ownerDepartment !== department)) {
        throw ApiError.validation('Make this a public program before assigning it to another department.')
      }
      const result = await client.query(`UPDATE department_program_access SET level=$3,revision=revision+1,updated_at=now(),updated_by=$4
        WHERE department=$1 AND module_id=$2 AND revision=$5 RETURNING department,module_id AS "moduleId",level,revision`,
        [department,moduleId,level,context.caller.user.id,revision])
      if (!result.rows.length) throw ApiError.conflict('This permission changed. Refresh and try again.')
      return result.rows[0]
    })
    sendData(response, saved)
  })

  routes.put('/app-control/:moduleId', async (request, response) => {
    requireIt(request)
    const moduleId = parse(z.string().min(1).max(100), request.params.moduleId, 'path')
    if (!PROGRAM_IDS.has(moduleId)) throw ApiError.validation('That program cannot be controlled.')
    const { enabled } = parse(z.object({ enabled: z.boolean() }).strict(), request.body)
    const context = requestContext(db, request)
    await db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
      await client.query(
        `INSERT INTO app_controls (module_id, enabled, updated_by)
         VALUES ($1, $2, $3)
         ON CONFLICT (module_id) DO UPDATE SET
           enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [moduleId, enabled, context.caller.user.id]
      )
    })
    sendData(response, { moduleId, enabled })
  })
  return routes
}

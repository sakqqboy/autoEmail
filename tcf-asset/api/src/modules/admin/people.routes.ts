/**
 * The administration screens' endpoints: who is in the directory, what they
 * may do here, and the few settings that change how the system behaves.
 *
 * `POST /directory/refresh` is the one route that acts as the caller against
 * TCG Workspace, with the token they signed in with. Nothing else here leaves
 * this server.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from '../../auth/guard.ts'
import type { IdentityService } from '../../auth/identity.service.ts'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse, pathId } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './people.service.ts'

const booleanQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional()
const idQuery = z.coerce.number().int().min(1).optional()
const id = z.number().int().min(1)
const roleCode = z.enum(['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'STAFF', 'AUDITOR'])

const userUpdate = z.object({ manualDepartmentId: id.nullable() }).strict()

const roleCreate = z
  .object({
    userId: id,
    role: z.enum(['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'AUDITOR']),
    departmentId: id.optional(),
    warehouseId: id.optional()
  })
  .strict()

const settingsUpdate = z
  .object({
    requisition: z
      .object({ internalRequiresApproval: z.boolean().optional(), requesterDepartmentApproval: z.boolean().optional() })
      .strict()
      .optional(),
    count: z
      .object({ defaultMode: z.enum(['FREEZE', 'SNAPSHOT']).optional(), blindByDefault: z.boolean().optional() })
      .strict()
      .optional(),
    pagination: z
      .object({ defaultPageSize: z.number().int().min(1).max(200).optional(), maxPageSize: z.number().int().min(1).max(200).optional() })
      .strict()
      .optional()
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one setting to change.')

export function peopleRoutes(db: Database, identity: IdentityService): Router {
  const routes = Router()

  routes.get('/users', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          q: z.string().min(1).max(100).optional(),
          departmentId: idQuery,
          role: roleCode.optional(),
          withoutDepartment: booleanQuery,
          isActive: booleanQuery,
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listUsers(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.get('/users/:id', async (request, response) => {
    sendData(response, await service.getUser(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/users/:id', async (request, response) => {
    const { manualDepartmentId } = parse(userUpdate, request.body)
    sendData(response, await service.setUserDepartment(requestContext(db, request), pathId(request.params.id), manualDepartmentId))
  })

  /**
   * The department names TCG Workspace sends that map to nothing here, with
   * how many people each leaves without a department. It is what the Settings
   * screen shows beside the mapping list, so an administrator can see the work
   * rather than having to look for it.
   */
  routes.get('/directory/unresolved', async (request, response) => {
    const context = requestContext(db, request)
    requireAdmin(context.caller, 'see which department names are unmapped')
    sendData(response, await service.unresolvedDepartments(context))
  })

  routes.post('/directory/refresh', async (request, response) => {
    const context = requestContext(db, request)
    requireAdmin(context.caller, 'refresh the directory')
    const token = request.bearerToken
    if (!token) throw ApiError.unauthorized('Sign in again to refresh the directory.')

    const counts = await identity.refresh(token, context.audit)
    sendData(response, { ...counts, unresolvedDepartments: await service.unresolvedDepartments(context) })
  })

  routes.get('/role-assignments', async (request, response) => {
    const query = parse(
      z.object({ userId: idQuery, role: roleCode.optional(), departmentId: idQuery, warehouseId: idQuery }).strict(),
      request.query,
      'query'
    )
    sendData(response, await service.listRoleAssignments(requestContext(db, request), query))
  })

  routes.post('/role-assignments', async (request, response) => {
    const created = await service.createRoleAssignment(requestContext(db, request), parse(roleCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.delete('/role-assignments/:id', async (request, response) => {
    await service.deleteRoleAssignment(requestContext(db, request), pathId(request.params.id))
    response.status(204).end()
  })

  routes.get('/settings', async (request, response) => {
    sendData(response, await service.getSettings(requestContext(db, request)))
  })

  routes.patch('/settings', async (request, response) => {
    const patch = parse(settingsUpdate, request.body)
    sendData(response, await service.updateSettings(requestContext(db, request), patch))
  })

  return routes
}

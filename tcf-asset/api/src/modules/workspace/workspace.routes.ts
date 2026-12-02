import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './workspace.service.ts'
import type { TcgSyncReader } from './tcg-sync.ts'
import type { ScannerIdentityResolver } from './scanner-identities.ts'

const nullableText = z.string().trim().min(1).max(500).nullable()
const employee = z.object({
  id: z.string().min(1), externalId: z.string().min(1), employeeCode: nullableText,
  fullName: z.string().min(1).max(500), firstName: z.string().max(250), lastName: z.string().max(250),
  nickname: nullableText, email: z.string().email().nullable(), phone: nullableText.optional(), deviceUserId: nullableText.optional(), status: z.string().min(1).max(100),
  employmentStatus: nullableText, organizationUnitId: nullableText, organizationUnitName: nullableText,
  organizationUnitType: nullableText,
  positionCode: nullableText, positionName: nullableText,
  assignmentResolution: z.enum(['RESOLVED', 'PARTIAL', 'UNRESOLVED']).nullable(),
  assignmentSource: z.enum(['API', 'MANUAL']).nullable(), externalEntityId: nullableText,
  externalDepartment: nullableText, externalTeamId: nullableText, externalPosition: nullableText, externalRole: nullableText.optional(),
  managerId: nullableText, managerName: nullableText, isActive: z.boolean(),
  lastSyncedAt: z.string().datetime()
}).strict()
const unit = z.object({
  id: z.string().min(1), code: z.string().min(1), name: z.string().min(1),
  type: z.string().regex(/^[A-Z][A-Z0-9_]{0,49}$/), parentId: nullableText,
  legalEntityId: nullableText, depth: z.number().int().min(0), employeeCount: z.number().int().min(0),
  kind: z.enum(['ROOT','ENTITY','UNIT','TEAM']).optional()
}).strict()
const position = z.object({
  id: z.string().min(1), code: z.string().min(1), name: z.string().min(1),
  rankOrder: z.number().int(), isManagement: z.boolean()
}).strict()
const snapshot = z.object({
  employees: z.array(employee).min(1).max(5000),
  catalog: z.object({ units: z.array(unit).max(5000), positions: z.array(position).max(1000) }).strict()
}).strict()

const homeData = z.object({
  favorites: z.array(z.string().max(200)).max(100),
  programUsage: z.record(z.string().max(200), z.object({
    count: z.number().int().min(1), lastUsedAt: z.string().datetime()
  }).strict()),
  drafts: z.array(z.object({
    id: z.string().min(1), department: z.enum(['accounting', 'audit', 'hr', 'it', 'legal', 'ma']),
    title: z.string().max(500), details: z.string().max(20000), updatedAt: z.string().datetime(),
    status: z.literal('draft')
  }).strict()).max(500),
  tasks: z.array(z.object({
    id: z.string().min(1), title: z.string().min(1).max(500), details: z.string().max(20000),
    status: z.enum(['in-progress', 'completed-on-time', 'completed-late']),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), createdAt: z.string().datetime()
  }).strict()).max(2000)
}).strict()

const id = z.string().trim().min(1).max(200)

export function workspaceRoutes(db: Database, readTcg: TcgSyncReader, resolveIdentities?: ScannerIdentityResolver): Router {
  const routes = Router()
  routes.post('/workspace/directory/resolve-scan-identities', async (request, response) => {
    const input = parse(z.object({ terminalId: id, deviceUserIds: z.array(z.string().trim().min(1).max(100)).max(500) }).strict(), request.body)
    sendData(response, resolveIdentities ? await resolveIdentities(requestContext(db, request), request.bearerToken!, input) : { matched: [], queued: false })
  })
  routes.get('/workspace/directory/employees', async (request, response) => {
    sendData(response, await service.employees(requestContext(db, request)))
  })
  routes.get('/workspace/directory/catalog', async (request, response) => {
    sendData(response, await service.catalog(requestContext(db, request)))
  })
  routes.get('/workspace/directory/summary', async (request, response) => {
    sendData(response, await service.summary(requestContext(db, request)))
  })
  routes.get('/workspace/directory/sync-readiness', async (request, response) => {
    sendData(response, await service.syncReadiness(requestContext(db, request)))
  })
  routes.post('/workspace/directory/sync', async (request, response) => {
    sendData(response, await service.sync(requestContext(db, request), parse(snapshot, request.body)))
  })
  routes.post('/workspace/directory/sync-tcg', async (request, response) => {
    parse(z.object({}).strict(), request.body ?? {})
    sendData(response, await service.syncFromTcg(requestContext(db, request), request.bearerToken!, readTcg))
  })
  routes.put('/workspace/directory/employees/:id/assignment', async (request, response) => {
    const input = parse(z.object({ organizationUnitId: nullableText, positionId: nullableText }).strict(), request.body)
    await service.assign(requestContext(db, request), parse(id, request.params.id ?? '', 'path'), input)
    sendData(response, null)
  })
  routes.put('/workspace/directory/employees/:id/manager', async (request, response) => {
    const input = parse(z.object({ managerEmployeeId: nullableText }).strict(), request.body)
    await service.manager(requestContext(db, request), parse(id, request.params.id ?? '', 'path'), input.managerEmployeeId)
    sendData(response, null)
  })
  routes.get('/workspace/directory/cross-company', async (request, response) => {
    const employeeId = typeof request.query.employeeId === 'string' ? parse(id, request.query.employeeId, 'query') : undefined
    sendData(response, await service.crossCompany(requestContext(db, request), employeeId))
  })
  routes.post('/workspace/directory/cross-company', async (request, response) => {
    const input = parse(z.object({
      employeeId: id, targetLegalEntityId: id, serviceType: z.string().trim().min(1).max(200),
      allocationPercent: z.number().min(0).max(100).nullable()
    }).strict(), request.body)
    response.status(201)
    sendData(response, await service.addCrossCompany(requestContext(db, request), input))
  })
  routes.delete('/workspace/directory/cross-company/:id', async (request, response) => {
    await service.removeCrossCompany(requestContext(db, request), parse(id, request.params.id ?? '', 'path'))
    response.status(204).end()
  })
  routes.get('/workspace/home', async (request, response) => {
    sendData(response, await service.home(requestContext(db, request)))
  })
  routes.put('/workspace/home', async (request, response) => {
    sendData(response, await service.saveHome(requestContext(db, request), parse(homeData, request.body)))
  })
  return routes
}


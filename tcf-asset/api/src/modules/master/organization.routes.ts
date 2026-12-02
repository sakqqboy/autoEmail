/**
 * Departments, their TCG Workspace names, stores and the places inside them.
 *
 * The routes read the request, call the service and send what it returns. The
 * shapes are the contract's (`openapi.yaml`, Organization tag) and the zod
 * schemas below are that contract in code: what is required, how long it may
 * be, and the pattern each code has to match.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse, pathId } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './organization.service.ts'

const CODE = /^[A-Z][A-Z0-9_]{1,19}$/
const WAREHOUSE_CODE = /^[A-Z][A-Z0-9_-]{1,19}$/
const LOCATION_CODE = /^[A-Z0-9][A-Z0-9_.-]{0,29}$/

const booleanQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional()

const idQuery = z.coerce.number().int().min(1).optional()

const departmentCreate = z
  .object({
    code: z.string().regex(CODE, 'two to twenty capitals, digits or underscores'),
    nameEn: z.string().min(1).max(100),
    nameTh: z.string().max(100).optional(),
    ownsStock: z.boolean(),
    portalDepartment: z.enum(['accounting', 'audit', 'hr', 'it', 'legal', 'ma']).optional()
  })
  .strict()

const departmentUpdate = z
  .object({
    nameEn: z.string().min(1).max(100).optional(),
    nameTh: z.string().max(100).nullable().optional(),
    ownsStock: z.boolean().optional(),
    isActive: z.boolean().optional()
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field to change.')

const warehouseCreate = z
  .object({
    code: z.string().regex(WAREHOUSE_CODE, 'two to twenty capitals, digits, dashes or underscores'),
    name: z.string().min(1).max(100),
    departmentId: z.number().int().min(1)
  })
  .strict()

const warehouseUpdate = z
  .object({ name: z.string().min(1).max(100).optional(), isActive: z.boolean().optional() })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field to change.')

const locationCreate = z
  .object({
    code: z.string().regex(LOCATION_CODE, 'capitals, digits, dot, dash or underscore'),
    name: z.string().min(1).max(100),
    sortOrder: z.number().int().default(0)
  })
  .strict()

const locationUpdate = z
  .object({
    name: z.string().min(1).max(100).optional(),
    sortOrder: z.number().int().optional(),
    isActive: z.boolean().optional()
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field to change.')

const aliasCreate = z.object({ alias: z.string().min(1).max(100), departmentId: z.number().int().min(1) }).strict()

export function organizationRoutes(db: Database): Router {
  const routes = Router()

  routes.get('/departments', async (request, response) => {
    const query = parse(z.object({ isActive: booleanQuery }).strict(), request.query, 'query')
    sendData(response, await service.listDepartments(requestContext(db, request), query))
  })

  routes.post('/departments', async (request, response) => {
    const created = await service.createDepartment(requestContext(db, request), parse(departmentCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/departments/:id', async (request, response) => {
    sendData(response, await service.getDepartment(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/departments/:id', async (request, response) => {
    const patch = parse(departmentUpdate, request.body)
    sendData(response, await service.updateDepartment(requestContext(db, request), pathId(request.params.id), patch))
  })

  routes.get('/department-aliases', async (request, response) => {
    sendData(response, await service.listAliases(requestContext(db, request)))
  })

  routes.post('/department-aliases', async (request, response) => {
    const { alias, departmentId } = parse(aliasCreate, request.body)
    response.status(201)
    sendData(response, await service.createAlias(requestContext(db, request), alias, departmentId))
  })

  routes.delete('/department-aliases/:id', async (request, response) => {
    await service.deleteAlias(requestContext(db, request), pathId(request.params.id))
    response.status(204).end()
  })

  routes.get('/warehouses', async (request, response) => {
    const query = parse(z.object({ departmentId: idQuery, isActive: booleanQuery }).strict(), request.query, 'query')
    sendData(response, await service.listWarehouses(requestContext(db, request), query))
  })

  routes.post('/warehouses', async (request, response) => {
    const created = await service.createWarehouse(requestContext(db, request), parse(warehouseCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/warehouses/:id', async (request, response) => {
    sendData(response, await service.getWarehouse(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/warehouses/:id', async (request, response) => {
    const patch = parse(warehouseUpdate, request.body)
    sendData(response, await service.updateWarehouse(requestContext(db, request), pathId(request.params.id), patch))
  })

  routes.get('/warehouses/:id/locations', async (request, response) => {
    const query = parse(z.object({ isActive: booleanQuery }).strict(), request.query, 'query')
    sendData(response, await service.listLocations(requestContext(db, request), pathId(request.params.id), query))
  })

  routes.post('/warehouses/:id/locations', async (request, response) => {
    const input = parse(locationCreate, request.body)
    response.status(201)
    sendData(response, await service.createLocation(requestContext(db, request), pathId(request.params.id), input))
  })

  routes.patch('/locations/:id', async (request, response) => {
    const patch = parse(locationUpdate, request.body)
    sendData(response, await service.updateLocation(requestContext(db, request), pathId(request.params.id), patch))
  })

  return routes
}

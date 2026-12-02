/**
 * The catalogue over HTTP: categories, units, items, their units and barcodes,
 * and what each store keeps of them.
 *
 * `/items` is the one list with paging, because it is the only one that grows
 * without limit. Categories and units are tens of rows and are sent whole —
 * paging them would only make the screens ask twice.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse, pathId, positiveQuantity, quantity } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './catalogue.service.ts'

const ITEM_CODE = /^[A-Z0-9][A-Z0-9_.-]{1,39}$/
const CATEGORY_CODE = /^[A-Z][A-Z0-9_-]{1,29}$/
const UNIT_CODE = /^[A-Z][A-Z0-9_]{0,15}$/
const BARCODE = /^[!-~]{1,64}$/

const booleanQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional()
const idQuery = z.coerce.number().int().min(1).optional()
const id = z.number().int().min(1)

const categoryCreate = z
  .object({ code: z.string().regex(CATEGORY_CODE), name: z.string().min(1).max(100), parentId: id.optional() })
  .strict()

const categoryUpdate = z
  .object({ name: z.string().min(1).max(100).optional(), parentId: id.nullable().optional(), isActive: z.boolean().optional() })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field to change.')

const unitCreate = z.object({ code: z.string().regex(UNIT_CODE), name: z.string().min(1).max(50) }).strict()

const unitUpdate = z
  .object({ name: z.string().min(1).max(50).optional(), isActive: z.boolean().optional() })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field to change.')

/** A conversion: how many base units one of this unit holds (at most 6 decimals). */
const itemUnit = z.object({ unitId: id, factorToBase: positiveQuantity(6) }).strict()
const barcodeInput = z.object({ barcode: z.string().regex(BARCODE), unitId: id }).strict()

const itemCreate = z
  .object({
    code: z.string().regex(ITEM_CODE),
    nameEn: z.string().min(1).max(200).optional(),
    nameTh: z.string().min(1).max(200).optional(),
    categoryId: id,
    baseUnitId: id,
    itemType: z.enum(['CONSUMABLE', 'ASSET']),
    isShareable: z.boolean().optional(),
    spec: z.string().max(2000).optional(),
    remark: z.string().max(2000).optional(),
    units: z.array(itemUnit).max(20).optional(),
    barcodes: z.array(barcodeInput).max(20).optional()
  })
  .strict()
  // An item with neither name could not be found by anybody afterwards.
  .refine((item) => !!item.nameEn?.trim() || !!item.nameTh?.trim(), 'Give the item an English or a Thai name.')

const itemUpdate = z
  .object({
    nameEn: z.string().max(200).nullable().optional(),
    nameTh: z.string().max(200).nullable().optional(),
    categoryId: id.optional(),
    baseUnitId: id.optional(),
    itemType: z.enum(['CONSUMABLE', 'ASSET']).optional(),
    isShareable: z.boolean().optional(),
    spec: z.string().max(2000).nullable().optional(),
    remark: z.string().max(2000).nullable().optional(),
    isActive: z.boolean().optional()
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'Send at least one field to change.')

const warehouseSetting = z
  .object({
    reorderPoint: quantity(),
    maxQty: positiveQuantity().nullable().optional(),
    defaultLocationId: id.nullable().optional()
  })
  .strict()
  .refine(
    (setting) => setting.maxQty == null || setting.maxQty >= setting.reorderPoint,
    'The most to keep cannot be less than the point it is reordered at.'
  )

export function catalogueRoutes(db: Database): Router {
  const routes = Router()

  // ── categories ──────────────────────────────────────────────────────────

  routes.get('/item-categories', async (request, response) => {
    const query = parse(z.object({ isActive: booleanQuery }).strict(), request.query, 'query')
    sendData(response, await service.listCategories(requestContext(db, request), query))
  })

  routes.post('/item-categories', async (request, response) => {
    const created = await service.createCategory(requestContext(db, request), parse(categoryCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/item-categories/:id', async (request, response) => {
    sendData(response, await service.getCategory(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/item-categories/:id', async (request, response) => {
    const patch = parse(categoryUpdate, request.body)
    sendData(response, await service.updateCategory(requestContext(db, request), pathId(request.params.id), patch))
  })

  routes.delete('/item-categories/:id', async (request, response) => {
    await service.deleteCategory(requestContext(db, request), pathId(request.params.id))
    response.status(204).end()
  })

  // ── units ───────────────────────────────────────────────────────────────

  routes.get('/units', async (request, response) => {
    const query = parse(z.object({ isActive: booleanQuery }).strict(), request.query, 'query')
    sendData(response, await service.listUnits(requestContext(db, request), query))
  })

  routes.post('/units', async (request, response) => {
    const created = await service.createUnit(requestContext(db, request), parse(unitCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/units/:id', async (request, response) => {
    sendData(response, await service.getUnit(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/units/:id', async (request, response) => {
    const patch = parse(unitUpdate, request.body)
    sendData(response, await service.updateUnit(requestContext(db, request), pathId(request.params.id), patch))
  })

  routes.delete('/units/:id', async (request, response) => {
    await service.deleteUnit(requestContext(db, request), pathId(request.params.id))
    response.status(204).end()
  })

  // ── items ───────────────────────────────────────────────────────────────

  routes.get('/items', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          q: z.string().min(1).max(100).optional(),
          categoryId: idQuery,
          warehouseId: idQuery,
          shareableOnly: booleanQuery,
          itemType: z.enum(['CONSUMABLE', 'ASSET']).optional(),
          isActive: booleanQuery,
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listItems(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.post('/items', async (request, response) => {
    const created = await service.createItem(requestContext(db, request), parse(itemCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/items/:id', async (request, response) => {
    const query = parse(z.object({ warehouseId: idQuery }).strict(), request.query, 'query')
    sendData(response, await service.getItem(requestContext(db, request), pathId(request.params.id), query.warehouseId))
  })

  routes.patch('/items/:id', async (request, response) => {
    const patch = parse(itemUpdate, request.body)
    sendData(response, await service.updateItem(requestContext(db, request), pathId(request.params.id), patch))
  })

  routes.put('/items/:id/units', async (request, response) => {
    const body = parse(z.object({ units: z.array(itemUnit).min(1).max(20) }).strict(), request.body)
    sendData(response, await service.replaceItemUnits(requestContext(db, request), pathId(request.params.id), body.units))
  })

  routes.post('/items/:id/barcodes', async (request, response) => {
    const body = parse(barcodeInput, request.body)
    response.status(201)
    sendData(response, await service.addBarcode(requestContext(db, request), pathId(request.params.id), body.barcode, body.unitId))
  })

  routes.delete('/items/:id/barcodes/:barcode', async (request, response) => {
    await service.removeBarcode(requestContext(db, request), pathId(request.params.id), String(request.params.barcode))
    response.status(204).end()
  })

  routes.get('/barcodes/:barcode', async (request, response) => {
    const query = parse(z.object({ warehouseId: idQuery }).strict(), request.query, 'query')
    sendData(
      response,
      await service.lookupBarcode(requestContext(db, request), String(request.params.barcode), query.warehouseId)
    )
  })

  // ── what a store keeps of an item ───────────────────────────────────────

  routes.get('/items/:id/warehouse-settings', async (request, response) => {
    sendData(response, await service.listWarehouseSettings(requestContext(db, request), pathId(request.params.id)))
  })

  routes.put('/items/:id/warehouse-settings/:warehouseId', async (request, response) => {
    const input = parse(warehouseSetting, request.body)
    sendData(
      response,
      await service.putWarehouseSetting(
        requestContext(db, request),
        pathId(request.params.id),
        pathId(request.params.warehouseId),
        input
      )
    )
  })

  return routes
}

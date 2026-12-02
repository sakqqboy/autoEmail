/**
 * Requisitions over HTTP, and the catalogue they are built from.
 *
 * `POST /requisitions/{id}/issue` is the fourth action that moves stock, so it
 * carries an `Idempotency-Key` like the other three: handing the same box over
 * twice because a network dropped the answer is exactly the failure the header
 * exists to prevent.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse, pathId, positiveQuantity, quantity } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import { withIdempotency } from '../stock/stock.service.ts'
import * as service from './requisition.service.ts'

const id = z.number().int().min(1)
const idQuery = z.coerce.number().int().min(1).optional()
const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date, as 2026-09-30')
const rowVersion = z.number().int().min(1)
const status = z.enum([
  'DRAFT',
  'SUBMITTED',
  'APPROVED_BY_REQUESTER_DEPT',
  'APPROVED',
  'PARTIALLY_ISSUED',
  'ISSUED',
  'RECEIVED',
  'REJECTED',
  'CANCELLED'
])

const lineInput = z
  .object({ itemId: id, unitId: id.optional(), qtyRequested: positiveQuantity(), remark: z.string().max(1000).optional() })
  .strict()

const create = z
  .object({
    sourceWarehouseId: id,
    needByDate: businessDate.optional(),
    purpose: z.string().min(1).max(1000),
    lines: z.array(lineInput).min(1).max(100)
  })
  .strict()

const update = z
  .object({
    rowVersion,
    needByDate: businessDate.nullable().optional(),
    purpose: z.string().min(1).max(1000).optional(),
    lines: z.array(lineInput).min(1).max(100).optional()
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 1, 'Send something to change besides the version.')

const approveBody = z
  .object({
    rowVersion,
    lines: z.array(z.object({ lineId: id, qtyApproved: quantity() }).strict()).optional(),
    comment: z.string().max(1000).optional()
  })
  .strict()

const reasonBody = z.object({ rowVersion, reason: z.string().min(1).max(1000) }).strict()

const issueBody = z
  .object({
    rowVersion,
    postingDate: businessDate.optional(),
    lines: z
      .array(
        z
          .object({
            lineId: id,
            qtyIssued: positiveQuantity(),
            locationId: id.optional(),
            assetUnitIds: z.array(id).max(500).optional()
          })
          .strict()
      )
      .min(1)
      .max(100)
  })
  .strict()

function idempotencyKey(header: string | undefined): string {
  const key = header?.trim()
  if (!key || key.length < 8 || key.length > 128) {
    throw ApiError.validation('This action needs an Idempotency-Key header.', [
      { field: 'Idempotency-Key', message: 'A new random value per action, reused only when retrying the same one.' }
    ])
  }
  return key
}

export function requisitionRoutes(db: Database): Router {
  const routes = Router()

  routes.get('/catalog', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          warehouseId: z.coerce.number().int().min(1),
          q: z.string().min(1).max(100).optional(),
          categoryId: idQuery,
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.browseCatalog(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.get('/requisitions', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          scope: z.enum(['mine', 'to-approve', 'to-issue', 'all']).default('mine'),
          status: status.optional(),
          warehouseId: idQuery,
          departmentId: idQuery,
          from: businessDate.optional(),
          to: businessDate.optional(),
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listRequisitions(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.post('/requisitions', async (request, response) => {
    const created = await service.createRequisition(requestContext(db, request), parse(create, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/requisitions/:id', async (request, response) => {
    sendData(response, await service.getRequisition(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/requisitions/:id', async (request, response) => {
    const patch = parse(update, request.body)
    sendData(response, await service.updateRequisition(requestContext(db, request), pathId(request.params.id), patch.rowVersion, patch))
  })

  routes.post('/requisitions/:id/submit', async (request, response) => {
    const body = parse(z.object({ rowVersion }).strict(), request.body)
    sendData(response, await service.submitRequisition(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  routes.post('/requisitions/:id/approve', async (request, response) => {
    const body = parse(approveBody, request.body)
    sendData(response, await service.approveRequisition(requestContext(db, request), pathId(request.params.id), body.rowVersion, body))
  })

  routes.post('/requisitions/:id/reject', async (request, response) => {
    const body = parse(reasonBody, request.body)
    sendData(response, await service.rejectRequisition(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.reason))
  })

  routes.post('/requisitions/:id/cancel', async (request, response) => {
    const body = parse(reasonBody, request.body)
    sendData(response, await service.cancelRequisition(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.reason))
  })

  routes.post('/requisitions/:id/issue', async (request, response) => {
    const context = requestContext(db, request)
    const key = idempotencyKey(request.get('idempotency-key'))
    const body = parse(issueBody, request.body)
    const requisitionId = pathId(request.params.id)
    const answer = await withIdempotency(
      context,
      key,
      { method: 'POST', path: `/requisitions/${requisitionId}/issue`, body },
      () => service.issueRequisition(context, requisitionId, body)
    )
    sendData(response, answer)
  })

  routes.post('/requisitions/:id/close-short', async (request, response) => {
    const body = parse(reasonBody, request.body)
    sendData(response, await service.closeShort(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.reason))
  })

  routes.post('/requisitions/:id/confirm-receipt', async (request, response) => {
    const body = parse(z.object({ rowVersion }).strict(), request.body)
    sendData(response, await service.confirmReceipt(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  return routes
}

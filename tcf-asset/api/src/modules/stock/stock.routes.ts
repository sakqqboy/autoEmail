/**
 * Stock over HTTP: what is on the shelf, how it got there, and the documents
 * that move it.
 *
 * The four actions that move stock — post, confirm-receipt, and in Phase 8
 * issuing a requisition and approving a count — require an `Idempotency-Key`.
 * A network that drops the answer must not be able to send the same delivery
 * into the store twice, and this is where that is enforced.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse, pathId, positiveQuantity } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './stock.service.ts'

const id = z.number().int().min(1)
const idQuery = z.coerce.number().int().min(1).optional()
const booleanQuery = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional()
const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date, as 2026-09-30')
const docType = z.enum(['RECEIVE', 'ISSUE', 'TRANSFER', 'RETURN', 'ADJUST', 'SCRAP'])
const movementType = z.enum(['RECEIPT', 'ISSUE', 'TRANSFER_OUT', 'TRANSFER_IN', 'RETURN', 'ADJUST_IN', 'ADJUST_OUT', 'SCRAP'])
const reasonCode = z.enum(['DAMAGED', 'LOST', 'EXPIRED', 'DATA_ERROR', 'COUNT_VARIANCE', 'OTHER'])
const rowVersion = z.number().int().min(1)

const lineInput = z
  .object({
    itemId: id,
    unitId: id.optional(),
    qty: positiveQuantity(),
    locationId: id.optional(),
    adjustSign: z.union([z.literal(-1), z.literal(1)]).optional(),
    unitCost: z.number().min(0).optional(),
    refLineId: id.optional(),
    assetUnitIds: z.array(id).max(500).optional(),
    remark: z.string().max(1000).optional()
  })
  .strict()

const documentCreate = z
  .object({
    docType,
    warehouseId: id,
    toWarehouseId: id.optional(),
    refDocumentId: id.optional(),
    reasonCode: reasonCode.optional(),
    counterpartyDepartmentId: id.optional(),
    remark: z.string().max(2000).optional(),
    lines: z.array(lineInput).min(1).max(500)
  })
  .strict()

const documentUpdate = z
  .object({
    rowVersion,
    reasonCode: reasonCode.optional(),
    counterpartyDepartmentId: id.optional(),
    remark: z.string().max(2000).nullable().optional(),
    lines: z.array(lineInput).min(1).max(500).optional()
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 1, 'Send something to change besides the version.')

const rowVersionBody = z.object({ rowVersion }).strict()
const reasonBody = z.object({ rowVersion, reason: z.string().min(1).max(1000) }).strict()

const postBody = z
  .object({
    rowVersion,
    postingDate: businessDate.optional(),
    newAssetUnits: z
      .array(
        z
          .object({
            lineId: id,
            units: z
              .array(
                z
                  .object({
                    assetTag: z.string().regex(/^[A-Z0-9][A-Z0-9_.-]{1,39}$/, 'capitals, digits, dot, dash or underscore'),
                    serialNo: z.string().max(100).optional(),
                    remark: z.string().max(1000).optional()
                  })
                  .strict()
              )
              .min(1)
              .max(500)
          })
          .strict()
      )
      .optional()
  })
  .strict()

const confirmBody = z
  .object({
    rowVersion,
    postingDate: businessDate.optional(),
    lines: z.array(z.object({ lineId: id, toLocationId: id }).strict()).optional()
  })
  .strict()

/** The header the contract makes compulsory on anything that moves stock. */
function idempotencyKey(header: string | undefined): string {
  const key = header?.trim()
  if (!key || key.length < 8 || key.length > 128) {
    throw ApiError.validation('This action needs an Idempotency-Key header.', [
      { field: 'Idempotency-Key', message: 'A new random value per action, reused only when retrying the same one.' }
    ])
  }
  return key
}

export function stockRoutes(db: Database): Router {
  const routes = Router()

  // ── what is there ───────────────────────────────────────────────────────

  routes.get('/stock/balances', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          warehouseId: z.coerce.number().int().min(1),
          locationId: idQuery,
          categoryId: idQuery,
          q: z.string().min(1).max(100).optional(),
          belowReorderPoint: booleanQuery,
          includeZero: booleanQuery,
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listBalances(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.get('/stock/ledger', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          warehouseId: z.coerce.number().int().min(1),
          itemId: idQuery,
          docType: docType.optional(),
          movementType: movementType.optional(),
          from: businessDate.optional(),
          to: businessDate.optional(),
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listLedger(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.get('/items/:id/stock', async (request, response) => {
    const query = parse(z.object({ warehouseId: z.coerce.number().int().min(1) }).strict(), request.query, 'query')
    sendData(response, await service.itemStock(requestContext(db, request), pathId(request.params.id), query.warehouseId))
  })

  routes.get('/items/:id/ledger', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({ warehouseId: z.coerce.number().int().min(1), from: businessDate.optional(), to: businessDate.optional() })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listLedger(requestContext(db, request), {
      ...query,
      itemId: pathId(request.params.id)
    })
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  // ── the documents ───────────────────────────────────────────────────────

  routes.get('/stock-documents', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          type: docType.optional(),
          status: z.enum(['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'IN_TRANSIT', 'POSTED', 'CANCELLED']).optional(),
          warehouseId: idQuery,
          incoming: booleanQuery,
          from: businessDate.optional(),
          to: businessDate.optional(),
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listDocuments(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.post('/stock-documents', async (request, response) => {
    const created = await service.createDocument(requestContext(db, request), parse(documentCreate, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/stock-documents/:id', async (request, response) => {
    sendData(response, await service.getDocument(requestContext(db, request), pathId(request.params.id)))
  })

  routes.patch('/stock-documents/:id', async (request, response) => {
    const patch = parse(documentUpdate, request.body)
    sendData(
      response,
      await service.updateDocument(requestContext(db, request), pathId(request.params.id), patch.rowVersion, patch)
    )
  })

  routes.post('/stock-documents/:id/submit', async (request, response) => {
    const body = parse(rowVersionBody, request.body)
    sendData(response, await service.submitDocument(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  routes.post('/stock-documents/:id/approve', async (request, response) => {
    const body = parse(rowVersionBody.extend({ comment: z.string().max(1000).optional() }).strict(), request.body)
    sendData(response, await service.approveDocument(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  routes.post('/stock-documents/:id/reject', async (request, response) => {
    const body = parse(reasonBody, request.body)
    sendData(
      response,
      await service.rejectDocument(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.reason)
    )
  })

  routes.post('/stock-documents/:id/cancel', async (request, response) => {
    const body = parse(reasonBody, request.body)
    sendData(
      response,
      await service.cancelDocument(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.reason)
    )
  })

  routes.post('/stock-documents/:id/post', async (request, response) => {
    const context = requestContext(db, request)
    const key = idempotencyKey(request.get('idempotency-key'))
    const body = parse(postBody, request.body)
    const documentId = pathId(request.params.id)
    const answer = await service.withIdempotency(
      context,
      key,
      { method: 'POST', path: `/stock-documents/${documentId}/post`, body },
      () => service.postDocument(context, documentId, body)
    )
    sendData(response, answer)
  })

  routes.post('/stock-documents/:id/confirm-receipt', async (request, response) => {
    const context = requestContext(db, request)
    const key = idempotencyKey(request.get('idempotency-key'))
    const body = parse(confirmBody, request.body)
    const documentId = pathId(request.params.id)
    const answer = await service.withIdempotency(
      context,
      key,
      { method: 'POST', path: `/stock-documents/${documentId}/confirm-receipt`, body },
      () => service.confirmReceipt(context, documentId, body)
    )
    sendData(response, answer)
  })

  routes.post('/stock-documents/:id/reverse', async (request, response) => {
    const body = parse(z.object({ reason: z.string().min(1).max(1000) }).strict(), request.body)
    response.status(201)
    sendData(response, await service.reverseDocument(requestContext(db, request), pathId(request.params.id), body.reason))
  })

  return routes
}

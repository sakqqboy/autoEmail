/**
 * The monthly count over HTTP.
 *
 * `PUT /count-sessions/{id}/lines` deliberately takes no `rowVersion`: several
 * people count different shelves at the same time, and making them queue
 * behind one another's saves would be the paper process again. Every figure is
 * a new entry, so two people cannot overwrite each other in the first place.
 *
 * `approve` moves stock, so it carries an `Idempotency-Key` like the other
 * three actions that do.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse, pathId, quantity } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import { withIdempotency } from '../stock/stock.service.ts'
import * as service from './count.service.ts'

const id = z.number().int().min(1)
const idQuery = z.coerce.number().int().min(1).optional()
const rowVersion = z.number().int().min(1)
const reasonCode = z.enum(['DAMAGED', 'LOST', 'EXPIRED', 'DATA_ERROR', 'COUNT_VARIANCE', 'OTHER'])

const open = z
  .object({
    warehouseId: id,
    periodYear: z.number().int().min(2000).max(2999),
    periodMonth: z.number().int().min(1).max(12),
    mode: z.enum(['FREEZE', 'SNAPSHOT']).optional(),
    isBlind: z.boolean().optional(),
    locationIds: z.array(id).max(200).optional(),
    includeZeroBalances: z.boolean().optional()
  })
  .strict()

const linesUpdate = z
  .object({
    lines: z
      .array(
        z
          .object({
            lineId: id,
            countedQty: quantity().optional(),
            reasonCode: reasonCode.nullable().optional(),
            note: z.string().max(1000).nullable().optional()
          })
          .strict()
          .refine(
            (line) => line.countedQty !== undefined || line.reasonCode !== undefined || line.note !== undefined,
            'Send a figure, a reason or a note for each line.'
          )
      )
      .min(1)
      .max(500)
  })
  .strict()

const approveBody = z
  .object({
    rowVersion,
    comment: z.string().max(1000).optional(),
    assets: z
      .array(
        z
          .object({
            lineId: id,
            newAssetUnits: z
              .array(
                z
                  .object({
                    assetTag: z.string().regex(/^[A-Z0-9][A-Z0-9_.-]{1,39}$/, 'capitals, digits, dot, dash or underscore'),
                    serialNo: z.string().max(100).optional()
                  })
                  .strict()
              )
              .max(500)
              .optional(),
            missingAssetUnitIds: z.array(id).max(500).optional()
          })
          .strict()
      )
      .max(200)
      .optional()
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

export function countRoutes(db: Database): Router {
  const routes = Router()

  routes.get('/count-sessions', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          warehouseId: idQuery,
          status: z.enum(['OPEN', 'COUNTING', 'REVIEW', 'ADJUSTED', 'CLOSED', 'CANCELLED']).optional(),
          periodYear: z.coerce.number().int().min(2000).max(2999).optional(),
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listCounts(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.post('/count-sessions', async (request, response) => {
    const created = await service.openCount(requestContext(db, request), parse(open, request.body))
    response.status(201)
    sendData(response, created)
  })

  routes.get('/count-sessions/:id', async (request, response) => {
    sendData(response, await service.getCount(requestContext(db, request), pathId(request.params.id)))
  })

  routes.get('/count-sessions/:id/lines', async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          locationId: idQuery,
          filter: z.enum(['all', 'uncounted', 'variance', 'recount']).default('all'),
          withEntries: z
            .enum(['true', 'false'])
            .transform((value) => value === 'true')
            .default(false)
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.listLines(requestContext(db, request), pathId(request.params.id), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.put('/count-sessions/:id/lines', async (request, response) => {
    const body = parse(linesUpdate, request.body)
    sendData(response, await service.recordLines(requestContext(db, request), pathId(request.params.id), body.lines))
  })

  routes.get('/count-sessions/:id/variance-report', async (request, response) => {
    sendData(response, await service.varianceReport(requestContext(db, request), pathId(request.params.id)))
  })

  routes.post('/count-sessions/:id/start', async (request, response) => {
    const body = parse(z.object({ rowVersion }).strict(), request.body)
    sendData(response, await service.startCount(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  routes.post('/count-sessions/:id/submit', async (request, response) => {
    const body = parse(z.object({ rowVersion }).strict(), request.body)
    sendData(response, await service.submitCount(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  routes.post('/count-sessions/:id/recount', async (request, response) => {
    const body = parse(z.object({ rowVersion, lineIds: z.array(id).min(1).max(500) }).strict(), request.body)
    sendData(
      response,
      await service.requestRecount(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.lineIds)
    )
  })

  routes.post('/count-sessions/:id/approve', async (request, response) => {
    const context = requestContext(db, request)
    const key = idempotencyKey(request.get('idempotency-key'))
    const body = parse(approveBody, request.body)
    const sessionId = pathId(request.params.id)
    const answer = await withIdempotency(
      context,
      key,
      { method: 'POST', path: `/count-sessions/${sessionId}/approve`, body },
      () => service.approveCount(context, sessionId, body)
    )
    sendData(response, answer)
  })

  routes.post('/count-sessions/:id/close', async (request, response) => {
    const body = parse(z.object({ rowVersion }).strict(), request.body)
    sendData(response, await service.closeCount(requestContext(db, request), pathId(request.params.id), body.rowVersion))
  })

  routes.post('/count-sessions/:id/cancel', async (request, response) => {
    const body = parse(z.object({ rowVersion, reason: z.string().min(1).max(1000) }).strict(), request.body)
    sendData(
      response,
      await service.cancelCount(requestContext(db, request), pathId(request.params.id), body.rowVersion, body.reason)
    )
  })

  return routes
}

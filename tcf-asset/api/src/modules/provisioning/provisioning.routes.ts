/**
 * `/email-provisioning/*` — the endpoints behind TCF Connect's "Email for New
 * Employee".
 *
 * Every rule is in the service; this parses, checks nothing itself, and answers
 * in the same envelope as the rest of the API.
 *
 * ── The provider credential is a field of one body and nothing else ──────
 *
 * An operator-supplied THAI DATA token is never a query parameter and never a
 * header of our own. DirectAdmin's key does not enter this route at all; it is
 * loaded from encrypted server configuration by the service. A query string
 * is written to the request log by almost every proxy there is, and a custom
 * header is the kind of thing that gets forwarded. It arrives in the body of
 * `POST /requests/{id}/provision` and of the preview, is used for that call,
 * and is not written down — `common/http.ts` logs the method, the path and the
 * status, never the body, and this is one of the reasons it must stay that way.
 */
import { Router } from 'express'
import { z } from 'zod'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse, pathId } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import * as service from './provisioning.service.ts'
import type { ProvisioningDeps } from './provisioning.service.ts'
import { cleanToken } from './token.ts'
import * as computers from './computers.ts'
import { newStartersToday } from './provisioning.repository.ts'
import { computerUpdates, notifyComputerChanges } from './computer-updates.ts'

const REQUEST_STATUSES = [
  'DRAFT', 'SUBMITTED', 'APPROVED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED', 'REJECTED', 'CANCELLED'
] as const

const text = (max: number): z.ZodType<string> => z.string().trim().min(1).max(max)

const item = z
  .object({
    employeeRef: z.string().trim().max(120).nullish(),
    employeeUserId: z.number().int().min(1).nullish(),
    address: text(254),
    displayName: text(120),
    jobTitle: z.string().trim().max(120).nullish(),
    department: z.string().trim().max(120).nullish(),
    computerChoice: z.enum(['EXISTING', 'REQUEST_IT']).nullish(),
    phone: z.string().trim().max(40).nullish(),
    birthDate: z.iso.date().nullish(),
    // A plain date, not a timestamp: a start date is a day in Bangkok, and an
    // instant would make it the day before for anybody reading it elsewhere.
    startDate: z.iso.date().nullish(),
    note: z.string().trim().max(500).nullish()
  })
  .strict()

const requestBody = z
  .object({
    note: z.string().trim().max(500).nullish(),
    serviceId: z.string().trim().min(1).max(120).nullish(),
    items: z.array(item).min(1).max(50)
  })
  .strict()

const createdDetailsBody = z.object({
  jobTitle: z.string().trim().max(120).nullish(),
  department: z.string().trim().max(120).nullish(),
  startDate: z.iso.date().nullish(),
  birthDate: z.iso.date().nullish(),
  phone: z.string().trim().max(40).nullish(),
  computerChoice: z.enum(['EXISTING', 'REQUEST_IT'])
}).strict()

/** A THAI DATA credential pasted by the operator. Never persisted or logged. */
const operatorToken = z.string().min(1).max(4000).transform(cleanToken)

const provisionBody = z
  .object({ token: operatorToken.optional(), note: z.string().trim().max(500).nullish() })
  .strict()

const previewBody = z.object({ token: operatorToken.optional() }).strict()
const providerBody = z.object({ token: operatorToken.optional() }).strict()

const rejectBody = z.object({ reason: text(500) }).strict()

const cancelBody = z.object({ reason: z.string().trim().max(500).nullish() }).strict()

export function provisioningRoutes(db: Database, deps: ProvisioningDeps): Router {
  const routes = Router()
  const base = '/email-provisioning'
  routes.use(base, (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    if (request.method !== 'GET') response.once('finish', () => {
      if (response.statusCode < 400) notifyComputerChanges()
    })
    next()
  })

  /** What the screen may offer, and the settings it has to show. */
  routes.get(`${base}/settings`, async (request, response) => {
    sendData(response, await service.settingsFor(requestContext(db, request), deps))
  })

  routes.get(`${base}/new-starters/today`, async (request, response) => {
    requestContext(db, request)
    sendData(response, await newStartersToday(db))
  })

  routes.get(`${base}/computers/availability`, async (request, response) => {
    sendData(response, await computers.getAvailability(requestContext(db, request)))
  })
  routes.get(`${base}/computers/updates`, async (request, response) => {
    const query = parse(z.object({ revision: z.string().max(100).optional() }).strict(), request.query, 'query')
    const controller = new AbortController()
    const close = (): void => controller.abort()
    response.on('close', close)
    try {
      const result = await computerUpdates(requestContext(db, request), query.revision ?? '', controller.signal)
      if (!controller.signal.aborted) sendData(response, result)
    } finally { response.off('close', close) }
  })
  routes.put(`${base}/computers/stock`, async (request, response) => {
    const { onHand } = parse(z.object({ onHand: z.number().int().min(0).max(100000) }).strict(), request.body)
    sendData(response, await computers.setOnHand(requestContext(db, request), onHand))
  })
  routes.get(`${base}/computers/requests`, async (request, response) => {
    sendData(response, await computers.listComputerRequests(requestContext(db, request), deps.secretVault))
  })
  routes.get(`${base}/computers/completed-handovers`, async (request, response) => {
    sendData(response, await computers.listCompletedHandovers(requestContext(db, request)))
  })
  routes.post(`${base}/computers/requests/:id/pick`, async (request, response) => {
    sendData(response, await computers.pickComputerRequest(requestContext(db, request), pathId(request.params.id), deps.secretVault))
  })
  routes.post(`${base}/computers/requests/:id/fulfill`, async (request, response) => {
    sendData(response, await computers.handleComputerRequest(requestContext(db, request), pathId(request.params.id), 'FULFILLED', deps.secretVault))
  })
  routes.post(`${base}/computers/requests/:id/ready`, async (request, response) => {
    sendData(response, await computers.handleComputerRequest(requestContext(db, request), pathId(request.params.id), 'READY', deps.secretVault))
  })
  routes.post(`${base}/computers/requests/:id/unable`, async (request, response) => {
    const { reason } = parse(z.object({ reason: text(500) }).strict(), request.body)
    sendData(response, await computers.handleComputerRequest(requestContext(db, request), pathId(request.params.id), 'UNABLE', deps.secretVault, reason))
  })

  /** The employee picker, over this server's copy of the TCG directory. */
  routes.get(`${base}/employees/search`, async (request, response) => {
    const query = parse(
      z.object({ q: z.string().trim().min(1).max(100), limit: z.coerce.number().int().min(1).max(50).default(20) }).strict(),
      request.query,
      'query'
    )
    sendData(response, await service.searchEmployees(requestContext(db, request), query.q, query.limit))
  })

  routes.post(`${base}/services/:serviceId/connection`, async (request, response) => {
    const { token } = parse(providerBody, request.body ?? {})
    const serviceId = parse(z.string().trim().min(1).max(120), request.params.serviceId, 'path')
    sendData(response, await service.serviceConnection(requestContext(db, request), deps, serviceId, token))
  })

  routes.post(`${base}/services/:serviceId/mailboxes`, async (request, response) => {
    const { token } = parse(providerBody, request.body ?? {})
    const serviceId = parse(z.string().trim().min(1).max(120), request.params.serviceId, 'path')
    sendData(response, await service.providerMailboxes(requestContext(db, request), deps, serviceId, token))
  })

  routes.get(`${base}/requests`, async (request, response) => {
    const query = parse(
      pageQuery
        .extend({
          status: z.enum(REQUEST_STATUSES).optional(),
          outstanding: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
          mine: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
          q: z.string().trim().min(1).max(100).optional(),
          sort: z.string().max(120).optional()
        })
        .strict(),
      request.query,
      'query'
    )
    const { rows, total } = await service.list(requestContext(db, request), query)
    sendData(response, rows, pageMeta(query.page, query.pageSize, total))
  })

  routes.get(`${base}/requests/:id`, async (request, response) => {
    sendData(response, await service.get(requestContext(db, request), pathId(request.params.id)))
  })

  routes.post(`${base}/requests`, async (request, response) => {
    const input = parse(requestBody, request.body)
    response.status(201)
    sendData(response, await service.create(requestContext(db, request), deps, input))
  })

  routes.patch(`${base}/requests/:id`, async (request, response) => {
    const input = parse(requestBody, request.body)
    sendData(response, await service.update(requestContext(db, request), deps, pathId(request.params.id), input))
  })

  routes.patch(`${base}/requests/:id/items/:itemId/details`, async (request, response) => {
    const input = parse(createdDetailsBody, request.body)
    sendData(response, await service.updateCreatedDetails(
      requestContext(db, request), pathId(request.params.id), pathId(request.params.itemId), {
        jobTitle: input.jobTitle ?? null, department: input.department ?? null,
        startDate: input.startDate ?? null, birthDate: input.birthDate ?? null,
        phone: input.phone ?? null, computerChoice: input.computerChoice
      }
    ))
  })

  /** The dry run. Creates nothing, whoever calls it and whatever they send. */
  routes.post(`${base}/requests/:id/preview`, async (request, response) => {
    const { token } = parse(previewBody, request.body ?? {})
    sendData(response, await service.preview(requestContext(db, request), deps, pathId(request.params.id), token))
  })

  routes.post(`${base}/requests/:id/submit`, async (request, response) => {
    sendData(response, await service.submit(requestContext(db, request), deps, pathId(request.params.id)))
  })

  routes.post(`${base}/requests/:id/cancel`, async (request, response) => {
    const { reason } = parse(cancelBody, request.body ?? {})
    sendData(response, await service.cancel(requestContext(db, request), pathId(request.params.id), reason ?? null))
  })

  routes.post(`${base}/requests/:id/reject`, async (request, response) => {
    const { reason } = parse(rejectBody, request.body)
    sendData(response, await service.reject(requestContext(db, request), pathId(request.params.id), reason))
  })

  /**
   * HR confirms and creates in one call; there is no IT approval stage.
   * The answer carries the one-time passwords, and it is the only time they
   * exist anywhere outside the vendor's own system.
   */
  routes.post(`${base}/requests/:id/provision`, async (request, response) => {
    const input = parse(provisionBody, request.body ?? {})
    sendData(response, await service.provision(requestContext(db, request), deps, pathId(request.params.id), input))
  })

  routes.get(`${base}/requests/:id/notification`, async (request, response) => {
    sendData(response, await service.notification(requestContext(db, request), deps, pathId(request.params.id)))
  })

  return routes
}

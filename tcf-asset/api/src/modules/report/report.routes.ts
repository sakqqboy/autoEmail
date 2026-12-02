import { Router, type Response } from 'express'
import { z } from 'zod'
import type { Database } from '../../db/pool.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { pageMeta, pageQuery } from '../../common/pagination.ts'
import { parse } from '../../common/validate.ts'
import * as service from './report.service.ts'
import type { ReportFormat } from './report.export.ts'

const id = z.coerce.number().int().min(1)
const optionalId = id.optional()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date, as 2026-09-30')
const format = z.enum(['json', 'xlsx', 'csv']).default('json')
const range = { from: date.optional(), to: date.optional() }
const docType = z.enum(['RECEIVE', 'ISSUE', 'TRANSFER', 'RETURN', 'ADJUST', 'SCRAP'])

const todayBangkok = (): string => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date())

function page<T>(rows: T[], pageNumber: number, pageSize: number): T[] {
  return rows.slice((pageNumber - 1) * pageSize, pageNumber * pageSize)
}

function sendFile(response: Response, body: Buffer, name: string, type: ReportFormat): void {
  const mime = type === 'xlsx'
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'text/csv; charset=utf-8'
  response.setHeader('Content-Type', mime)
  response.setHeader('Content-Disposition', `attachment; filename="${name}.${type}"`)
  response.send(body)
}

async function output(response: Response, context: ReturnType<typeof requestContext>, name: service.ReportName, title: string,
  rows: Record<string, unknown>[], type: 'json' | ReportFormat, pagination?: { page: number; pageSize: number }): Promise<void> {
  if (type === 'json') {
    if (pagination) sendData(response, page(rows, pagination.page, pagination.pageSize), pageMeta(pagination.page, pagination.pageSize, rows.length))
    else sendData(response, rows)
    return
  }
  sendFile(response, await service.file(context, name, type, service.table(name, title, rows)), name, type)
}

export function reportRoutes(db: Database): Router {
  const routes = Router()

  routes.get('/reports/stock-card', async (request, response) => {
    const query = parse(z.object({ itemId: id, warehouseId: id, ...range, format }).strict(), request.query, 'query')
    const context = requestContext(db, request)
    const card = await service.stockCard(context, query)
    if (query.format === 'json') return sendData(response, card)
    const rows = card.entries as Record<string, unknown>[]
    sendFile(response, await service.file(context, 'stock-card', query.format, service.table('stock-card', 'Stock card', rows)), 'stock-card', query.format)
  })

  routes.get('/reports/movement', async (request, response) => {
    const query = parse(pageQuery.extend({ warehouseId: id, docType: docType.optional(), ...range, format }).strict(), request.query, 'query')
    const context = requestContext(db, request)
    const rows = await service.movement(context, query)
    await output(response, context, 'movement', 'Stock movements', rows, query.format, query)
  })

  routes.get('/reports/balance', async (request, response) => {
    const query = parse(pageQuery.extend({ warehouseId: id, asOf: date.optional(), format }).strict(), request.query, 'query')
    const context = requestContext(db, request)
    const rows = await service.balance(context, query.warehouseId, query.asOf ?? todayBangkok())
    await output(response, context, 'balance', `Balance as of ${query.asOf ?? todayBangkok()}`, rows, query.format, query)
  })

  routes.get('/reports/low-stock', async (request, response) => {
    const query = parse(z.object({ warehouseId: optionalId, format }).strict(), request.query, 'query')
    const context = requestContext(db, request)
    const rows = await service.lowStock(context, query.warehouseId)
    await output(response, context, 'low-stock', 'Low stock', rows, query.format)
  })

  routes.get('/reports/count-accuracy', async (request, response) => {
    const query = parse(z.object({ warehouseId: optionalId, year: z.coerce.number().int().min(2000).max(2999).optional(), format }).strict(), request.query, 'query')
    const context = requestContext(db, request)
    const rows = await service.countAccuracy(context, query.warehouseId, query.year)
    await output(response, context, 'count-accuracy', 'Count accuracy', rows, query.format)
  })

  routes.get('/reports/cross-department', async (request, response) => {
    const query = parse(pageQuery.extend({ ...range, departmentId: optionalId, format }).strict(), request.query, 'query')
    const context = requestContext(db, request)
    const rows = await service.crossDepartment(context, query)
    await output(response, context, 'cross-department', 'Cross-department requisitions', rows, query.format, query)
  })

  routes.post('/reports/:name/export', async (request, response) => {
    const name = parse(z.enum(['stock-card', 'movement', 'balance', 'low-stock', 'count-accuracy', 'cross-department']), request.params.name, 'path')
    const body = parse(z.object({ format: z.literal('pdf'), rows: z.number().int().min(0) }).strict(), request.body)
    await service.recordExport(requestContext(db, request), name, body.format, body.rows)
    response.status(204).send()
  })

  return routes
}

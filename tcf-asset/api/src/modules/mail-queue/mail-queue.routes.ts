import { mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { extname, resolve } from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import type { Config } from '../../config.ts'
import { ApiError } from '../../common/errors.ts'
import { requestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import type { CentralMailQueue } from './mail-queue.service.ts'
import * as service from './mail-queue.service.ts'
import { mailSettingsInput, type MailSettings } from './mail-settings.ts'

const attachmentDir = (dataDir: string): string => resolve(dataDir, 'mail')

const createJob = z.object({
  clientRequestId: z.string().uuid(),
  tool: z.enum(['attendance', 'documents']),
  senderName: z.string().trim().min(1).max(300),
  senderEmail: z.string().email(),
  delayMs: z.number().int().min(0).max(60_000),
  allowDuplicate: z.boolean().default(false),
  items: z.array(z.object({
    employeeKey: z.string().min(1).max(500), recipientEmail: z.string().email(),
    subject: z.string().min(1).max(998), html: z.string().min(1).max(1_000_000),
    text: z.string().min(1).max(500_000), attachmentName: z.string().min(1).max(255)
  }).strict()).min(1).max(500)
}).strict()

const numericId = z.coerce.number().int().positive()

export function mailQueueRoutes(db: Database, config: Config, queue: CentralMailQueue, settings: MailSettings): Router {
  const routes = Router()
  const destination = attachmentDir(config.dataDir)
  mkdirSync(destination, { recursive: true })
  const upload = multer({
    storage: multer.diskStorage({
      destination,
      filename: (_request, file, done) => {
        const extension = extname(file.originalname).toLowerCase() === '.pdf' ? '.pdf' : '.bin'
        done(null, `${randomBytes(16).toString('hex')}${extension}`)
      }
    }),
    limits: { fileSize: 50 * 1024 * 1024, files: 1 }
  })

  routes.get('/mail-jobs/settings', async (request, response) => {
    sendData(response, await settings.status(requestContext(db, request)))
  })
  routes.put('/mail-jobs/settings', async (request, response) => {
    sendData(response, await settings.save(requestContext(db, request), parse(mailSettingsInput, request.body)))
  })
  routes.post('/mail-jobs/settings/verify', async (request, response) => {
    sendData(response, await settings.verify(requestContext(db, request)))
  })
  routes.post('/mail-jobs', async (request, response) => {
    const input = parse(createJob, request.body)
    const shared = await settings.load()
    response.status(201)
    sendData(response, await service.create(requestContext(db, request), queue, { ...input, delayMs: shared.delayMs }))
  })
  routes.get('/mail-jobs/:id', async (request, response) => {
    sendData(response, await service.read(requestContext(db, request), parse(numericId, request.params.id ?? '', 'path')))
  })
  routes.post('/mail-jobs/:jobId/items/:itemId/attachment', upload.single('file'), async (request, response) => {
    if (!request.file) throw ApiError.validation('The attachment upload did not contain a file.')
    sendData(response, await service.attach(
      requestContext(db, request), config.dataDir,
      parse(numericId, request.params.jobId ?? '', 'path'),
      parse(numericId, request.params.itemId ?? '', 'path'), request.file
    ))
  })
  routes.post('/mail-jobs/:id/start', async (request, response) => {
    response.status(202)
    sendData(response, await service.start(
      requestContext(db, request), queue, parse(numericId, request.params.id ?? '', 'path')
    ))
  })
  routes.post('/mail-jobs/:id/cancel', async (request, response) => {
    sendData(response, await service.cancel(requestContext(db, request), parse(numericId, request.params.id ?? '', 'path')))
  })
  return routes
}


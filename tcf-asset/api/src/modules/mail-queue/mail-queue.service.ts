import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { createReadStream } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative, resolve } from 'node:path'
import nodemailer from 'nodemailer'
import type { CentralSmtpConfig } from '../../config.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext } from '../../common/context.ts'
import type { Database } from '../../db/pool.ts'
import * as repository from './mail-queue.repository.ts'
import { isAdmin } from '../../auth/guard.ts'

export interface CentralMailQueue {
  isEnabled(): Promise<boolean>
  recover(): Promise<void>
  kick(): void
}

export function createCentralMailQueue(options: {
  db: Database
  smtp: CentralSmtpConfig
  loadSmtp?: () => Promise<CentralSmtpConfig>
  dataDir: string
}): CentralMailQueue {
  let draining: Promise<void> | null = null
  const attachmentDir = resolve(options.dataDir, 'mail')

  const queue: CentralMailQueue = {
    async isEnabled() {
      const smtp = options.loadSmtp ? await options.loadSmtp() : options.smtp
      return smtp.enabled && Boolean(smtp.host && (!smtp.username || smtp.password))
    },
    async recover() {
      await repository.recover(options.db)
      queue.kick()
    },
    kick() {
      if (draining) return
      // An infrastructure failure leaves the durable job for an operator or a
      // restart to inspect; it must never become an unhandled process error.
      draining = drain().catch(() => undefined).finally(() => { draining = null })
    }
  }

  async function drain(): Promise<void> {
    const smtp = options.loadSmtp ? await options.loadSmtp() : options.smtp
    if (!smtp.enabled) return
    const transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.encryption === 'tls',
      requireTLS: smtp.encryption === 'starttls',
      ignoreTLS: smtp.encryption === 'none',
      auth: smtp.username ? { user: smtp.username, pass: smtp.password } : undefined,
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 60_000
    })
    try {
      for (;;) {
        const job = await repository.claimNext(options.db)
        if (!job) return
        let cancelled = false
        for (const item of job.items.filter((candidate) => candidate.status === 'PENDING')) {
          if (await repository.cancellationRequested(options.db, job.id)) {
            cancelled = true
            break
          }
          await repository.markSending(options.db, item.id)
          try {
            if (!item.attachmentStoredName || !item.attachmentSha256 || !item.dedupeKey) {
              throw new Error('The attachment was not uploaded completely.')
            }
            if (!job.allowDuplicate && await repository.wasSent(options.db, item.id, item.dedupeKey)) {
              await repository.markItem(options.db, item.id, 'SKIPPED', {
                message: 'This exact document has already been sent to this employee.'
              })
              continue
            }
            const attachmentPath = resolve(attachmentDir, item.attachmentStoredName)
            const outside = relative(attachmentDir, attachmentPath)
            if (outside.startsWith('..') || resolve(attachmentDir, outside) !== attachmentPath) {
              throw new Error('The attachment path is outside central storage.')
            }
            await transport.sendMail({
              from: { name: job.senderName, address: job.senderEmail },
              to: item.recipientEmail,
              subject: item.subject,
              html: item.html,
              text: item.text,
              attachments: [{
                filename: item.attachmentName,
                content: createReadStream(attachmentPath),
                contentType: item.attachmentMime
              }]
            })
            await repository.markItem(options.db, item.id, 'SENT')
          } catch (error) {
            await repository.markItem(options.db, item.id, 'FAILED', safeMailFailure(error))
          }
          if (job.delayMs > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, job.delayMs))
        }
        await repository.finish(options.db, job.id, cancelled)
      }
    } finally {
      transport.close()
    }
  }
  return queue
}

export async function create(
  context: RequestContext,
  queue: CentralMailQueue,
  input: {
    clientRequestId: string
    tool: 'attendance' | 'documents'
    senderName: string
    senderEmail: string
    delayMs: number
    allowDuplicate: boolean
    items: repository.NewMailItem[]
  }
): Promise<repository.MailJobRow> {
  if (context.caller.programAccess) requireProgram(context.caller, input.tool === 'attendance' ? 'attendance-mail-sender' : 'document-mail-sender', true)
  else if (!isAdmin(context.caller) && !['hr', 'it'].includes(context.caller.department?.portalDepartment ?? '')) {
    throw ApiError.forbidden('Only HR and IT can use the shared mail senders.')
  }
  if (!await queue.isEnabled()) throw ApiError.validation('Central mail delivery has not been configured on the server yet.')
  const id = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.createJob(client, { ...input, userId: context.caller.user.id })
  )
  return (await repository.job(context.db, id))!
}

export async function read(context: RequestContext, id: number): Promise<repository.MailJobRow> {
  const value = await repository.job(context.db, id)
  if (!value || value.requestedBy !== context.caller.user.id) {
    throw ApiError.notFound('That mail run does not exist.')
  }
  return value
}

export async function attach(
  context: RequestContext,
  dataDir: string,
  jobId: number,
  itemId: number,
  file: Express.Multer.File
): Promise<repository.MailJobRow> {
  const owned = await read(context, jobId)
  if (!owned.items.some((item) => item.id === itemId)) throw ApiError.notFound('That mail item does not exist.')
  const bytes = await readFile(file.path)
  const header = bytes.subarray(0, 5).toString('ascii')
  if (header !== '%PDF-') {
    await unlink(file.path).catch(() => {})
    throw ApiError.validation('Only a real PDF document can be attached to a mail run.')
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const item = owned.items.find((candidate) => candidate.id === itemId)!
  const dedupeKey = createHash('sha256')
    .update(`${owned.tool}\u0000${item.employeeKey}\u0000${sha256}`)
    .digest('hex')
  const storedName = file.filename
  const saved = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.attach(client, jobId, itemId, { storedName, size: file.size, sha256, dedupeKey })
  )
  if (!saved) {
    await unlink(join(resolve(dataDir, 'mail'), storedName)).catch(() => {})
    throw ApiError.conflict('That mail run has already started, so its attachment cannot be replaced.')
  }
  return (await repository.job(context.db, jobId))!
}

export async function start(context: RequestContext, queue: CentralMailQueue, id: number): Promise<repository.MailJobRow> {
  if (!await queue.isEnabled()) throw ApiError.validation('Central mail delivery has not been configured on the server yet.')
  const queued = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.queue(client, id, context.caller.user.id)
  )
  if (!queued) throw ApiError.conflict('Upload every attachment before starting this mail run.')
  queue.kick()
  return (await repository.job(context.db, id))!
}

export async function cancel(context: RequestContext, id: number): Promise<repository.MailJobRow> {
  const changed = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    (client) => repository.requestCancel(client, id, context.caller.user.id)
  )
  if (!changed) throw ApiError.conflict('That mail run is not currently waiting or sending.')
  return (await repository.job(context.db, id))!
}

function safeMailFailure(error: unknown): { message: string; detail?: string } {
  const value = error as { code?: unknown; responseCode?: unknown; command?: unknown; message?: unknown }
  const code = typeof value.code === 'string' ? value.code : 'MAIL_ERROR'
  const response = typeof value.responseCode === 'number' ? ` SMTP ${value.responseCode}` : ''
  return {
    message: 'The mail server did not accept this message.',
    detail: `${code}${response}${typeof value.command === 'string' ? ` during ${value.command}` : ''}`
  }
}


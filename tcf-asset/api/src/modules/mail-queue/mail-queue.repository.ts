import type { Client, Database } from '../../db/pool.ts'

const ISO = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`

export interface NewMailItem {
  employeeKey: string
  recipientEmail: string
  subject: string
  html: string
  text: string
  attachmentName: string
}

export interface MailJobRow {
  id: number
  clientRequestId: string
  tool: 'attendance' | 'documents'
  status: 'DRAFT' | 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'CANCELLED'
  requestedBy: number
  senderName: string
  senderEmail: string
  delayMs: number
  allowDuplicate: boolean
  totalItems: number
  sentItems: number
  failedItems: number
  cancelRequested: boolean
  createdAt: string
  queuedAt: string | null
  startedAt: string | null
  finishedAt: string | null
  items: MailJobItemRow[]
}

export interface MailJobItemRow {
  id: number
  ordinal: number
  employeeKey: string
  recipientEmail: string
  subject: string
  html: string
  text: string
  attachmentName: string
  attachmentStoredName: string | null
  attachmentMime: string
  attachmentSize: number | null
  attachmentSha256: string | null
  dedupeKey: string | null
  status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED'
  failureMessage: string | null
  failureDetail: string | null
  sentAt: string | null
}

export async function createJob(
  client: Client,
  input: {
    userId: number
    clientRequestId: string
    tool: 'attendance' | 'documents'
    senderName: string
    senderEmail: string
    delayMs: number
    allowDuplicate: boolean
    items: NewMailItem[]
  }
): Promise<number> {
  const inserted = await client.query<{ id: number }>(
    `INSERT INTO mail_jobs
       (client_request_id, tool, requested_by, sender_name, sender_email, delay_ms, allow_duplicate, total_items)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (requested_by, client_request_id) DO UPDATE
       SET client_request_id = mail_jobs.client_request_id
     RETURNING id::int AS id`,
    [input.clientRequestId, input.tool, input.userId, input.senderName, input.senderEmail,
     input.delayMs, input.allowDuplicate, input.items.length]
  )
  const id = inserted.rows[0]!.id
  const existing = await client.query('SELECT 1 FROM mail_job_items WHERE job_id = $1 LIMIT 1', [id])
  if (existing.rowCount === 0) {
    for (const [index, item] of input.items.entries()) {
      await client.query(
        `INSERT INTO mail_job_items
           (job_id, ordinal, employee_key, recipient_email, subject, html_body, text_body, attachment_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, index + 1, item.employeeKey, item.recipientEmail, item.subject, item.html, item.text, item.attachmentName]
      )
    }
  }
  return id
}

const JOB_COLUMNS = `
  j.id::int AS id, j.client_request_id AS "clientRequestId", j.tool, j.status,
  j.requested_by::int AS "requestedBy", j.sender_name AS "senderName",
  j.sender_email AS "senderEmail", j.delay_ms AS "delayMs", j.allow_duplicate AS "allowDuplicate",
  j.total_items AS "totalItems", j.sent_items AS "sentItems", j.failed_items AS "failedItems",
  j.cancel_requested AS "cancelRequested", ${ISO('j.created_at')} AS "createdAt",
  CASE WHEN j.queued_at IS NULL THEN NULL ELSE ${ISO('j.queued_at')} END AS "queuedAt",
  CASE WHEN j.started_at IS NULL THEN NULL ELSE ${ISO('j.started_at')} END AS "startedAt",
  CASE WHEN j.finished_at IS NULL THEN NULL ELSE ${ISO('j.finished_at')} END AS "finishedAt"`

const ITEM_COLUMNS = `
  id::int AS id, ordinal, employee_key AS "employeeKey", recipient_email AS "recipientEmail",
  subject, html_body AS html, text_body AS text, attachment_name AS "attachmentName",
  attachment_stored_name AS "attachmentStoredName", attachment_mime AS "attachmentMime",
  attachment_size::int AS "attachmentSize", attachment_sha256 AS "attachmentSha256",
  dedupe_key AS "dedupeKey", status, failure_message AS "failureMessage",
  failure_detail AS "failureDetail",
  CASE WHEN sent_at IS NULL THEN NULL ELSE ${ISO('sent_at')} END AS "sentAt"`

export async function job(db: Database, id: number): Promise<MailJobRow | undefined> {
  const row = await db.one<Omit<MailJobRow, 'items'>>(`SELECT ${JOB_COLUMNS} FROM mail_jobs j WHERE j.id = $1`, [id])
  if (!row) return undefined
  const items = await db.query<MailJobItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM mail_job_items WHERE job_id = $1 ORDER BY ordinal`, [id]
  )
  return { ...row, items }
}

export async function attach(
  client: Client,
  jobId: number,
  itemId: number,
  file: { storedName: string; size: number; sha256: string; dedupeKey: string }
): Promise<boolean> {
  const result = await client.query(
    `UPDATE mail_job_items i SET attachment_stored_name = $3, attachment_size = $4,
       attachment_sha256 = $5, dedupe_key = $6, updated_at = now()
     FROM mail_jobs j
     WHERE i.id = $2 AND i.job_id = $1 AND j.id = i.job_id AND j.status = 'DRAFT'`,
    [jobId, itemId, file.storedName, file.size, file.sha256, file.dedupeKey]
  )
  return (result.rowCount ?? 0) > 0
}

export async function queue(client: Client, jobId: number, userId: number): Promise<boolean> {
  const result = await client.query(
    `UPDATE mail_jobs SET status = 'QUEUED', queued_at = now(), updated_at = now()
     WHERE id = $1 AND requested_by = $2 AND status = 'DRAFT'
       AND total_items > 0
       AND NOT EXISTS (
         SELECT 1 FROM mail_job_items WHERE job_id = $1 AND attachment_stored_name IS NULL
       )`,
    [jobId, userId]
  )
  return (result.rowCount ?? 0) > 0
}

export async function requestCancel(client: Client, jobId: number, userId: number): Promise<boolean> {
  const result = await client.query(
    `UPDATE mail_jobs SET cancel_requested = true, updated_at = now()
     WHERE id = $1 AND requested_by = $2 AND status IN ('QUEUED', 'RUNNING')`,
    [jobId, userId]
  )
  return (result.rowCount ?? 0) > 0
}

export async function recover(db: Database): Promise<void> {
  await db.transaction({ userId: null }, async (client) => {
    await client.query(
      `UPDATE mail_job_items SET status = 'FAILED',
         failure_message = 'Delivery was interrupted before the server could confirm it.',
         failure_detail = 'No automatic retry was made. Review this recipient and use Send again if needed.',
         updated_at = now() WHERE status = 'SENDING'`
    )
    await client.query(
      `UPDATE mail_jobs SET status = 'QUEUED', updated_at = now()
       WHERE status = 'RUNNING' AND cancel_requested = false`
    )
  })
}

export async function claimNext(db: Database): Promise<MailJobRow | undefined> {
  const id = await db.transaction({ userId: null }, async (client) => {
    const next = await client.query<{ id: number }>(
      `SELECT id::int FROM mail_jobs WHERE status = 'QUEUED' ORDER BY id
       FOR UPDATE SKIP LOCKED LIMIT 1`
    )
    const jobId = next.rows[0]?.id
    if (!jobId) return undefined
    await client.query(
      `UPDATE mail_jobs SET status = 'RUNNING', started_at = coalesce(started_at, now()), updated_at = now()
       WHERE id = $1`, [jobId]
    )
    return jobId
  })
  return id ? job(db, id) : undefined
}

export async function markSending(db: Database, itemId: number): Promise<void> {
  await db.transaction({ userId: null }, (client) => client.query(
    `UPDATE mail_job_items SET status = 'SENDING', failure_message = NULL,
       failure_detail = NULL, updated_at = now() WHERE id = $1`, [itemId]
  ).then(() => undefined))
}

export async function wasSent(db: Database, itemId: number, dedupeKey: string): Promise<boolean> {
  const row = await db.one(
    `SELECT 1 FROM mail_job_items WHERE dedupe_key = $1 AND status = 'SENT' AND id <> $2 LIMIT 1`,
    [dedupeKey, itemId]
  )
  return Boolean(row)
}

export async function markItem(
  db: Database,
  itemId: number,
  status: 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED',
  failure?: { message: string; detail?: string }
): Promise<void> {
  await db.transaction({ userId: null }, (client) => client.query(
    `UPDATE mail_job_items SET status = $2, failure_message = $3, failure_detail = $4,
       sent_at = CASE WHEN $2 = 'SENT' THEN now() ELSE NULL END, updated_at = now()
     WHERE id = $1`,
    [itemId, status, failure?.message ?? null, failure?.detail ?? null]
  ).then(() => undefined))
}

export async function cancellationRequested(db: Database, jobId: number): Promise<boolean> {
  const row = await db.one<{ cancelRequested: boolean }>(
    'SELECT cancel_requested AS "cancelRequested" FROM mail_jobs WHERE id = $1', [jobId]
  )
  return row?.cancelRequested === true
}

export async function finish(db: Database, jobId: number, cancelled: boolean): Promise<void> {
  await db.transaction({ userId: null }, async (client) => {
    if (cancelled) {
      await client.query(
        `UPDATE mail_job_items SET status = 'CANCELLED', updated_at = now()
         WHERE job_id = $1 AND status IN ('PENDING', 'SENDING')`, [jobId]
      )
    }
    await client.query(
      `UPDATE mail_jobs j SET
         sent_items = counts.sent, failed_items = counts.failed,
         status = CASE
           WHEN $2 THEN 'CANCELLED'
           WHEN counts.failed = 0 THEN 'COMPLETED'
           ELSE 'PARTIAL' END,
         finished_at = now(), updated_at = now()
       FROM (
         SELECT count(*) FILTER (WHERE status = 'SENT')::int AS sent,
                count(*) FILTER (WHERE status = 'FAILED')::int AS failed
         FROM mail_job_items WHERE job_id = $1
       ) counts WHERE j.id = $1`,
      [jobId, cancelled]
    )
  })
}


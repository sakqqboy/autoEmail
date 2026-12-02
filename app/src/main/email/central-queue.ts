import type { OutgoingMessage } from '../../core/email/send'
import { employeeKey, type RunProgress, type RunSummary, type ToolId } from '../../shared/types'
import type { SendableRow } from '../../core/email/send'
import { isCentralAssetApiConfigured, requestFromRenderer, uploadMailAttachment } from '../api/tcf-asset'
import { verifyAttachment } from './transport'
import type { SenderIdentity } from './runner'

interface CentralMailItem {
  id: number
  ordinal: number
  employeeKey: string
  status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED'
  failureMessage: string | null
  failureDetail: string | null
}

interface CentralMailJob {
  id: number
  status: 'DRAFT' | 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'CANCELLED'
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  items: CentralMailItem[]
}

let currentJobId: number | null = null
const sentByTool: Record<ToolId, Set<string>> = {
  attendance: new Set(),
  documents: new Set()
}

export async function centralMailEnabled(): Promise<boolean> {
  const result = await requestFromRenderer<{ enabled: boolean }>({ path: '/mail-jobs/settings' })
  if (!result.enabled && isCentralAssetApiConfigured()) {
    throw new Error('Central mail delivery has not been configured. Please contact IT.')
  }
  return result.enabled
}

export function centralMailRunning(): boolean {
  return currentJobId !== null
}

export function centralAlreadySent(tool: ToolId): string[] {
  return [...sentByTool[tool]]
}

export async function stopCentralMail(): Promise<void> {
  if (currentJobId === null) return
  await requestFromRenderer({ method: 'POST', path: `/mail-jobs/${currentJobId}/cancel`, body: {} }).catch(() => undefined)
}

export async function startCentralRun<TRow extends SendableRow>(options: {
  tool: ToolId
  rows: TRow[]
  isSendable(row: TRow): boolean
  buildMessage(row: TRow): OutgoingMessage
  from: SenderIdentity
  delayMs: number
  /** A deliberate Send again action; ordinary batches remain deduplicated centrally. */
  allowDuplicate?: boolean
  onProgress(event: RunProgress): void
}): Promise<RunSummary> {
  if (currentJobId !== null) throw new Error('A central mail run is already in progress.')
  const already = sentByTool[options.tool]
  const prepared: Array<{ row: TRow; key: string; message: OutgoingMessage }> = []
  for (const row of options.rows) {
    if (!options.isSendable(row)) continue
    const key = employeeKey(row.employee)
    if (already.has(key)) continue
    const message = options.buildMessage(row)
    await verifyAttachment(message.attachmentPath)
    prepared.push({ row, key, message })
  }
  if (prepared.length === 0) {
    const now = new Date().toISOString()
    return { sent: [], failed: [], skipped: [], stopped: false, startedAt: now, finishedAt: now }
  }

  const created = await requestFromRenderer<CentralMailJob>({
    method: 'POST', path: '/mail-jobs', body: {
      clientRequestId: crypto.randomUUID(),
      tool: options.tool,
      senderName: options.from.name,
      senderEmail: options.from.address,
      delayMs: options.delayMs,
      allowDuplicate: options.allowDuplicate === true,
      items: prepared.map(({ key, message }) => ({
        employeeKey: key,
        recipientEmail: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachmentName: message.attachmentName
      }))
    }
  })

  currentJobId = created.id
  try {
    for (const [index, entry] of prepared.entries()) {
      const item = created.items[index]
      if (!item) throw new Error('The central mail queue returned an incomplete item list.')
      await uploadMailAttachment(created.id, item.id, entry.message.attachmentPath)
    }
    await requestFromRenderer<CentralMailJob>({ method: 'POST', path: `/mail-jobs/${created.id}/start`, body: {} })
    return await follow(options.tool, created.id, options.onProgress)
  } finally {
    currentJobId = null
  }
}

async function follow(tool: ToolId, jobId: number, onProgress: (event: RunProgress) => void): Promise<RunSummary> {
  const seen = new Map<number, CentralMailItem['status']>()
  let snapshot: CentralMailJob
  for (;;) {
    snapshot = await requestFromRenderer<CentralMailJob>({ path: `/mail-jobs/${jobId}` })
    for (const item of snapshot.items) {
      if (seen.get(item.id) === item.status) continue
      seen.set(item.id, item.status)
      const base = { tool, employeeKey: item.employeeKey, index: item.ordinal - 1, total: snapshot.items.length }
      if (item.status === 'SENDING') onProgress({ ...base, type: 'sending' })
      if (item.status === 'SENT') {
        sentByTool[tool].add(item.employeeKey)
        onProgress({ ...base, type: 'sent', at: new Date().toISOString() })
      }
      if (item.status === 'FAILED') {
        onProgress({ ...base, type: 'failed', at: new Date().toISOString(),
          message: item.failureMessage ?? 'The email could not be sent.',
          ...(item.failureDetail ? { detail: item.failureDetail } : {}) })
      }
    }
    if (snapshot.status === 'COMPLETED' || snapshot.status === 'PARTIAL' || snapshot.status === 'CANCELLED') break
    await new Promise((resolve) => setTimeout(resolve, 750))
  }
  const sent = snapshot.items.filter((item) => item.status === 'SENT').map((item) => item.employeeKey)
  const failed = snapshot.items.filter((item) => item.status === 'FAILED').map((item) => ({
    employeeKey: item.employeeKey,
    message: item.failureMessage ?? 'The email could not be sent.',
    ...(item.failureDetail ? { detail: item.failureDetail } : {})
  }))
  const skipped = snapshot.items.filter((item) => item.status === 'SKIPPED' || item.status === 'CANCELLED')
    .map((item) => item.employeeKey)
  if (snapshot.status === 'CANCELLED') {
    onProgress({ tool, type: 'stopped', sentSoFar: sent.length, remaining: skipped.length })
  }
  return {
    sent, failed, skipped, stopped: snapshot.status === 'CANCELLED',
    startedAt: snapshot.startedAt ?? snapshot.createdAt,
    finishedAt: snapshot.finishedAt ?? new Date().toISOString()
  }
}


import { requireOfficeFile, requireOfficeHost } from '../network-monitor/office-target'
/**
 * The one place TCF Connect talks to the TCF ASSET API.
 *
 * Three rules it exists to keep:
 *
 *  - **The token never leaves the main process.** The renderer asks for data
 *    through `window.api.asset.*`; this attaches the TCG Workspace token the
 *    session already holds. A screen cannot send a request of its own, and a
 *    screen never sees the token.
 *  - **Every answer is the contract's envelope.** `{ success, data }` or
 *    `{ success, error }`. Anything else — an HTML error page from something
 *    that is not our server, a socket that closed — becomes `UNREACHABLE`
 *    rather than a crash inside a screen.
 *  - **`X-Client-Version` on every request.** The server refuses a build older
 *    than it supports, and the operator is told to update rather than left
 *    with a screen that half works.
 *
 * The desktop entry point pins both Local and Production to the company API.
 * Standalone development adapters can still exercise the transport with fixtures.
 */
import { app } from 'electron'
import { readFile, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { AssetConnection, AssetExportRequest, AssetFailure, AssetHealth, AssetMe, AssetRequest, AssetVersion } from '../../shared/asset'
import { ASSET_API_URL, ASSET_ERROR_CODES, PRODUCTION_ASSET_API_URL } from '../../shared/asset'
import { networkDataSource, productionNetworkPath } from '../network-monitor/data-source'
import { requireSignedIn, requireAccessToken } from '../auth/session'
import type { AssetPdfTable } from '../report/asset-pdf'

/** Long enough for a directory check that has to reach TCG, short enough to give up on. */
const TIMEOUT_MS = 20_000
export const CENTRAL_API_URL = PRODUCTION_ASSET_API_URL

export class AssetApiError extends Error {
  readonly failure: AssetFailure

  constructor(failure: AssetFailure) {
    super(failure.message)
    this.name = 'AssetApiError'
    this.failure = failure
  }
}

export function assetApiUrl(): string {
  if (app.isPackaged) return CENTRAL_API_URL
  const configured = process.env['TCF_CONNECT_API_URL']?.trim() || process.env['TCF_ASSET_API_URL']?.trim()
  if (configured) return safeCentralUrl(configured)

  // IT can place one small file on every workstation without rebuilding the
  // application.  ProgramData is shared by Windows accounts on the machine;
  // the file contains only the API address, never a credential.
  const programData = process.env['PROGRAMDATA']?.trim()
  if (programData) {
    try {
      const value = JSON.parse(readFileSync(join(programData, 'TCF Connect', 'server.json'), 'utf8')) as { apiUrl?: unknown }
      if (typeof value.apiUrl !== 'string' || !value.apiUrl.trim()) throw new Error('apiUrl is missing')
      return safeCentralUrl(value.apiUrl)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('The shared TCF Connect server configuration is not valid.', { cause: error })
      }
    }
  }
  return ASSET_API_URL
}

export function usesProductionData(): boolean {
  return assetApiUrl() === CENTRAL_API_URL
}

/** True when IT deliberately pointed this workstation at the shared host. */
export function isCentralAssetApiConfigured(): boolean {
  if (app.isPackaged) return true
  if (process.env['TCF_CONNECT_API_URL']?.trim() || process.env['TCF_ASSET_API_URL']?.trim()) return true
  const programData = process.env['PROGRAMDATA']?.trim()
  if (!programData) return Boolean(app.isPackaged)
  try {
    const value = JSON.parse(readFileSync(join(programData, 'TCF Connect', 'server.json'), 'utf8')) as { apiUrl?: unknown }
    if (typeof value.apiUrl !== 'string' || !value.apiUrl.trim()) throw new Error('apiUrl is missing')
    safeCentralUrl(value.apiUrl)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return Boolean(app.isPackaged)
    throw new Error('The shared TCF Connect server configuration is not valid.', { cause: error })
  }
}

function safeCentralUrl(value: string): string {
  const url = new URL(value)
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1'
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) {
    throw new Error('The central TCF Connect API must use HTTPS.')
  }
  return url.toString().replace(/\/+$/, '')
}

export async function getHealth(request: typeof fetch = fetch): Promise<AssetHealth> {
  // No token: a store that cannot be reached must say so even when nobody is
  // signed in, and the API leaves /health open for exactly that.
  return call<AssetHealth>('/health', { authenticated: false, request })
}

export async function getVersion(request: typeof fetch = fetch): Promise<AssetVersion> {
  return call<AssetVersion>('/version', { authenticated: false, request })
}

export async function getMe(request: typeof fetch = fetch): Promise<AssetMe> {
  return call<AssetMe>('/auth/me', { request })
}

/**
 * Everything the program needs to open, in the order the screens need it: is
 * the server there, is this build recent enough, and who is this.
 */
export async function connect(request: typeof fetch = fetch): Promise<AssetConnection> {
  const health = await getHealth(request)
  const version = await getVersion(request)
  const me = await getMe(request)
  return { health, version, me }
}

/**
 * The paths the renderer may ask for, and with which methods.
 *
 * The renderer builds a path, so this is what stops a screen — or anything
 * that ever manages to run inside one — asking the stores server for something
 * TCF Connect does not offer. Each entry is the contract's own path with its
 * ids as `:id`; nothing else is accepted, and neither is a path that walks
 * upwards (`..`) or carries a host.
 */
const ALLOWED: { method: string; path: RegExp }[] = [
  { method: 'GET', path: /^\/it-issues(?:\/\d+)?$/ },
  { method: 'POST', path: /^\/it-issues(?:\/\d+\/comments)?$/ },
  { method: 'PUT', path: /^\/it-issues\/\d+$/ },
  { method: 'GET', path: /^\/network-monitor(?:\/(?:incidents|live))?$/ },
  { method: 'GET', path: /^\/network-monitor\/connection$/ },
  { method: 'PUT', path: /^\/network-monitor\/connection$/ },
  { method: 'POST', path: /^\/network-monitor\/devices\/\d+\/proxy$/ },
  { method: 'POST', path: /^\/network-monitor\/collectors\/enrollment$/ },
  { method: 'GET', path: /^\/scanner-attendance\/(?:settings|terminals\/[A-Za-z0-9_-]+\/(?:state|scans|export))$/ },
  { method: 'POST', path: /^\/scanner-attendance\/terminals\/[A-Za-z0-9_-]+\/sync$/ },
  { method: 'POST', path: /^\/network-monitor\/(?:devices|discovery|hpe\/connect|devices\/\d+\/(?:check|restart)|incidents\/\d+\/acknowledge)$/ },
  { method: 'PUT', path: /^\/network-monitor\/devices\/\d+$/ },
  { method: 'GET', path: /^\/workspace\/organization\/config$/ },
  { method: 'PUT', path: /^\/workspace\/organization\/(?:types|units|positions|profiles|bindings)\/[^/]+$/ },
  { method: 'POST', path: /^\/workspace\/directory\/resolve-scan-identities$/ },
  { method: 'GET', path: /^\/it-assets(?:\/options|\/\d+)?$/ },
  { method: 'POST', path: /^\/it-assets(?:\/categories|\/\d+\/(?:assign|return|repair|finish-repair))?$/ },
  { method: 'PUT', path: /^\/it-assets\/(?:categories\/)?\d+$/ },
  { method: 'DELETE', path: /^\/it-assets\/categories\/\d+$/ },
  { method: 'GET', path: /^\/app-control$/ },
  { method: 'PUT', path: /^\/app-control\/catalog\/[a-z-]+$/ },
  { method: 'PUT', path: /^\/app-control\/[a-z-]+$/ },
  { method: 'PUT', path: /^\/app-control\/departments\/(accounting|audit|hr|it|legal|ma)\/[a-z-]+$/ },
  { method: 'GET', path: /^\/(health|version|auth\/me|settings|departments|department-aliases|warehouses|item-categories|units|items|users|role-assignments|dashboard|stock-documents)$/ },
  { method: 'GET', path: /^\/workspace\/(?:home|directory\/(?:employees|catalog|summary|sync-readiness|cross-company))$/ },
  { method: 'GET', path: /^\/workforce\/(?:settings|presence|member-status|leaves|attendance)$/ },
  { method: 'PUT', path: /^\/workforce\/attendance\/(?:overnight|review)$/ },
  { method: 'GET', path: /^\/mail-jobs\/(?:settings|\d+)$/ },
  { method: 'PUT', path: /^\/mail-jobs\/settings$/ },
  { method: 'POST', path: /^\/mail-jobs\/settings\/verify$/ },
  { method: 'GET', path: /^\/stock\/(balances|ledger)$/ },
  { method: 'GET', path: /^\/(catalog|requisitions)$/ },
  { method: 'GET', path: /^\/chat\/(?:conversations|unread|presence|updates)$/ },
  { method: 'GET', path: /^\/chat\/with\/[^/]+$/ },
  { method: 'GET', path: /^\/announcements\/(?:for-me|posted-by\/[a-z-]+)$/ },
  { method: 'GET', path: /^\/configuration-reminders(?:\/for-me|\/(?:directadmin|thaidata)-credential|\/thaidata-renewal-account)?$/ },
  // "Email for New Employee": the request list, one request, the employee
  // picker and the note that goes back. The token is never in a path.
  { method: 'GET', path: /^\/email-provisioning\/(?:settings|requests|employees\/search)$/ },
  { method: 'GET', path: /^\/email-provisioning\/computers\/(?:availability|requests|updates|completed-handovers)$/ },
  { method: 'GET', path: /^\/email-provisioning\/requests\/\d+(?:\/notification)?$/ },
  { method: 'GET', path: /^\/count-sessions$/ },
  { method: 'GET', path: /^\/count-sessions\/\d+(?:\/(?:lines|variance-report))?$/ },
  { method: 'GET', path: /^\/reports\/(?:stock-card|movement|balance|low-stock|count-accuracy|cross-department)$/ },
  { method: 'GET', path: /^\/requisitions\/\d+$/ },
  { method: 'GET', path: /^\/stock-documents\/\d+$/ },
  { method: 'GET', path: /^\/items\/\d+\/(stock|ledger)$/ },
  { method: 'GET', path: /^\/(departments|warehouses|item-categories|units|items|users)\/\d+$/ },
  { method: 'GET', path: /^\/warehouses\/\d+\/locations$/ },
  { method: 'GET', path: /^\/items\/\d+\/warehouse-settings$/ },
  { method: 'GET', path: /^\/barcodes\/[^/]+$/ },
  { method: 'POST', path: /^\/workspace\/directory\/(?:sync|sync-tcg|cross-company)$/ },
  { method: 'PUT', path: /^\/workspace\/(?:home|directory\/employees\/[^/]+\/(?:assignment|manager))$/ },
  { method: 'DELETE', path: /^\/workspace\/directory\/cross-company\/[^/]+$/ },
  { method: 'POST', path: /^\/mail-jobs$/ },
  { method: 'POST', path: /^\/mail-jobs\/\d+\/(?:start|cancel)$/ },
  { method: 'GET', path: /^\/directory\/unresolved$/ },
  { method: 'POST', path: /^\/(departments|department-aliases|warehouses|item-categories|units|items|role-assignments)$/ },
  { method: 'POST', path: /^\/warehouses\/\d+\/locations$/ },
  { method: 'POST', path: /^\/items\/\d+\/barcodes$/ },
  { method: 'POST', path: /^\/directory\/refresh$/ },
  { method: 'POST', path: /^\/stock-documents$/ },
  { method: 'POST', path: /^\/stock-documents\/\d+\/(submit|approve|reject|cancel|post|confirm-receipt|reverse)$/ },
  { method: 'POST', path: /^\/requisitions$/ },
  { method: 'POST', path: /^\/chat\/with\/[^/]+$/ },
  { method: 'POST', path: /^\/chat\/with\/[^/]+\/read$/ },
  { method: 'POST', path: /^\/announcements$/ },
  { method: 'POST', path: /^\/configuration-reminders$/ },
  { method: 'POST', path: /^\/configuration-reminders\/(?:directadmin|thaidata)-credential\/test$/ },
  { method: 'POST', path: /^\/configuration-reminders\/thaidata-credential\/renew(?:\/confirm)?$/ },
  { method: 'PUT', path: /^\/configuration-reminders\/(?:\d+|(?:directadmin|thaidata)-credential|thaidata-renewal-account)$/ },
  { method: 'POST', path: /^\/email-provisioning\/requests$/ },
  { method: 'POST', path: /^\/email-password-reset\/(?:check|reset)$/ },
  { method: 'POST', path: /^\/email-provisioning\/services\/[^/]+\/(?:connection|mailboxes)$/ },
  { method: 'POST', path: /^\/email-provisioning\/requests\/\d+\/(?:preview|submit|cancel|reject|provision)$/ },
  { method: 'POST', path: /^\/email-provisioning\/computers\/requests\/\d+\/(?:pick|ready|fulfill|unable)$/ },
  { method: 'POST', path: /^\/requisitions\/\d+\/(submit|approve|reject|cancel|issue|close-short|confirm-receipt)$/ },
  { method: 'POST', path: /^\/count-sessions$/ },
  { method: 'POST', path: /^\/count-sessions\/\d+\/(start|submit|recount|approve|close|cancel)$/ },
  { method: 'POST', path: /^\/reports\/(?:stock-card|movement|balance|low-stock|count-accuracy|cross-department)\/export$/ },
  { method: 'PATCH', path: /^\/email-provisioning\/requests\/\d+$/ },
  { method: 'PATCH', path: /^\/email-provisioning\/requests\/\d+\/items\/\d+\/details$/ },
  { method: 'PATCH', path: /^\/configuration-reminders\/\d+$/ },
  { method: 'PATCH', path: /^\/requisitions\/\d+$/ },
  { method: 'PATCH', path: /^\/stock-documents\/\d+$/ },
  { method: 'PATCH', path: /^\/(departments|warehouses|locations|item-categories|units|items|users)\/\d+$/ },
  { method: 'PATCH', path: /^\/settings$/ },
  { method: 'PUT', path: /^\/items\/\d+\/(units|warehouse-settings\/\d+)$/ },
  { method: 'PUT', path: /^\/chat\/presence$/ },
  { method: 'PUT', path: /^\/email-provisioning\/computers\/stock$/ },
  { method: 'PUT', path: /^\/count-sessions\/\d+\/lines$/ },
  { method: 'DELETE', path: /^\/(department-aliases|item-categories|units|role-assignments)\/\d+$/ },
  { method: 'DELETE', path: /^\/items\/\d+\/barcodes\/[^/]+$/ }
]

/** One call the renderer asked for, checked against the list above. */
export async function requestFromRenderer<T>(request: AssetRequest, fetcher: typeof fetch = fetch, officeMode?: 'dev-office' | 'dev-remote'): Promise<T> {
  const method = request.method ?? 'GET'
  const path = request.path.trim()
  const productionData = usesProductionData()
  if (productionData && /^\/(?:scanner-attendance|workforce)(?:\/|$)/.test(path) &&
      (method !== 'GET' || request.body !== undefined || request.idempotencyKey !== undefined || officeMode)) {
    throw new AssetApiError({ code: 'FORBIDDEN', message: 'Office attendance is read-only on this computer.' })
  }
  if (!path.startsWith('/') || path.includes('..') || path.includes('//')) {
    throw new AssetApiError({ code: 'NOT_FOUND', message: 'That is not something the stores can be asked for.' })
  }
  if (!ALLOWED.some((allowed) => allowed.method === method && allowed.path.test(path))) {
    throw new AssetApiError({
      code: 'FORBIDDEN',
      message: 'That is not something the stores can be asked for.',
      details: [{ message: `${method} ${path} is not in the client's list of allowed calls` }]
    })
  }
  if (path === '/network-monitor' || path.startsWith('/network-monitor/')) {
    const source = networkDataSource(assetApiUrl())
    if (source.readOnly) {
      const readPath = productionNetworkPath(request)
      const owner = requireSignedIn()
      const result = await call<T>(`${readPath}${queryString(request.query)}`, { request: fetcher, baseUrl: source.apiUrl, storedNetwork: true })
      const current = networkDataSource(assetApiUrl())
      if (current.revision !== source.revision || current.source !== source.source || requireSignedIn().signedInAt !== owner.signedInAt || requireSignedIn().user.id !== owner.user.id) {
        throw new Error('The account or Network Monitor data source changed. Refresh the readings.')
      }
      return result
    }
  }
  const query = productionData && path === '/workforce/presence'
    ? { summary: request.query?.summary }
    : request.query
  return call<T>(`${path}${queryString(query)}`, {
    method,
    body: request.body,
    idempotencyKey: request.idempotencyKey,
    request: fetcher, officeMode
  })
}

/** Uploads one already-verified PDF to a draft central mail job. */
export async function uploadMailAttachment(
  jobId: number,
  itemId: number,
  path: string,
  fetcher: typeof fetch = fetch
): Promise<unknown> {
  await requireOfficeFile(path)
  await requireOfficeHost(new URL(assetApiUrl()).hostname)
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    readFile(path, (error, data) => error ? reject(error) : resolve(data))
  })
  const form = new FormData()
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), basename(path))
  let response: Response
  try {
    response = await fetcher(`${assetApiUrl()}/mail-jobs/${jobId}/items/${itemId}/attachment`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${requireAccessToken()}`,
        'X-Client-Version': app.getVersion()
      },
      body: form,
      signal: AbortSignal.timeout(120_000)
    })
  } catch (error) {
    throw new AssetApiError({
      code: 'UNREACHABLE', message: 'The PDF could not be uploaded to the central mail queue.',
      details: [{ message: error instanceof Error ? error.message : String(error) }]
    })
  }
  const payload = await response.json().catch(() => null) as {
    success?: boolean; data?: unknown; error?: { code?: string; message?: string; traceId?: string }
  } | null
  if (response.ok && payload?.success === true) return payload.data
  throw new AssetApiError({
    code: payload?.error?.code && (ASSET_ERROR_CODES as readonly string[]).includes(payload.error.code)
      ? payload.error.code as AssetFailure['code'] : 'INTERNAL_ERROR',
    message: payload?.error?.message ?? `The central server refused the PDF (HTTP ${response.status}).`,
    traceId: payload?.error?.traceId
  })
}

export async function exportFromRenderer(request: AssetExportRequest, fetcher: typeof fetch = fetch): Promise<{ bytes: Uint8Array; filename: string }> {
  if (request.format === 'pdf') throw new AssetApiError({ code: 'VALIDATION_ERROR', message: 'PDF is prepared by TCF Connect.' })
  const path = request.path.trim()
  if (!path.startsWith('/') || path.includes('..') || path.includes('//') ||
      !ALLOWED.some((allowed) => allowed.method === 'GET' && allowed.path.test(path))) {
    throw new AssetApiError({ code: 'FORBIDDEN', message: 'That report is not in the client’s list of allowed exports.' })
  }
  const query = { ...request.query, format: request.format }
  await requireOfficeHost(new URL(assetApiUrl()).hostname)
  let response: Response
  try {
    response = await fetcher(`${assetApiUrl()}${path}${queryString(query)}`, {
      redirect: 'error',
      headers: {
        Accept: request.format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv',
        Authorization: `Bearer ${requireAccessToken()}`,
        'X-Client-Version': app.getVersion()
      },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (error) {
    throw new AssetApiError({ code: 'UNREACHABLE', message: 'The stores server did not answer the export request.', details: [{ message: String(error) }] })
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { code?: string; message?: string; traceId?: string } } | null
    throw new AssetApiError({
      code: payload?.error?.code && (ASSET_ERROR_CODES as readonly string[]).includes(payload.error.code)
        ? payload.error.code as AssetFailure['code'] : 'INTERNAL_ERROR',
      message: payload?.error?.message ?? `The export failed (HTTP ${response.status}).`, traceId: payload?.error?.traceId
    })
  }
  const disposition = response.headers.get('content-disposition') ?? ''
  const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? `${request.suggestedName}.${request.format}`
  return { bytes: new Uint8Array(await response.arrayBuffer()), filename }
}

const PDF_COLUMNS: Record<string, { title: string; columns: { label: string; key: string }[] }> = {
  'stock-card': { title: 'Stock card', columns: [
    { label: 'Posting date', key: 'postingDate' }, { label: 'Document', key: 'document.docNo' }, { label: 'Movement', key: 'movementType' },
    { label: 'Location', key: 'location.code' }, { label: 'Change', key: 'qtyChange' }, { label: 'Balance', key: 'balanceAfter' }, { label: 'Recorded by', key: 'createdBy.displayName' }
  ] },
  movement: { title: 'Stock movements', columns: [
    { label: 'Posting date', key: 'postingDate' }, { label: 'Item code', key: 'item.code' }, { label: 'Item', key: 'item.nameEn' }, { label: 'Thai name', key: 'item.nameTh' },
    { label: 'Document', key: 'document.docNo' }, { label: 'Movement', key: 'movementType' }, { label: 'Location', key: 'location.code' }, { label: 'Change', key: 'qtyChange' }
  ] },
  balance: { title: 'Balance as of a date', columns: [
    { label: 'Item code', key: 'item.code' }, { label: 'Item', key: 'item.nameEn' }, { label: 'Thai name', key: 'item.nameTh' }, { label: 'Category', key: 'category.name' },
    { label: 'Location', key: 'location.code' }, { label: 'Balance', key: 'qty' }, { label: 'Unit', key: 'item.baseUnit.code' }, { label: 'Reorder point', key: 'reorderPoint' }
  ] },
  'low-stock': { title: 'Low stock', columns: [
    { label: 'Store', key: 'warehouse.code' }, { label: 'Item code', key: 'item.code' }, { label: 'Item', key: 'item.nameEn' }, { label: 'Thai name', key: 'item.nameTh' },
    { label: 'On hand', key: 'qty' }, { label: 'Unit', key: 'item.baseUnit.code' }, { label: 'Reorder point', key: 'reorderPoint' }
  ] },
  'count-accuracy': { title: 'Count accuracy', columns: [
    { label: 'Count', key: 'session.docNo' }, { label: 'Store', key: 'warehouse.code' }, { label: 'Period', key: 'period' }, { label: 'Lines', key: 'linesTotal' },
    { label: 'Matched', key: 'linesMatched' }, { label: 'Accuracy %', key: 'accuracyRate' }, { label: 'Closed at', key: 'closedAt' }
  ] },
  'cross-department': { title: 'Cross-department requisitions', columns: [
    { label: 'Requisition', key: 'requisition.docNo' }, { label: 'Status', key: 'status' }, { label: 'Requester', key: 'requesterDepartment.code' },
    { label: 'Owner', key: 'ownerDepartment.code' }, { label: 'Item code', key: 'item.code' }, { label: 'Item', key: 'item.nameEn' }, { label: 'Thai name', key: 'item.nameTh' },
    { label: 'Requested', key: 'qtyRequested' }, { label: 'Approved', key: 'qtyApproved' }, { label: 'Issued', key: 'qtyIssued' }, { label: 'Approved by', key: 'approvedBy.displayName' }
  ] }
}

function cell(row: unknown, key: string): string {
  let value = row
  for (const part of key.split('.')) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined
  return value === null || value === undefined ? '' : String(value)
}

async function reportEnvelope(path: string, query: AssetRequest['query'], fetcher: typeof fetch): Promise<{ data: unknown; meta?: { page: number; pageSize: number; total: number } }> {
  await requireOfficeHost(new URL(assetApiUrl()).hostname)
  const response = await fetcher(`${assetApiUrl()}${path}${queryString(query)}`, {
    redirect: 'error',
    headers: { Accept: 'application/json', Authorization: `Bearer ${requireAccessToken()}`, 'X-Client-Version': app.getVersion() },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const payload = await response.json().catch(() => null) as { success?: boolean; data?: unknown; meta?: { page: number; pageSize: number; total: number }; error?: { code?: string; message?: string } } | null
  if (!response.ok || payload?.success !== true) throw new AssetApiError({ code: 'INTERNAL_ERROR', message: payload?.error?.message ?? 'The report could not be read for PDF.' })
  return { data: payload.data, meta: payload.meta }
}

export async function reportForPdf(request: AssetExportRequest, fetcher: typeof fetch = fetch): Promise<AssetPdfTable> {
  const name = request.path.split('/').at(-1) ?? ''
  const definition = PDF_COLUMNS[name]
  if (!definition || !ALLOWED.some((allowed) => allowed.method === 'GET' && allowed.path.test(request.path))) {
    throw new AssetApiError({ code: 'FORBIDDEN', message: 'That report cannot be made into a PDF.' })
  }
  const paged = new Set(['movement', 'balance', 'cross-department']).has(name)
  const first = await reportEnvelope(request.path, { ...request.query, format: 'json', ...(paged ? { page: 1, pageSize: 200 } : {}) }, fetcher)
  const rows = name === 'stock-card' ? ((first.data as { entries?: unknown[] })?.entries ?? []) : (first.data as unknown[])
  if (paged && first.meta) {
    const pages = Math.ceil(first.meta.total / first.meta.pageSize)
    for (let page = 2; page <= pages; page += 1) {
      const next = await reportEnvelope(request.path, { ...request.query, format: 'json', page, pageSize: 200 }, fetcher)
      rows.push(...(next.data as unknown[]))
    }
  }
  return { title: definition.title, headers: definition.columns.map((column) => column.label), rows: rows.map((row) => definition.columns.map((column) => cell(row, column.key))) }
}

export async function recordPdfExport(request: AssetExportRequest, rows: number, fetcher: typeof fetch = fetch): Promise<void> {
  await call(`${request.path}/export`, { method: 'POST', body: { format: 'pdf', rows }, request: fetcher })
}

function queryString(query: AssetRequest['query']): string {
  if (!query) return ''
  const parameters = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') parameters.set(key, String(value))
  }
  const text = parameters.toString()
  return text ? `?${text}` : ''
}

interface CallOptions {
  storedNetwork?: boolean
  baseUrl?: string
  officeMode?: 'dev-office' | 'dev-remote'
  authenticated?: boolean
  method?: string
  body?: unknown
  idempotencyKey?: string
  request?: typeof fetch
}

export function supportApiUrl(): string {
  const baseUrl = assetApiUrl()
  if (baseUrl === CENTRAL_API_URL) return baseUrl
  const pilot = process.env['TCF_CONNECT_LOCAL_PROFILE'] === '1' && process.env['TCF_SUPPORT_DEV_API_URL']?.trim()
  if (!pilot) return baseUrl
  const url = new URL(pilot)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.hostname === new URL(CENTRAL_API_URL).hostname) {
    throw new Error('Use an independent HTTPS development API for the remote support pilot.')
  }
  return safeCentralUrl(pilot)
}

export function startRemoteSupport(baseUrl: string, code?: string): Promise<{ token: string; code?: string; name?: string }> {
  return call('/remote-support/' + (code === undefined ? 'create' : 'join'), { method: 'POST', body: code === undefined ? {} : { code }, baseUrl })
}

export function renewRemoteSupport(baseUrl: string, token: string): Promise<void> {
  return call('/remote-support/renew', { method: 'POST', body: { token }, baseUrl })
}

/** Dedicated native transport. Paths are deliberately absent from the renderer allowlist. */
export function requestDataServiceControl<T>(
  baseUrl: string, path: '' | '/restart' | '/credentials' | `/commands/${string}`, body?: unknown
): Promise<T> {
  return call<T>(`/network-monitor-control${path}`, { baseUrl, method: path === '/restart' || path === '/credentials' ? 'POST' : 'GET', body })
}

/** Main-process-only route, deliberately excluded from the renderer request allowlist. */
export function pcComputerRequest<T>(path:'inspect'|'save'|`records/${number}/status`,body:unknown):Promise<T> {
  return call<T>(`/pc-setup/computer/${path}`,{method:'POST',body})
}
export function preparePcSetup(department: string, workstation: string, employee: string): Promise<{
  wifi: string; serverPassword: string; nasPassword: string; nasUser: string
}> {
  return call('/pc-setup/prepare', { method: 'POST', body: { department, workstation, employee } })
}
export interface OfficeVpnProvisioning { credential: string; psk: string }
export async function readOfficeVpnProvisioning(): Promise<OfficeVpnProvisioning> {
  const data = await call<OfficeVpnProvisioning>('/profile-vpn/provisioning', { method: 'POST' })
  if (![data?.credential, data?.psk].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\r\n\0]/.test(value)))
    throw new Error('VPN setup requires the password and IPsec key from IT. Check the server configuration.')
  return { credential: data.credential, psk: data.psk }
}

async function call<T>(path: string, options: CallOptions = {}): Promise<T> {
  const { authenticated = true, method = 'GET', body, idempotencyKey, request = fetch } = options
  // A sequential batch can outlive the usual 20 seconds. Aborting its only
  // response would lose the one-time handover while the server kept creating.
  const provisioningRun = method === 'POST' && /^\/email-provisioning\/requests\/\d+\/provision$/.test(path)
  // A connection check may sign in, renew, validate and persist a provider
  // token before answering; allow the same time as password-reset preparation.
  const providerPreparation = method === 'POST' && /^\/email-provisioning\/services\/[^/]+\/connection$/.test(path)
  const readsScanner = /^\/(?:workforce\/(?:presence|member-status|attendance)|scanner-attendance\/terminals\/[^/]+\/sync)(?:[?]|$)/.test(path)
  const timeout = method === 'GET' && (path === '/network-monitor' || path === '/network-monitor/live' || path === '/network-monitor/connection') ? 45_000 : readsScanner ? 120_000 : provisioningRun ? 65 * 60_000 : providerPreparation || path.startsWith('/email-password-reset/') ? 120_000 : path === '/workspace/directory/sync-tcg' || /^\/network-monitor\/devices\/\d+\/check$/.test(path) ? 60_000 : TIMEOUT_MS
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Client-Version': app.getVersion()
  }
  if (authenticated) headers['Authorization'] = `Bearer ${requireAccessToken()}`
  if (options.officeMode) headers['X-TCF-Office-Route'] = options.officeMode
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey

  const baseUrl = options.baseUrl ?? assetApiUrl()
  let response: Response
  try {
    response = await request(`${baseUrl}${path}`, {
      ...(options.baseUrl || baseUrl === CENTRAL_API_URL ? { redirect: 'error' as const } : {}),
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    })
  } catch (error) {
    throw new AssetApiError({
      code: 'UNREACHABLE',
      message:
        'The stores server did not answer. It may not be running on this computer yet, or the address may have changed.',
      details: [{ message: `${baseUrl}${path}: ${error instanceof Error ? error.message : String(error)}` }]
    })
  }

  if (options.storedNetwork && response.headers.get('X-TCF-Network-Viewer') !== 'stored-v1') {
    throw new AssetApiError({ code: 'UNREACHABLE', message: 'Production stored readings are not available in this viewer yet. Contact IT.' })
  }
  // 204 No Content: a delete that worked has nothing to parse.
  if (response.status === 204) return undefined as T

  const payload = (await response.json().catch(() => null)) as
    | { success?: boolean; data?: unknown; error?: { code?: unknown; message?: unknown; traceId?: unknown; details?: unknown } }
    | null

  if (!payload || typeof payload !== 'object') {
    throw new AssetApiError({
      code: 'UNREACHABLE',
      message: 'Something answered at the stores address, but it was not the stores server.',
      details: [{ message: `${baseUrl}${path} returned HTTP ${response.status} with no JSON body` }]
    })
  }

  if (payload.success === true) return payload.data as T

  const error = payload.error ?? {}
  const code = typeof error.code === 'string' && (ASSET_ERROR_CODES as readonly string[]).includes(error.code)
    ? (error.code as AssetFailure['code'])
    : 'INTERNAL_ERROR'
  throw new AssetApiError({
    code,
    message:
      typeof error.message === 'string' && error.message.trim()
        ? error.message
        : `The stores server refused that (HTTP ${response.status}).`,
    traceId: typeof error.traceId === 'string' ? error.traceId : undefined,
    details: Array.isArray(error.details) ? (error.details as AssetFailure['details']) : undefined
  })
}

import { requireProgram } from '../app-control/program-access.ts'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import type { Router } from 'express'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'

const REQUEST_LIMIT = 2 * 1024 * 1024
const RESPONSE_LIMIT = 8 * 1024 * 1024
const methods = ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'] as const
const inputSchema = z.object({
  method: z.enum(methods),
  path: z.string().min(1).max(4096).refine(value => value.startsWith('/') && !value.startsWith('//') && !/[\\\x00-\x20\x7f#]/.test(value), 'Use a device-relative path.'),
  headers: z.record(z.string(), z.string()).refine(value => Object.keys(value).length <= 64 && Object.entries(value).every(([key,val]) => /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) && !/[\x00-\x1f\x7f]/.test(val)) && JSON.stringify(value).length <= 16384, 'Device headers are not valid.'),
  bodyBase64: z.string().max(Math.ceil(REQUEST_LIMIT / 3) * 4).optional(),
  expectedIp: z.string().max(15), rowVersion: z.number().int().positive()
}).strict()

export type ManagementProxyInput = z.infer<typeof inputSchema>
export interface ManagementProxyResult { status: number; headers: Record<string,string|string[]>; bodyBase64: string }
export interface ManagementDevice { id: number; kind: string; ip: string; method: string; port: number | null; rowVersion: number }
export interface ManagementUpstreamRequest { url: URL; method: string; headers: Record<string,string>; body: Buffer;localAddress?:string }
export interface ManagementUpstreamResponse { status: number; headers: Record<string,string|string[]|undefined>; body: Buffer }
export type ManagementTransport = (request: ManagementUpstreamRequest) => Promise<ManagementUpstreamResponse>

/** Numeric, registered office devices only. The probe port is not a web management port. */
export function managementDeviceOrigin(device: ManagementDevice): string {
  if (!['PRINTER','ROUTER','SWITCH','ACCESS_POINT'].includes(device.kind) || isIP(device.ip) !== 4 || !/^192\.168\.1\.(?:[1-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-4])$/.test(device.ip))
    throw ApiError.forbidden('Web management is available only for registered office printers and Internet devices.')
  return `${device.method === 'TCP' && device.port === 443 ? 'https' : 'http'}://${device.ip}`
}

function bodyOf(value: string | undefined): Buffer {
  if (value === undefined) return Buffer.alloc(0)
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw ApiError.validation('The device request body is not valid base64.')
  const body = Buffer.from(value,'base64')
  if (body.length > REQUEST_LIMIT) throw ApiError.validation('The device request exceeds 2 MB.')
  return body
}

function deviceHeaders(input: ManagementProxyInput, origin: string, outerAuthorization: string | undefined): Record<string,string> {
  const headers: Record<string,string> = { 'accept-encoding':'identity' }
  const tcfToken = /^Bearer\s+(.+)$/i.exec(outerAuthorization?.trim() ?? '')?.[1]
  for (const [key,value] of Object.entries(input.headers)) {
    const name = key.toLowerCase()
    if ((outerAuthorization && value.trim() === outerAuthorization.trim()) || (tcfToken && value.includes(tcfToken))) throw ApiError.forbidden('TCF credentials cannot be sent to a device.')
    // This is a separate device credential channel. Never copy the API request's headers.
    if (['accept','accept-language','content-type','authorization','cookie','user-agent','if-match','if-none-match','if-modified-since','if-unmodified-since','range'].includes(name) ||
      (/^x-[a-z0-9-]+$/.test(name) && !/^x-(?:forwarded|tcf|client|real-ip|api-key)/.test(name))) {
      headers[name] = value
    }
    if (name === 'origin') headers.origin = origin
    if (name === 'referer') {
      let referer: URL
      try { referer = new URL(value) } catch { throw ApiError.validation('The device referrer is not valid.') }
      if (referer.origin !== origin || referer.username || referer.password) throw ApiError.validation('The device referrer must use the registered address.')
      headers.referer = referer.href
    }
  }
  return headers
}

/** No redirects or DNS resolution: the only socket destination is this numeric URL. */
export const boundedManagementRequest: ManagementTransport = async ({ url,method,headers,body,localAddress }) => new Promise((resolve,reject) => {
  const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
    method, headers: { ...headers, host:url.host, 'content-length':String(body.length) },
    agent:false,...(localAddress?{localAddress}:{})
  }, response => {
    const chunks: Buffer[] = []
    let size = 0
    response.on('data',(chunk:Buffer) => {
      size += chunk.length
      if (size > RESPONSE_LIMIT) { const error = new Error('Device response too large'); reject(error); response.destroy(); request.destroy(error); return }
      chunks.push(chunk)
    })
    response.once('error',reject)
    response.once('aborted',() => reject(new Error('Device response was interrupted')))
    response.once('end',() => resolve({ status:response.statusCode ?? 502, headers:response.headers, body:Buffer.concat(chunks) }))
  })
  const timer = setTimeout(() => request.destroy(new Error('Device request timed out')),15000)
  timer.unref()
  request.once('close',() => clearTimeout(timer))
  request.once('upgrade',(_response,socket) => { socket.destroy(); reject(new Error('Device protocol upgrades are not supported')) })
  request.once('error',reject)
  request.end(body)
})

export async function executeNetworkManagementProxy(device: ManagementDevice, rawInput: unknown, outerAuthorization?: string, transport: ManagementTransport = boundedManagementRequest): Promise<ManagementProxyResult> {
  const input = parse(inputSchema,rawInput)
  const origin = managementDeviceOrigin(device)
  // Prevent an already-open browser's credentials following an edited inventory IP.
  if (input.expectedIp !== device.ip || input.rowVersion !== device.rowVersion) throw ApiError.conflict('The device changed. Close this management tab and open it again.')
  const body = bodyOf(input.bodyBase64)
  const tcfToken = /^Bearer\s+(.+)$/i.exec(outerAuthorization?.trim() ?? '')?.[1]
  if (tcfToken && (input.path.includes(tcfToken) || body.includes(Buffer.from(tcfToken)))) throw ApiError.forbidden('TCF credentials cannot be sent to a device.')
  if (['GET','HEAD'].includes(input.method) && body.length) throw ApiError.validation('This device request cannot contain a body.')
  const url = new URL(input.path,origin)
  if (url.origin !== origin || url.username || url.password) throw ApiError.validation('Use a device-relative path.')
  const headers = deviceHeaders(input,origin,outerAuthorization)
  let upstream: ManagementUpstreamResponse
  try { upstream = await transport({ url,method:input.method,headers,body }) }
  catch { throw new ApiError('DIRECTORY_UNAVAILABLE','The device management page could not be reached through the office connection.') }
  if (upstream.body.length > RESPONSE_LIMIT || upstream.status < 100 || upstream.status > 599) throw new ApiError('DIRECTORY_UNAVAILABLE','The device returned an unsupported response.')
  let decoded = upstream.body
  try {
    const encoding = upstream.headers['content-encoding']
    if (encoding === 'gzip') decoded = gunzipSync(decoded,{maxOutputLength:RESPONSE_LIMIT})
    else if (encoding === 'deflate') decoded = inflateSync(decoded,{maxOutputLength:RESPONSE_LIMIT})
    else if (encoding === 'br') decoded = brotliDecompressSync(decoded,{maxOutputLength:RESPONSE_LIMIT})
    else if (encoding && encoding !== 'identity') throw new Error('Unsupported encoding')
  } catch { throw new ApiError('DIRECTORY_UNAVAILABLE','The device returned an unsupported or oversized response.') }
  const resultHeaders: Record<string,string|string[]> = {}
  for (const [name,value] of Object.entries(upstream.headers)) {
    if (value === undefined) continue
    if (['content-type','cache-control','expires','pragma','last-modified','etag','content-disposition','www-authenticate','set-cookie'].includes(name)) resultHeaders[name] = value
    if (name === 'location') {
      const location = Array.isArray(value) ? value[0] : value
      let redirect: URL
      try { redirect = new URL(location ?? '',url) } catch { throw ApiError.forbidden('The device redirected outside its management address.') }
      if (redirect.origin !== origin || redirect.username || redirect.password) throw ApiError.forbidden('The device redirected outside its management address.')
      resultHeaders.location = redirect.href
    }
  }
  // Only JSON envelopes leave this route. Vendor HTML must never run at the API origin.
  return { status:upstream.status, headers:resultHeaders, bodyBase64:decoded.toString('base64') }
}

/** Mount immediately after the existing Network Monitor IT/App-control guard. */
export function registerNetworkManagementProxy(routes: Router, db: Database, transport?: ManagementTransport): void {
  const pending = new Map<number,number>()
  let total = 0
  routes.post('/network-monitor/devices/:id/proxy',async (request,response) => {
    const caller = callerOf(request)
    if (caller.programAccess) requireProgram(caller,'network-monitor',true)
    else if (caller.department?.portalDepartment !== 'it') throw ApiError.forbidden('Only IT can access device management.')
    const id = parse(z.coerce.number().int().positive().max(2147483647),request.params.id,'path')
    const active = pending.get(caller.user.id) ?? 0
    if (active >= 12 || total >= 32) throw new ApiError('RATE_LIMITED','Too many device management requests. Try again shortly.')
    pending.set(caller.user.id,active + 1); total++
    try {
      const device = await db.one<ManagementDevice>(`SELECT id::int AS id,kind,host(ip) AS ip,method,port,row_version AS "rowVersion" FROM network_devices WHERE id=$1`,[id])
      if (!device) throw ApiError.notFound('The device is no longer registered.')
      sendData(response,await executeNetworkManagementProxy(device,request.body,request.headers.authorization,transport))
    } finally {
      const remaining = (pending.get(caller.user.id) ?? 1) - 1
      if (remaining) pending.set(caller.user.id,remaining); else pending.delete(caller.user.id)
      total--
    }
  })
}

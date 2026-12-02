import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isIP, type Socket } from 'node:net'
import type { NetworkDevice } from '../../shared/networkMonitor'

const REQUEST_LIMIT = 2 * 1024 * 1024
const RESPONSE_LIMIT = 8 * 1024 * 1024
const COOKIE_PREFIX = '__tcf_proxy_'
const BOOTSTRAP = '/__tcf_management_bootstrap'
const METHODS = new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'])

export interface NetworkManagementRequest {
  method: string; path: string; headers: Record<string,string>; bodyBase64?: string
  expectedIp: string; rowVersion: number
}
export interface NetworkManagementResponse { status: number; headers: Record<string,string|string[]>; bodyBase64: string }
export interface NetworkManagementProxyDependencies {
  currentOwner(): string | null | undefined
  request(id: number, body: NetworkManagementRequest, route?: 'dev-office'|'dev-remote'): Promise<NetworkManagementResponse>
  openExternal(url: string): Promise<unknown>
  /** Clock injection keeps expiration tests independent of wall time. */
  now?: () => number
}
interface ManagementSession {
  route?: 'dev-office'|'dev-remote'
  server: Server; sockets: Set<Socket>; owner: string; device: NetworkDevice
  localOrigin: string; targetOrigin: string; cookieName: string; cookieValue: string
  bootstrapToken: string | null; createdAt: number; lastUsedAt: number; closed: boolean
}

function managementOrigin(device: NetworkDevice): string {
  if (!Number.isSafeInteger(device.id) || device.id < 1 || !Number.isSafeInteger(device.rowVersion) || device.rowVersion < 1 ||
      !['PRINTER','ROUTER','SWITCH','ACCESS_POINT'].includes(device.kind) || isIP(device.ip) !== 4 ||
      !/^192\.168\.1\.(?:[1-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-4])$/.test(device.ip))
    throw new Error('Only registered office printers and Internet devices support web management.')
  return `${device.method === 'TCP' && device.port === 443 ? 'https' : 'http'}://${device.ip}`
}
function equalSecret(actual: string, expected: string): boolean {
  const left = Buffer.from(actual), right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left,right)
}
function cookiesOf(value: string | undefined): Array<[string,string]> {
  return (value ?? '').split(';').flatMap(part => {
    const equal = part.indexOf('=')
    return equal < 1 ? [] : [[part.slice(0,equal).trim(),part.slice(equal + 1).trim()] as [string,string]]
  })
}
function fail(response: ServerResponse, status: number, message: string): void {
  if (response.headersSent) { response.destroy(); return }
  response.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'})
  response.end(message)
}
function sameBrowserOrigin(value: string | undefined, origin: string): boolean {
  if (value === undefined) return true
  try { return new URL(value).origin === origin } catch { return false }
}
function requestBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve,reject) => {
    const chunks: Buffer[] = []; let size = 0
    request.on('data',(chunk:Buffer) => {
      size += chunk.length
      if (size > REQUEST_LIMIT) { reject(new Error('Device requests are limited to 2 MB.')); request.resume(); return }
      chunks.push(chunk)
    })
    request.once('end',() => resolve(Buffer.concat(chunks)))
    request.once('error',reject)
    request.once('aborted',() => reject(new Error('The browser request was interrupted.')))
  })
}
function forwardedHeaders(request: IncomingMessage, session: ManagementSession): Record<string,string> {
  const headers: Record<string,string> = {}
  for (const [name,value] of Object.entries(request.headers)) {
    if (typeof value !== 'string') continue
    if (['accept','accept-language','content-type','authorization','user-agent','if-match','if-none-match','if-modified-since','if-unmodified-since','range'].includes(name) ||
        (/^x-[a-z0-9-]+$/.test(name) && !/^x-(?:forwarded|tcf|client|real-ip|api-key)/.test(name))) headers[name] = value
  }
  const cookies = cookiesOf(request.headers.cookie).filter(([name]) => !name.startsWith(COOKIE_PREFIX))
  if (cookies.length) headers.cookie = cookies.map(([name,value]) => `${name}=${value}`).join('; ')
  if (request.headers.origin) headers.origin = session.targetOrigin
  if (request.headers.referer) {
    const referrer = new URL(request.headers.referer)
    headers.referer = `${session.targetOrigin}${referrer.pathname}${referrer.search}`
  }
  return headers
}
function rewriteCookie(value: string, remainingSeconds: number): string | null {
  const parts = value.split(';').map(part => part.trim())
  const first = parts.shift() ?? ''
  const equal = first.indexOf('=')
  const name = first.slice(0,equal)
  // __Secure-/__Host- cookies cannot satisfy their contract on this HTTP origin.
  if (equal < 1 || name.startsWith(COOKIE_PREFIX) || /^__(?:Secure|Host)-/.test(name) || /[\r\n]/.test(value)) return null
  const attributes = parts.filter(part => !/^(?:domain|secure|samesite|max-age)\b/i.test(part))
  const maxAge = parts.find(part => /^max-age=/i.test(part))?.slice(8)
  const expires = parts.find(part => /^expires=/i.test(part))?.slice(8)
  const expiresAt = expires ? Date.parse(expires) : Number.NaN
  const requestedAge = maxAge !== undefined && Number.isFinite(Number(maxAge)) ? Number(maxAge) : Number.isFinite(expiresAt) ? (expiresAt - Date.now())/1000 : remainingSeconds
  const boundedAge = Math.min(requestedAge,remainingSeconds)
  return [first,...attributes,`Max-Age=${Math.max(-1,Math.floor(boundedAge))}`,'SameSite=Strict'].join('; ')
}
function rewriteBody(body: Buffer, contentType: string, session: ManagementSession): { body: Buffer; contentType: string } {
  if (!/(?:text\/|javascript|json|xml|svg\+xml)/i.test(contentType)) return {body,contentType}
  const charset = /charset\s*=\s*["']?([^;\s"']+)/i.exec(contentType)?.[1] ?? 'utf-8'
  let text: string
  try { text = new TextDecoder(charset).decode(body) } catch { throw new Error('The device page uses an unsupported text encoding.') }
  const origins = [session.targetOrigin,`${session.targetOrigin}:${session.targetOrigin.startsWith('https:') ? 443 : 80}`].sort((a,b) => b.length-a.length)
  for (const target of origins) {
    // Exact host boundaries avoid turning a different host (.50.example) into a local URL.
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
    text = text.replace(new RegExp(`${escaped}(?=[/\\s"'<>?#)]|$)`,'g'),session.localOrigin)
    const jsonTarget = target.replace(/\//g,'\\/')
    text = text.replace(new RegExp(`${jsonTarget.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}(?=\\\\/|[/\\s"'<>?#)]|$)`,'g'),session.localOrigin.replace(/\//g,'\\/'))
  }
  const host = new URL(session.targetOrigin).host.replace(/\./g,'\\.')
  text = text.replace(new RegExp(`(?<!:)//${host}(?=[/\\s"'<>?#)]|$)`,'g'),session.localOrigin)
  return { body:Buffer.from(text,'utf8'), contentType:contentType.replace(/;\s*charset\s*=\s*[^;]+/i,'') + '; charset=utf-8' }
}

/** Vendor pages run only on an isolated loopback browser origin, never the TCF web origin. */
export function createNetworkManagementProxy(deps: NetworkManagementProxyDependencies): {
  open(device: NetworkDevice, owner: string, route?: 'dev-office'|'dev-remote'): Promise<void>; closeAll(): Promise<void>
} {
  const sessions = new Set<ManagementSession>()
  const now = deps.now ?? Date.now
  const idleLimit = 20 * 60_000, lifetime = 60 * 60_000
  let opening = 0
  const valid = (session: ManagementSession): boolean => !session.closed && deps.currentOwner() === session.owner &&
    now() - session.createdAt < lifetime && now() - session.lastUsedAt < idleLimit
  const close = async (session: ManagementSession): Promise<void> => {
    if (session.closed) return
    session.closed = true; session.bootstrapToken = null; sessions.delete(session)
    for (const socket of session.sockets) socket.destroy()
    await new Promise<void>(resolve => session.server.close(() => resolve()))
  }
  const timer = setInterval(() => {
    for (const session of sessions) if (!valid(session)) void close(session)
  },1000)
  timer.unref()

  const handle = async (session: ManagementSession, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (!valid(session)) { fail(response,401,'This device management session ended. Open it again from Network Monitor.'); setImmediate(() => void close(session)); return }
    const host = new URL(session.localOrigin).host
    if (request.socket.remoteAddress !== '127.0.0.1' || request.headers.host !== host) { fail(response,403,'This management address is not valid.'); return }
    if (!sameBrowserOrigin(request.headers.origin,session.localOrigin) || !sameBrowserOrigin(request.headers.referer,session.localOrigin) ||
        (request.headers['sec-fetch-site'] !== undefined && !['same-origin','none'].includes(String(request.headers['sec-fetch-site'])))) {
      fail(response,403,'Open this device from Network Monitor.'); return
    }
    if (!request.url?.startsWith('/') || request.url.startsWith('//') || /[\\\x00-\x20\x7f#]/.test(request.url) || !METHODS.has(request.method ?? '')) { fail(response,400,'Unsupported device request.'); return }
    const url = new URL(request.url,session.localOrigin)
    if (url.pathname === BOOTSTRAP) {
      if (request.method !== 'GET' || !session.bootstrapToken || now() - session.createdAt > 30_000 || !equalSecret(url.searchParams.get('token') ?? '',session.bootstrapToken)) { fail(response,401,'This management link expired or was already used. Open it again from Network Monitor.'); return }
      session.bootstrapToken = null
      response.writeHead(303,{'set-cookie':`${session.cookieName}=${session.cookieValue}; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600`,
        location:session.device.kind === 'PRINTER' ? '/home/index.html#hashHome' : '/', 'cache-control':'no-store','referrer-policy':'no-referrer'})
      response.end(); return
    }
    const credential = cookiesOf(request.headers.cookie).find(([name]) => name === session.cookieName)?.[1]
    if (!credential || !equalSecret(credential,session.cookieValue)) { fail(response,401,'Open this device from Network Monitor to start a management session.'); return }
    session.lastUsedAt = now()
    let body: Buffer
    try { body = await requestBody(request) } catch (error) { fail(response,413,error instanceof Error ? error.message : 'The device request is too large.'); return }
    if (!valid(session)) { fail(response,401,'This device management session ended.'); return }
    if (['GET','HEAD'].includes(request.method!) && body.length) { fail(response,400,'This request cannot contain a body.'); return }
    const result = await deps.request(session.device.id,{method:request.method!,path:request.url,headers:forwardedHeaders(request,session),
      ...(body.length ? {bodyBase64:body.toString('base64')} : {}),expectedIp:session.device.ip,rowVersion:session.device.rowVersion},session.route)
    if (!valid(session)) { fail(response,401,'This device management session ended.'); return }
    if (!Number.isInteger(result.status) || result.status < 200 || result.status > 599 || typeof result.bodyBase64 !== 'string' || result.bodyBase64.length > Math.ceil(RESPONSE_LIMIT/3)*4) throw new Error('The device returned an unsupported response.')
    let output: Buffer = Buffer.from(result.bodyBase64,'base64')
    if (output.length > RESPONSE_LIMIT) throw new Error('The device response exceeds 8 MB.')
    const headers: Record<string,string|string[]> = {}
    for (const [key,value] of Object.entries(result.headers)) {
      const name = key.toLowerCase()
      if (['content-type','content-disposition','www-authenticate','last-modified'].includes(name)) headers[name] = value
      if (name === 'location') {
        const location = new URL(Array.isArray(value) ? value[0]! : value,session.targetOrigin)
        if (location.origin !== session.targetOrigin || location.username || location.password) throw new Error('The device redirected outside its management address.')
        headers.location = `${session.localOrigin}${location.pathname}${location.search}${location.hash}`
      }
      if (name === 'set-cookie') {
        const remaining = Math.floor((lifetime - (now()-session.createdAt))/1000)
        const cookies = (Array.isArray(value) ? value : [value]).map(cookie => rewriteCookie(cookie,remaining)).filter((cookie):cookie is string => cookie !== null)
        if (cookies.length) headers['set-cookie'] = cookies
      }
    }
    const contentType = typeof headers['content-type'] === 'string' ? headers['content-type'] : 'application/octet-stream'
    const rewritten = rewriteBody(output,contentType,session); output = rewritten.body
    if (output.length > RESPONSE_LIMIT) throw new Error('The device page exceeds 8 MB after address conversion.')
    Object.assign(headers,{'content-type':rewritten.contentType,'content-length':String(output.length),'cache-control':'no-store',
      'referrer-policy':'same-origin','x-content-type-options':'nosniff','x-frame-options':'SAMEORIGIN',
      'content-security-policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'"})
    response.writeHead(result.status,headers)
    response.end(request.method === 'HEAD' ? undefined : output)
  }
  return {
    async open(device,owner,route) {
      const targetOrigin = managementOrigin(device)
      if (!owner || deps.currentOwner() !== owner) throw new Error('Please sign in again.')
      for (const session of sessions) if (!valid(session) || (session.owner === owner && session.device.id === device.id)) await close(session)
      if (sessions.size + opening >= 4) throw new Error('Close an existing device management session before opening another one.')
      opening++
      let session: ManagementSession | undefined
      try {
        const server = createServer((request,response) => { void handle(session!,request,response).catch(error => fail(response,502,error instanceof Error ? error.message : 'Device management is unavailable.')) })
        server.maxConnections = 12; server.maxRequestsPerSocket = 200
        server.requestTimeout = 20_000; server.headersTimeout = 10_000; server.timeout = 25_000; server.keepAliveTimeout = 5000
        server.on('timeout',socket => socket.destroy())
        const sockets = new Set<Socket>()
        server.on('connection',socket => { sockets.add(socket); socket.once('close',() => sockets.delete(socket)) })
        await new Promise<void>((resolve,reject) => {
          server.once('error',reject)
          server.listen(0,'127.0.0.1',() => { server.off('error',reject); resolve() })
        })
        const address = server.address()
        if (!address || typeof address === 'string') { server.close(); throw new Error('The management listener could not be opened.') }
        const key = randomBytes(16).toString('hex')
        session = {server,sockets,owner,route,device:{...device},localOrigin:`http://tcf-device-${key}.localhost:${address.port}`,targetOrigin,
          cookieName:`${COOKIE_PREFIX}${key}`,cookieValue:randomBytes(32).toString('base64url'),bootstrapToken:randomBytes(32).toString('base64url'),
          createdAt:now(),lastUsedAt:now(),closed:false}
        sessions.add(session)
        if (!valid(session)) throw new Error('Please sign in again.')
        await deps.openExternal(`${session.localOrigin}${BOOTSTRAP}?token=${session.bootstrapToken}`)
      } catch (error) { if (session) await close(session); throw error }
      finally { opening-- }
    },
    async closeAll() { clearInterval(timer); await Promise.all([...sessions].map(close)) }
  }
}

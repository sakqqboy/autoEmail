import { randomBytes, randomInt } from 'node:crypto'
import express, { Router, type Request } from 'express'
import { z } from 'zod'
import { callerOf } from '../../auth/middleware.ts'
import { readTokenClaims } from '../../auth/tcg-directory.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import { silentLogger, type Logger } from '../../common/log.ts'

const point = { x: z.number().int().min(0).max(65535), y: z.number().int().min(0).max(65535) }
const input = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('move'), ...point }).strict(),
  z.object({ kind: z.literal('button'), ...point, button: z.enum(['left','middle','right']), down: z.boolean() }).strict(),
  z.object({ kind: z.literal('wheel'), ...point, delta: z.number().int().min(-1200).max(1200) }).strict(),
  z.object({ kind: z.literal('key'), key: z.number().int().min(8).max(254), down: z.boolean() }).strict(),
  z.object({ kind: z.literal('release') }).strict()
])
type Input = z.infer<typeof input>
type Peer = { user: number; name: string; token: string; seen: number; authorizedUntil: number; burst: number; since: number }
type Session = {
  code: string; host: Peer; viewer?: Peer; approved: boolean
  frame?: Buffer; serial: number; inputs: Input[]; timer?: NodeJS.Timeout
}
const lease = 15_000
const identityLease = 180_000
const maxFrame = 768 * 1024

// The Windows encoder emits baseline JPEG. Check its declared dimensions before the viewer allocates pixels.
function validFrame(frame: Buffer): boolean {
  if (frame.length < 12 || frame.readUInt16BE(0) !== 0xffd8 || frame.readUInt16BE(frame.length - 2) !== 0xffd9) return false
  let offset = 2
  while (offset + 4 <= frame.length && frame[offset] === 0xff) {
    const marker = frame[offset + 1]
    const size = frame.readUInt16BE(offset + 2)
    if (size < 2 || offset + 2 + size > frame.length || marker === 0xda) return false
    if (marker === 0xc0 || marker === 0xc2) {
      if (size < 8) return false
      const height = frame.readUInt16BE(offset + 5), width = frame.readUInt16BE(offset + 7)
      return height > 0 && height <= 900 && width > 0 && width <= 1440
    }
    offset += 2 + size
  }
  return false
}

/** One API process owns both ends. No screenshots, keystrokes, codes or peer secrets go to disk. */
export function createSupportRelay(now = Date.now, production = false, logger: Logger = silentLogger) {
  const codes = new Map<string, Session>()
  const tokens = new Map<string, Session>()
  const recent = new Map<string, number>()
  const attempts = new Map<number, { count: number; until: number }>()
  const control = Router()
  const stream = Router()
  function end(s: Session) {
    if (!tokens.has(s.host.token)) return
    logger.info('remote-support-ended', { host: s.host.user, technician: s.viewer?.user })
    if (s.timer) clearInterval(s.timer)
    if (codes.get(s.code) === s) codes.delete(s.code)
    tokens.delete(s.host.token)
    if (s.viewer) tokens.delete(s.viewer.token)
    s.inputs.length = 0
    s.frame = undefined
  }
  function live(s: Session) {
    const at = now()
    const connected = (p: Peer) => at < p.authorizedUntil && at - p.seen < lease
    if (connected(s.host) && (!s.viewer || connected(s.viewer))) return true
    end(s)
    return false
  }
  function authorizedUntil(req: Request) {
    const exp = readTokenClaims(req.bearerToken ?? '').exp
    return Math.min(now() + identityLease, typeof exp === 'number' ? exp * 1000 : Infinity)
  }
  function peer(req: Request): Peer {
    const user = callerOf(req).user
    return { user: user.id, name: user.displayName, token: randomBytes(32).toString('base64url'), seen: now(), authorizedUntil: authorizedUntil(req), burst: 0, since: now() }
  }
  function checkTransport(req: Request) {
    const ip = req.socket.remoteAddress?.replace(/^::ffff:/, '')
    const loopback = ip === '127.0.0.1' || ip === '::1'
    if (!req.secure && !(loopback && (!production || req.get('X-Forwarded-Proto') === 'https'))) {
      throw ApiError.forbidden('Remote Desktop requires HTTPS.')
    }
  }
  control.use('/remote-support', (req, res, next) => { checkTransport(req); res.set('Cache-Control', 'no-store'); next() })
  control.post('/remote-support/create', (req, res) => {
    const host = peer(req)
    for (const s of new Set(tokens.values())) {
      if (live(s) && (s.host.user === host.user || s.viewer?.user === host.user)) throw ApiError.conflict('End your current remote session first.')
    }
    if (tokens.size >= 128) throw ApiError.conflict('Remote support is busy. Try again later.')
    for (const [old, until] of recent) if (until <= now()) recent.delete(old)
    if (recent.size >= 100_000) throw ApiError.conflict('Remote support is busy.')
    let code: string
    do { code = String(randomInt(1_000_000)).padStart(6, '0') } while (recent.has(code) || codes.has(code))
    recent.set(code, now() + 24 * 3600_000)
    const s: Session = { code, host, approved: false, serial: 0, inputs: [] }
    s.timer = setInterval(() => live(s), 5000).unref()
    codes.set(code, s)
    tokens.set(host.token, s)
    logger.info('remote-support-invited', { host: host.user })
    sendData(res, { token: host.token, code })
  })
  control.post('/remote-support/join', (req, res) => {
    const caller = callerOf(req)
    if (caller.department?.portalDepartment !== 'it' || !caller.department.isActive) throw ApiError.forbidden('Only the IT department can connect to another desktop.')
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }).strict(), req.body)
    for (const [id, window] of attempts) if (window.until <= now()) attempts.delete(id)
    const window = attempts.get(caller.user.id) ?? { count: 0, until: now() + 60_000 }
    attempts.set(caller.user.id, window)
    if (++window.count > 5) throw new ApiError('RATE_LIMITED', 'Wait one minute before entering another support code.')
    const s = codes.get(code)
    if (!s || !live(s) || s.host.user === caller.user.id) throw ApiError.notFound('That support code is unavailable. Ask the user for a new code.')
    for (const other of new Set(tokens.values())) {
      if (live(other) && (other.host.user === caller.user.id || other.viewer?.user === caller.user.id)) throw ApiError.conflict('End your current remote session first.')
    }
    // No await between lookup, consumption and binding. Even simultaneous claims have one winner.
    codes.delete(code)
    const viewer = peer(req)
    s.viewer = viewer
    tokens.set(viewer.token, s)
    logger.info('remote-support-claimed', { host: s.host.user, technician: viewer.user })
    sendData(res, { token: viewer.token, name: s.host.name })
  })
  control.post('/remote-support/renew', (req, res) => {
    const { token } = parse(z.object({ token: z.string().length(43) }).strict(), req.body)
    const s = tokens.get(token)
    if (!s || !live(s)) throw ApiError.notFound('Remote support has ended.')
    const p = s.host.token === token ? s.host : s.viewer!
    const caller = callerOf(req)
    if (p.user !== caller.user.id) throw ApiError.forbidden()
    if (p === s.viewer && (caller.department?.portalDepartment !== 'it' || !caller.department.isActive)) {
      end(s)
      throw ApiError.forbidden('IT access is no longer active.')
    }
    p.authorizedUntil = authorizedUntil(req)
    res.status(204).end()
  })

  // High-frequency frames use narrow session capabilities instead of employee tokens or the API-wide limiter.
  // Authenticate and bound each request before allocating its body.
  stream.use((req, res, next) => {
    checkTransport(req)
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    const token = req.get('X-Support-Token') ?? ''
    const s = tokens.get(token)
    if (!s || !live(s)) { res.sendStatus(410); return }
    if (req.method === 'DELETE') { end(s); res.sendStatus(204); return }
    if (req.method !== 'POST') { res.sendStatus(405); return }
    const p = s.host.token === token ? s.host : s.viewer!
    if (now() - p.since >= 1000) { p.since = now(); p.burst = 0 }
    if (++p.burst > 24) { res.sendStatus(429); return }
    next()
  })
  stream.post('/', express.raw({ type: 'image/jpeg', limit: maxFrame, inflate: false }), express.json({ limit: '16kb', inflate: false }), (req, res) => {
    const token = req.get('X-Support-Token')!
    const s = tokens.get(token)
    if (!s || !live(s)) { res.sendStatus(410); return }
    if (token === s.host.token) {
      s.host.seen = now()
      if (req.get('X-Support-Accept') === 'yes' && s.viewer && !s.approved) {
        s.approved = true
        logger.info('remote-support-approved', { host: s.host.user, technician: s.viewer.user })
      }
      if (Buffer.isBuffer(req.body) && req.body.length) {
        if (!s.approved || !validFrame(req.body)) { end(s); res.sendStatus(400); return }
        s.frame = req.body
        s.serial++
      }
      res.json({ state: s.approved ? 'active' : s.viewer ? 'requested' : 'waiting', name: s.viewer?.name, inputs: s.inputs.splice(0) })
    } else {
      const viewer = s.viewer!
      viewer.seen = now()
      const events = parse(z.array(input).max(96), req.body)
      if (events.length && (!s.approved || s.inputs.length + events.length > 192)) { end(s); res.sendStatus(409); return }
      s.inputs.push(...events)
      res.set('X-Support-State', s.approved ? 'active' : 'requested')
      res.set('X-Support-Frame', String(s.serial))
      if (s.approved && s.frame && req.get('X-Support-Frame') !== String(s.serial)) res.type('image/jpeg').send(s.frame)
      else res.status(204).end()
    }
  })
  return { control, stream }
}


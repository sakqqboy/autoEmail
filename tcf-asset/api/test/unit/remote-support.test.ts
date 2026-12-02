import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSupportRelay } from '../../src/modules/remote-support/relay.ts'
import { authMiddleware } from '../../src/auth/middleware.ts'
import type { Caller } from '../../src/auth/identity.service.ts'
import { ApiError } from '../../src/common/errors.ts'
import { errorMiddleware } from '../../src/common/http.ts'
import { silentLogger } from '../../src/common/log.ts'

let server: Server, base: string, now: number
const people = ['employee', 'tech', 'tech2']
beforeEach(async () => {
  now = Date.now()
  const relay = createSupportRelay(() => now)
  const app = express()
  app.use('/remote-support/stream', relay.stream)
  app.use(authMiddleware({
    async fromToken(name) {
      const index = people.indexOf(name)
      if (index < 0) throw ApiError.unauthorized()
      return { user: { id: index + 1, displayName: name }, department: { portalDepartment: index ? 'it' : 'hr', isActive: true } } as Caller
    },
    refresh() { throw Error('unused') }
  }))
  app.use(express.json(), relay.control, errorMiddleware(silentLogger))
  server = await new Promise<Server>(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)) })
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/remote-support'
})
afterEach(async () => { now += 86400_000; server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) })

function control(action: string, person: string, code?: string) {
  return fetch(base + '/' + action, { method: 'POST', headers: { Authorization: 'Bearer ' + person, 'Content-Type': 'application/json' },
    body: JSON.stringify(code === undefined ? {} : { code }) })
}
function stream(token: string, options: RequestInit = {}) {
  return fetch(base + '/stream', { method: 'POST', ...options, headers: { 'X-Support-Token': token, ...options.headers } })
}
async function grant(response: Response): Promise<{ code: string; token: string }> {
  return ((await response.json()) as { data: { code: string; token: string } }).data
}
async function hostState(response: Response): Promise<{ name?: string; state: string; inputs: unknown[] }> {
  return await response.json() as { name?: string; state: string; inputs: unknown[] }
}
async function invite() {
  const r = await control('create', 'employee')
  expect(r.status).toBe(200)
  return grant(r)
}
describe('attended remote support', () => {
  it('requires a real identity and verified IT department, and claims a six-digit code atomically', async () => {
    expect((await control('create', 'unknown')).status).toBe(401)
    const h = await invite()
    expect(h.code).toMatch(/^\d{6}$/)
    expect((await control('join', 'employee', h.code)).status).toBe(403)
    const results = await Promise.all(['tech', 'tech2'].map(id => control('join', id, h.code)))
    expect(results.map(r => r.status).sort()).toEqual([200,404])
    expect((await stream(h.code)).status).toBe(410)
    await stream(h.token, { method: 'DELETE' })
    expect((await control('join', 'tech2', h.code)).status).toBe(404)
  })
  it('waits for host approval, transfers a frame and ordered inputs, then invalidates both ends', async () => {
    const h = await invite()
    const v = (await grant(await control('join', 'tech', h.code))).token
    const poll = (events: unknown[], headers = {}) => stream(v, { headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(events) })
    const waiting = await poll([])
    expect(waiting.status).toBe(204)
    expect(waiting.headers.get('X-Support-State')).toBe('requested')
    expect((await hostState(await stream(h.token))).name).toBe('tech')
    expect((await hostState(await stream(h.token, { headers: { 'X-Support-Accept': 'yes' } }))).state).toBe('active')
    const jpeg = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCHALkZ/9k=', 'base64'))
    await stream(h.token, { headers: { 'Content-Type': 'image/jpeg' }, body: jpeg })
    const inputs = [{ kind: 'button', x: 0, y: 65535, button: 'left', down: true }, { kind: 'key', key: 65, down: true }, { kind: 'release' }]
    const received = await poll(inputs)
    expect(received.headers.get('Content-Type')).toBe('image/jpeg')
    expect(new Uint8Array(await received.arrayBuffer())).toEqual(jpeg)
    expect((await hostState(await stream(h.token))).inputs).toEqual(inputs)
    expect((await hostState(await stream(h.token))).inputs).toEqual([])
    expect((await poll([], { 'X-Support-Frame': '1' })).status).toBe(204)
    expect((await stream(v, { method: 'DELETE' })).status).toBe(204)
    expect((await stream(h.token)).status).toBe(410)
    expect((await poll([])).status).toBe(410)
    expect((await control('join', 'tech', h.code)).status).toBe(404)
  })
  it('refuses control before approval and closes the session', async () => {
    const h = await invite()
    const v = (await grant(await control('join', 'tech', h.code))).token
    expect((await stream(v, { headers: { 'Content-Type': 'application/json' }, body: '[{"kind":"release"}]' })).status).toBe(409)
    expect((await stream(h.token)).status).toBe(410)
  })
  it('invalidates abandoned invitations, drops lost peers and throttles code guessing across requests', async () => {
    const h = await invite()
    now += 15_001
    expect((await control('join', 'tech', h.code)).status).toBe(404)
    const next = await invite()
    expect(next.code).not.toBe(h.code)
    const v = (await grant(await control('join', 'tech', next.code))).token
    now += 10_000
    await stream(next.token)
    now += 6000
    expect((await stream(next.token)).status).toBe(410)
    expect((await stream(v)).status).toBe(410)
    for (let i = 0; i < 5; i++) expect((await control('join', 'tech2', h.code)).status).toBe(404)
    expect((await control('join', 'tech2', h.code)).status).toBe(429)
  })
  it('keeps an invitation available while the host is connected and signed in; another account cannot renew it', async () => {
    const h = await invite()
    const renew = (user: string) => fetch(base + '/renew', { method: 'POST',
      headers: { Authorization: 'Bearer ' + user, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: h.token }) })
    expect((await renew('tech')).status).toBe(403)
    for (let tick = 1; tick <= 65; tick++) {
      now += 10_000
      expect((await stream(h.token)).status).toBe(200)
      if (tick % 6 === 0) expect((await renew('employee')).status).toBe(204)
    }
    expect((await control('join', 'tech', h.code)).status).toBe(200)
    await stream(h.token, { method: 'DELETE' })
  })
  it('stops an unauthenticated companion even if it keeps polling with an old capability', async () => {
    const h = await invite()
    for (let tick = 1; tick < 18; tick++) {
      now += 10_000
      expect((await stream(h.token)).status).toBe(200)
    }
    now += 10_000
    expect((await stream(h.token)).status).toBe(410)
  })
  it('rejects frames before consent and untrusted oversized JPEG dimensions after consent', async () => {
    for (const approved of [false, true]) {
      const h = await invite()
      const v = (await grant(await control('join', 'tech', h.code))).token
      if (approved) await stream(h.token, { headers: { 'X-Support-Accept': 'yes' } })
      const oversized = Uint8Array.from([255,216,255,192,0,8,8,255,255,255,255,0,255,217])
      expect((await stream(h.token, { headers: { 'Content-Type': 'image/jpeg' }, body: oversized })).status).toBe(400)
      expect((await stream(v)).status).toBe(410)
    }
  })
})


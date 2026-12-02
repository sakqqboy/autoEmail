import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { openSupportTransport } from '../src/main/ipc/remote-support-transport'

it('relays only the session exchange, preserves its binary data and closes on disconnect', async () => {
  const calls: { method?: string; token?: string | string[]; url?: string; bytes: Buffer }[] = []
  const frame = Buffer.from([255, 216, 0, 255, 217])
  const upstream = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    calls.push({ method: request.method, token: request.headers['x-support-token'], url: request.url, bytes: Buffer.concat(chunks) })
    if (request.method === 'DELETE') { response.writeHead(204).end(); return }
    response.writeHead(200, { 'Content-Type':'image/jpeg', 'X-Support-State':'active', 'X-Support-Frame':'3' }).end(frame)
  })
  await new Promise<void>(ready => upstream.listen(0, '127.0.0.1', ready))
  const link = await openSupportTransport('http://127.0.0.1:' + (upstream.address() as AddressInfo).port, 'server-only')
  const headers = { 'X-Support-Token': link.token }
  try {
    expect((await fetch(link.url, {method:'POST'})).status).toBe(403)
    expect((await fetch(link.url + '/elsewhere', {method:'POST', headers})).status).toBe(403)
    expect((await fetch(link.url, {method:'POST', headers, body: new Uint8Array(768*1024+1)})).status).toBe(413)
    expect(calls).toEqual([])
    const reply = await fetch(link.url, { method:'POST', headers, body:new Uint8Array(frame) })
    expect(reply.headers.get('x-support-frame')).toBe('3')
    expect(reply.headers.get('x-support-state')).toBe('active')
    expect(Buffer.from(await reply.arrayBuffer())).toEqual(frame)
    expect(calls[0]).toEqual({ method:'POST', token:'server-only', url:'/remote-support/stream', bytes:frame })
    expect((await fetch(link.url, {method:'DELETE',headers})).status).toBe(204)
    expect(calls[1]?.method).toBe('DELETE')
  } finally {
    link.close()
    upstream.closeAllConnections()
    await new Promise<void>(resolve=>upstream.close(()=>resolve()))
  }
  await expect(fetch(link.url, {method:'POST', headers})).rejects.toThrow()
})


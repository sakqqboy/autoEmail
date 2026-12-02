import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'

const maxBody = 768 * 1024

/** The Windows companion uses a private loopback exchange. Only Electron contacts the authenticated API. */
export async function openSupportTransport(base: string, grant: string) {
  const token = randomBytes(32).toString('base64url')
  const stop = new AbortController()
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url !== '/stream' || req.headers['x-support-token'] !== token || (req.method !== 'POST' && req.method !== 'DELETE')) {
      res.writeHead(403).end()
      return
    }
    try {
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of req) {
        length += chunk.length
        if (length > maxBody) { res.writeHead(413).end(); return }
        chunks.push(chunk)
      }
      const headers = new Headers({ 'X-Support-Token': grant })
      for (const key of ['content-type', 'x-support-accept', 'x-support-frame']) {
        const value = req.headers[key]
        if (typeof value === 'string') headers.set(key, value)
      }
      const upstream = await fetch(base + '/remote-support/stream', {
        method: req.method, headers, redirect: 'error',
        body: length ? new Uint8Array(Buffer.concat(chunks)) : undefined,
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5500)])
      })
      const bytes = Buffer.from(await upstream.arrayBuffer())
      if (bytes.length > maxBody + 16_384) throw new Error('Remote Desktop response exceeded the size limit.')
      for (const key of ['content-type','x-support-frame','x-support-state']) {
        const value = upstream.headers.get(key)
        if (value !== null) res.setHeader(key, value)
      }
      res.writeHead(upstream.status).end(bytes)
    } catch { if (!res.headersSent) res.writeHead(502); res.end() }
  })
  server.requestTimeout = 6000
  server.headersTimeout = 6000
  server.maxConnections = 4
  await new Promise<void>((ready, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); ready() })
  })
  return {
    token, url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/stream',
    close() {
      if (stop.signal.aborted) return
      stop.abort()
      server.close()
      server.closeAllConnections()
    }
  }
}


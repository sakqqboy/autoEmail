import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
vi.mock('node:net', () => ({ default: { Socket: class extends EventEmitter {
  setTimeout() { return this }
  connect() { queueMicrotask(() => this.emit('timeout')); return this }
  destroy(error: Error) { this.emit('error', error); this.emit('close'); return this }
} } }))
import { TcpTransport } from '../../node_modules/@graphland/zkteco/dist/transport/tcp.js'

describe('ZK connection timeout patch', () => {
  it('rejects the configured socket timeout rather than waiting for the OS connection timeout', async () => {
    const device = new TcpTransport('192.0.2.1', 4370, 10)
    await expect(device.connect()).rejects.toMatchObject({ code: 'ETIMEDOUT', message: 'TCP connection timed out' })
  })
})

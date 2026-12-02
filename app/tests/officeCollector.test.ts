import { describe, it, expect } from 'vitest'
import { waitForCollector } from '../src/main/office-collector-status'
const good = { protocol: 1, requestId: 'new-request', apiUrl: 'http://127.0.0.1:9060/api/v1', checkedAt: new Date(1001).toISOString(), pending: false, ready: true }
const setup = (read: () => Promise<typeof good | null>) => ({ requestId: good.requestId, base: good.apiUrl, startedAt: 1000, signal: new AbortController().signal, read, now: () => 1002, sleep: async () => {} })
describe('Office Collector startup gate', () => {
 it('waits for this launch to complete before releasing the main window', async () => { let calls = 0; await waitForCollector(setup(async () => ++calls < 3 ? { ...good, pending: true, ready: false } : good)); expect(calls).toBe(3) })
 it.each([{ requestId: 'old' }, { apiUrl: 'https://kpconnext.com/api/v1' }, { checkedAt: new Date(900).toISOString() }, { protocol: 0 }])('rejects old or different destination confirmation %j', async patch => { await expect(waitForCollector(setup(async () => ({ ...good, ...patch })))).rejects.toThrow('does not match') })
 it('keeps startup blocked on scanner/API failure', async () => { await expect(waitForCollector(setup(async () => ({ ...good, ready: false, detail: 'Scanner has no permitted route' })))).rejects.toThrow('Scanner') })
 it('does not silently open when the collector never replies', async () => { let now = 1000; await expect(waitForCollector({ ...setup(async () => null), now: () => now, sleep: async () => { now += 500 }, timeoutMs: 1000 })).rejects.toThrow('did not confirm') })
 it('allows the user to cancel without opening the main window', async () => { const controller = new AbortController(); controller.abort(); await expect(waitForCollector({ ...setup(async () => good), signal: controller.signal })).rejects.toThrow('cancelled') })
})

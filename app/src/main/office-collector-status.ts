interface CollectorReply { protocol?: number; requestId?: string; apiUrl?: string; checkedAt?: string; pending?: boolean; ready?: boolean; detail?: string }
export async function waitForCollector(options: {
  requestId: string; base: string; startedAt: number; signal: AbortSignal
  read: () => Promise<CollectorReply | null>; now?: () => number; sleep?: () => Promise<void>; timeoutMs?: number
}): Promise<void> {
  const { requestId, base, startedAt, signal, read, now = Date.now, sleep = () => new Promise<void>(resolve => setTimeout(resolve, 300)), timeoutMs = 480000 } = options
  while (now() - startedAt < timeoutMs) {
    if (signal.aborted) throw new Error('Startup cancelled.')
    const result = await read()
    if (result) {
      const at = Date.parse(result.checkedAt || '')
      if (result.protocol !== 1 || result.requestId !== requestId || result.apiUrl !== base || !Number.isFinite(at) || at < startedAt || at > now() + 30000) throw new Error('Collector confirmation does not match this Local startup. Update Office Collector and retry.')
      if (!result.pending) {
        if (result.ready === true) return
        throw new Error(result.detail || 'Collector connections are not ready.')
      }
    }
    await sleep()
  }
  throw new Error('Office Collector did not confirm its connection in time. Check its approval window, sign-in and office connection, then retry.')
}

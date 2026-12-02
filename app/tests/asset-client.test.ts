vi.mock('../src/main/network-monitor/data-source',()=>({networkDataSource:()=>({readOnly:false})}))
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The client the stores screens reach the API through.
 *
 * The screens name a path and the main process decides whether that is a call
 * TCF Connect makes at all. That list is the only thing standing between a
 * screen and the whole API, so it is what these tests are about — along with
 * the two rules that keep the rest honest: every request carries the sign-in
 * and the build number, and every answer that is not the contract's envelope
 * becomes an error a screen can show rather than an exception inside one.
 *
 * Electron and the session are stood in for: neither has anything to do with
 * what is being checked, and requiring a signed-in Electron to test a URL
 * would be how this stops being tested.
 */
const runtime = vi.hoisted(() => ({ isPackaged: false, getVersion: () => '0.5.0' }))
vi.mock('electron', () => ({ app: runtime }))
vi.mock('../src/main/auth/session', () => ({ requireAccessToken: () => 'tcg-token' }))

const { AssetApiError, assetApiUrl, exportFromRenderer, isCentralAssetApiConfigured, reportForPdf, requestFromRenderer } = await import('../src/main/api/tcf-asset')

/** A fetch that records what it was asked for and answers with the envelope. */
function answering(body: unknown, status = 200): typeof fetch & { calls: [string, RequestInit][] } {
  const calls: [string, RequestInit][] = []
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push([String(url), init])
    if (status === 204) return new Response(null, { status })
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }) as never
  return Object.assign(fetcher as typeof fetch, { calls })
}

const success = (data: unknown): unknown => ({ success: true, data })

let fetcher: ReturnType<typeof answering>

beforeEach(() => {
  runtime.isPackaged = false
  // URL tests must not inherit this workstation's real central deployment.
  vi.stubEnv('PROGRAMDATA', '')
  vi.stubEnv('TCF_CONNECT_API_URL', '')
  vi.stubEnv('TCF_ASSET_API_URL', '')
  fetcher = answering(success([]))
})
afterEach(() => { vi.unstubAllEnvs() })

describe('what the screens may ask for', () => {
  it.each([
    ['PUT', '/workforce/attendance/overnight'],
    ['PUT', '/workforce/attendance/review'],
    ['GET', '/it-issues'],
    ['GET', '/it-issues/12'],
    ['POST', '/it-issues'],
    ['POST', '/it-issues/12/comments'],
    ['PUT', '/it-issues/12'],
    ['GET', '/network-monitor/live'],
    ['GET', '/network-monitor/connection'],
    ['PUT', '/network-monitor/connection'],
    ['POST', '/network-monitor/discovery'],
    ['POST', '/network-monitor/hpe/connect'],
    ['POST', '/network-monitor/devices/4/restart'],
    ['POST', '/network-monitor/devices/4/proxy'],
    ['POST', '/network-monitor/collectors/enrollment'],
    ['GET', '/scanner-attendance/settings'],
    ['GET', '/scanner-attendance/terminals/tcf/state'],
    ['GET', '/scanner-attendance/terminals/tcf/scans'],
    ['GET', '/scanner-attendance/terminals/tcf/export'],
    ['POST', '/scanner-attendance/terminals/tcf/sync'],
    ['GET', '/it-assets'],
    ['GET', '/it-assets/options'],
    ['GET', '/it-assets/1'],
    ['POST', '/it-assets'],
    ['PUT', '/it-assets/1'],
    ['POST', '/it-assets/categories'],
    ['PUT', '/it-assets/categories/1'],
    ['DELETE', '/it-assets/categories/1'],
    ['POST', '/it-assets/1/assign'],
    ['POST', '/it-assets/1/return'],
    ['POST', '/it-assets/1/repair'],
    ['POST', '/it-assets/1/finish-repair'],
    ['GET', '/departments'],
    ['GET', '/items'],
    ['GET', '/items/12'],
    ['GET', '/warehouses/3/locations'],
    ['GET', '/items/12/warehouse-settings'],
    ['GET', '/barcodes/8850000000018'],
    ['POST', '/role-assignments'],
    ['POST', '/directory/refresh'],
    ['PATCH', '/users/40'],
    ['PATCH', '/settings'],
    ['PUT', '/items/12/warehouse-settings/3'],
    ['DELETE', '/units/4'],
    ['GET', '/stock/balances'],
    ['GET', '/stock/ledger'],
    ['GET', '/stock-documents'],
    ['GET', '/stock-documents/12'],
    ['GET', '/items/12/stock'],
    ['GET', '/items/12/ledger'],
    ['GET', '/dashboard'],
    ['POST', '/stock-documents'],
    ['POST', '/stock-documents/12/post'],
    ['POST', '/stock-documents/12/confirm-receipt'],
    ['POST', '/stock-documents/12/reverse'],
    ['PATCH', '/stock-documents/12'],
    ['GET', '/catalog'],
    ['GET', '/requisitions'],
    ['GET', '/requisitions/77'],
    ['POST', '/requisitions'],
    ['POST', '/requisitions/77/issue'],
    ['POST', '/requisitions/77/confirm-receipt'],
    ['PATCH', '/requisitions/77'],
    ['GET', '/count-sessions'],
    ['GET', '/count-sessions/9'],
    ['GET', '/count-sessions/9/lines'],
    ['GET', '/count-sessions/9/variance-report'],
    ['POST', '/count-sessions'],
    ['POST', '/count-sessions/9/start'],
    ['POST', '/count-sessions/9/approve'],
    ['PUT', '/count-sessions/9/lines'],
    ['GET', '/reports/stock-card'],
    ['GET', '/reports/movement'],
    ['GET', '/reports/balance'],
    ['GET', '/reports/low-stock'],
    ['GET', '/reports/count-accuracy'],
    ['GET', '/reports/cross-department'],
    ['POST', '/reports/low-stock/export'],
    ['GET', '/chat/presence'],
    ['PUT', '/chat/presence'],
    ['GET', '/workspace/home'],
    ['PUT', '/workspace/home'],
    ['GET', '/workspace/directory/employees'],
    ['GET', '/workspace/directory/sync-readiness'],
    ['POST', '/workspace/directory/sync'],
    ['POST', '/workspace/directory/sync-tcg'],
    ['GET', '/workforce/presence'],
    ['GET', '/workforce/member-status'],
    ['GET', '/workforce/leaves'],
    ['POST', '/email-password-reset/check'],
    ['POST', '/email-password-reset/reset'],
    ['GET', '/mail-jobs/settings'],
    ['PUT', '/mail-jobs/settings'],
    ['POST', '/mail-jobs/settings/verify'],
    ['POST', '/mail-jobs'],
    ['POST', '/mail-jobs/42/start'],
    ['GET', '/configuration-reminders/thaidata-renewal-account'],
    ['PUT', '/configuration-reminders/thaidata-renewal-account'],
    ['POST', '/configuration-reminders/thaidata-credential/renew'],
    ['POST', '/configuration-reminders/thaidata-credential/renew/confirm']
  ])('allows %s %s', async (method, path) => {
    await requestFromRenderer({ method: method as 'GET', path }, fetcher)
    expect(fetcher.calls).toHaveLength(1)
  })

  it.each([
    ['POST', '/network-monitor/hpe/sync'],
    ['POST', '/network-monitor/hpe/disconnect'],
    ['DELETE', '/it-issues/12'],
    ['PUT', '/it-issues/12/comments/3'],
    ['POST', '/network-monitor/agent/claim'],
    ['POST', '/network-monitor/connection'],
    ['PUT', '/network-monitor/connection/other'],
    ['POST', '/network-monitor/devices/4/result'],
    ['POST', '/network-monitor/hpe-import'],
    ['POST', '/network-monitor/devices/4/restart-request'],
    ['POST', '/network-monitor/devices/4/restart-result'],
    ['GET', '/network-monitor/devices/4/proxy'],
    ['POST', '/network-monitor/collectors/enroll'],
    ['POST', '/network-monitor/collectors/samples'],
    ['PUT', '/scanner-attendance/settings'],
    ['POST', '/scanner-attendance/terminals/tcf/clear'],
    ['POST', '/scanner-attendance/terminals/tcf/restart'],
    ['POST', '/network-monitor/devices/4/proxy/other'],
    ['GET', '/reports/not-a-report'],
    ['DELETE', '/it-assets/1'],
    ['POST', '/it-assets/1/erase-history'],
    ['DELETE', '/requisitions/77'],
    ['DELETE', '/departments/1'],
    ['DELETE', '/stock-documents/12'],
    ['POST', '/users'],
    ['GET', '/audit-logs'],
    ['PATCH', '/role-assignments/1'],
    ['POST', '/stock-documents/12/issue']
  ])('refuses %s %s without sending anything', async (method, path) => {
    const error = await requestFromRenderer({ method: method as 'GET', path }, fetcher).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(AssetApiError)
    expect((error as InstanceType<typeof AssetApiError>).failure.code).toBe('FORBIDDEN')
    expect(fetcher.calls).toHaveLength(0)
  })

  it.each(['/items/../../etc/passwd', 'items', '//evil.example/items'])('refuses the path %s', async (path) => {
    const error = await requestFromRenderer({ path }, fetcher).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(AssetApiError)
    expect(fetcher.calls).toHaveLength(0)
  })
})

describe('central server selection', () => {
  const originalConnect = process.env['TCF_CONNECT_API_URL']
  const originalAsset = process.env['TCF_ASSET_API_URL']

  afterEach(() => {
    if (originalConnect === undefined) delete process.env['TCF_CONNECT_API_URL']
    else process.env['TCF_CONNECT_API_URL'] = originalConnect
    if (originalAsset === undefined) delete process.env['TCF_ASSET_API_URL']
    else process.env['TCF_ASSET_API_URL'] = originalAsset
  })

  it('uses the HTTPS address installed by IT', () => {
    process.env['TCF_CONNECT_API_URL'] = 'https://connect.example.test/api/v1/'
    expect(assetApiUrl()).toBe('https://connect.example.test/api/v1')
    expect(isCentralAssetApiConfigured()).toBe(true)
  })

  it('refuses clear-text traffic to a shared server', () => {
    process.env['TCF_CONNECT_API_URL'] = 'http://10.0.0.20:9060/api/v1'
    expect(() => assetApiUrl()).toThrow(/must use HTTPS/)
  })
})

describe('what it sends', () => {
  it('uses the company server on a fresh installed PC without ProgramData setup', async () => {
    runtime.isPackaged = true
    expect(assetApiUrl()).toBe('https://kpconnext.com/api/v1')
    expect(isCentralAssetApiConfigured()).toBe(true)
    await requestFromRenderer({ path: '/workspace/directory/employees' }, fetcher)
    expect(fetcher.calls[0]?.[0]).toBe('https://kpconnext.com/api/v1/workspace/directory/employees')
  })
  it('collects every JSON page and preserves Thai text for Chromium PDF', async () => {
    const pages = (async (url: string | URL) => {
      const page = new URL(String(url)).searchParams.get('page') ?? '1'
      const row = { postingDate: '2026-09-20', item: { code: `ITEM-${page}`, nameEn: 'Paper', nameTh: 'กระดาษ' }, document: { docNo: `DOC-${page}` }, movementType: 'RECEIPT', location: { code: 'MAIN' }, qtyChange: 1 }
      return new Response(JSON.stringify({ success: true, data: [row], meta: { page: Number(page), pageSize: 200, total: 201 } }), { headers: { 'Content-Type': 'application/json' } })
    }) as typeof fetch
    const table = await reportForPdf({ path: '/reports/movement', format: 'pdf', suggestedName: 'movement', query: { warehouseId: 3 } }, pages)
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0]).toContain('กระดาษ')
  })

  it('downloads a report with its format and authenticated request', async () => {
    const calls: [string, RequestInit][] = []
    const binary = (async (url: string | URL, init: RequestInit) => {
      calls.push([String(url), init])
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'Content-Disposition': 'attachment; filename="low-stock.xlsx"' }
      })
    }) as typeof fetch
    const result = await exportFromRenderer({ path: '/reports/low-stock', format: 'xlsx', suggestedName: 'low-stock', query: { warehouseId: 3 } }, binary)
    expect(result.filename).toBe('low-stock.xlsx')
    expect([...result.bytes]).toEqual([1, 2, 3])
    expect(calls[0]?.[0]).toContain('warehouseId=3&format=xlsx')
    expect((calls[0]?.[1].headers as Record<string, string>)['Authorization']).toBe('Bearer tcg-token')
  })

  it('attaches the sign-in and the build number to every request', async () => {
    await requestFromRenderer({ path: '/departments' }, fetcher)
    const headers = fetcher.calls[0]![1].headers as Record<string, string>
    expect(headers['Authorization']).toBe('Bearer tcg-token')
    expect(headers['X-Client-Version']).toBe('0.5.0')
  })

  it('builds the query string and leaves out what was not given', async () => {
    await requestFromRenderer({ path: '/items', query: { q: 'pen', categoryId: 2, isActive: undefined, sort: '' } }, fetcher)
    expect(fetcher.calls[0]![0]).toBe('http://127.0.0.1:9060/api/v1/items?q=pen&categoryId=2')
  })

  it('carries the idempotency key of an action that moves stock', async () => {
    await requestFromRenderer(
      { method: 'POST', path: '/stock-documents/12/post', body: { rowVersion: 1 }, idempotencyKey: 'key-abcdef123' },
      fetcher
    )
    expect((fetcher.calls[0]![1].headers as Record<string, string>)['Idempotency-Key']).toBe('key-abcdef123')
  })

  it('sends a body as JSON and says so', async () => {
    await requestFromRenderer({ method: 'POST', path: '/units', body: { code: 'REAM', name: 'Ream' } }, fetcher)
    const [, init] = fetcher.calls[0]!
    expect(init.body).toBe('{"code":"REAM","name":"Ream"}')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
  })
})

describe('what it makes of the answer', () => {
  it('unwraps the envelope', async () => {
    const value = await requestFromRenderer<{ id: number }[]>({ path: '/units' }, answering(success([{ id: 1 }])))
    expect(value).toEqual([{ id: 1 }])
  })

  it('accepts a delete that answers with no content', async () => {
    await expect(requestFromRenderer({ method: 'DELETE', path: '/units/4' }, answering(null, 204))).resolves.toBeUndefined()
  })

  it('keeps the code and the traceId of a refusal, for the details copied to IT', async () => {
    const refusal = answering(
      { success: false, error: { code: 'CONFLICT', message: 'REAM is used by four items.', details: [], traceId: 'abc123def456' } },
      409
    )
    const error = (await requestFromRenderer({ method: 'DELETE', path: '/units/4' }, refusal).catch((thrown: unknown) => thrown)) as InstanceType<
      typeof AssetApiError
    >
    expect(error.failure).toMatchObject({ code: 'CONFLICT', message: 'REAM is used by four items.', traceId: 'abc123def456' })
  })

  it('calls something that is not the stores server unreachable, rather than crashing a screen', async () => {
    const html = (async () => new Response('<html>Gateway</html>', { status: 502 })) as never
    const error = (await requestFromRenderer({ path: '/units' }, html).catch((thrown: unknown) => thrown)) as InstanceType<
      typeof AssetApiError
    >
    expect(error.failure.code).toBe('UNREACHABLE')
  })

  it('says the server did not answer when nothing did', async () => {
    const dead = (async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:9060')
    }) as never
    const error = (await requestFromRenderer({ path: '/units' }, dead).catch((thrown: unknown) => thrown)) as InstanceType<
      typeof AssetApiError
    >
    expect(error.failure.code).toBe('UNREACHABLE')
    expect(error.failure.details?.[0]?.message).toContain('ECONNREFUSED')
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
const api = vi.hoisted(() => ({
  configured: true,
  connect: vi.fn(),
  request: vi.fn()
}))
vi.mock('../src/main/api/tcf-asset', () => ({
  isCentralAssetApiConfigured: () => api.configured,
  connect: api.connect,
  requestFromRenderer: api.request
}))
vi.mock('../src/main/auth/session', () => ({readSession: () => ({user:{id:'user'},signedInAt:'today'})}))
const { initializeWorkspace, resetWorkspaceConnections } = await import('../src/main/auth/workspace')
beforeEach(() => {
  resetWorkspaceConnections()
  api.configured = true
  api.connect.mockReset().mockResolvedValue({})
  api.request.mockReset().mockImplementation(async ({path}) => {
    if (path === '/app-control') return { disabled: [], enabled: [], access: {}, canManage: false }
    if (path === '/workforce/presence') return {status:'live'}
    return []
  })
})
describe('automatic workspace loading after sign-in', () => {
  it('checks the server and loads connection status and mail settings without uploading local data', async () => {
    await initializeWorkspace()
    expect(api.connect).toHaveBeenCalledOnce()
    expect(api.request.mock.calls.map(([request]) => request.path).sort()).toEqual([
      '/app-control', '/mail-jobs/settings', '/workforce/presence'
    ])
    expect(api.request.mock.calls.some(([request]) => request.method === 'POST')).toBe(false)
  })
  it('does not continue with a local directory when the central server fails', async () => {
    api.connect.mockRejectedValue(new Error('Central server unavailable'))
    await expect(initializeWorkspace()).rejects.toThrow('Central server unavailable')
    expect(api.request).not.toHaveBeenCalled()
  })
  it('surfaces a shared data failure instead of showing an empty new-PC workspace', async () => {
    api.request.mockRejectedValue(new Error('Directory unavailable'))
    await expect(initializeWorkspace()).rejects.toThrow('Directory unavailable')
  })
})

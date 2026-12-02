import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/main/network-monitor/connection-policy', async importOriginal => ({ ...await importOriginal<object>(), officeConnectionsSuspended: () => false }))
const scope = vi.hoisted(() => ({
  session: null as null | {user: {id: string}; signedInAt: string}, run: vi.fn(), get: vi.fn(), setup: vi.fn(), send: vi.fn(),
  window: { webContents: {id:7,isDestroyed:()=>false,send:vi.fn()}, isDestroyed:()=>false, once:vi.fn(), off:vi.fn() }
}))
vi.mock('electron', () => ({ BrowserWindow: {getFocusedWindow:()=>scope.window} }))
vi.mock('../src/main/auth/session', () => ({readSession:()=>scope.session, requireSignedIn:()=>{
  if (!scope.session) throw new Error('Sign in first.')
  return scope.session
}}))
vi.mock('../src/main/network-monitor/office-vpn', () => ({runOfficeVpn:scope.run}))
vi.mock('../src/main/network-monitor/profile-vpn', () => ({profileVpnAction:scope.setup}))
vi.mock('../src/main/config/store', () => ({getSecret:scope.get}))
import { ensureOfficeAccess, answerVpnUsername } from '../src/main/network-monitor/office-demand'
import { isOfficeHost, requireOfficeFile } from '../src/main/network-monitor/office-target'
beforeEach(() => {
  vi.resetAllMocks()
  scope.session = {user:{id:'staff'},signedInAt:'2026-11-08T01:00:00Z'}
})
describe('office access at a signed-in operation', () => {
  it('ignores local files, unrelated shares, public hosts and the independent IAPF subnet', async () => {
    for (const host of ['tcfserver.example.com','TCF-NAS.attacker','192.168.10.10','127.0.0.1']) expect(isOfficeHost(host)).toBe(false)
    for (const host of ['TCFSERVER','tcf-nas.','192.168.1.128']) expect(isOfficeHost(host)).toBe(true)
    await requireOfficeFile('local-folder/list.csv')
    await requireOfficeFile('\\\\unrelated-host\\TCF-NAS\\list.csv')
    expect(scope.run).not.toHaveBeenCalled()
  })
  it('rejects signed-out operations without invoking Windows', async () => {
    scope.session = null
    await expect(requireOfficeFile('\\\\TCFSERVER\\team\\list.csv')).rejects.toThrow('Sign in')
    expect(scope.run).not.toHaveBeenCalled()
  })
  it('shares one Windows check and uses the office LAN directly', async () => {
    scope.run.mockResolvedValue({ok:true,code:'OFFICE_LAN'})
    await expect(Promise.all([ensureOfficeAccess(),ensureOfficeAccess()])).resolves.toEqual(['dev-office','dev-office'])
    expect(scope.run).toHaveBeenCalledExactlyOnceWith('connect',undefined,expect.any(AbortSignal),undefined,false,true,undefined)
    expect(scope.setup).not.toHaveBeenCalled()
  })
  it('does not provision offline or after explicit disconnect', async () => {
    scope.run.mockResolvedValue({ok:false,code:'VPN_LOCATION_BLOCKED',message:'Offline'})
    await expect(ensureOfficeAccess()).rejects.toThrow('Offline')
    scope.run.mockResolvedValue({ok:false,code:'AUTO_PAUSED',message:'Paused'})
    await expect(ensureOfficeAccess()).rejects.toThrow('Paused')
    expect(scope.setup).not.toHaveBeenCalled()
  })
  it('prompts only for a missing profile, configures it, then resumes the waiting operation', async () => {
    scope.run.mockResolvedValueOnce({ok:false,code:'PROFILE_NOT_FOUND'}).mockResolvedValueOnce({ok:true,connected:true,officeRouteActive:true})
    scope.setup.mockResolvedValue({connection:{ok:true}})
    const waiting = ensureOfficeAccess()
    await vi.waitFor(()=>expect(scope.window.webContents.send).toHaveBeenCalled())
    const id=scope.window.webContents.send.mock.calls[0][1]
    expect(()=>answerVpnUsername(9,id,'staff')).toThrow()
    answerVpnUsername(7,id,'staff')
    await expect(waiting).resolves.toBe('dev-remote')
    expect(scope.setup).toHaveBeenCalledExactlyOnceWith('setup','staff',false,expect.any(Function))
    expect(scope.window.webContents.send).toHaveBeenLastCalledWith('profile-vpn:progress', [])
  })
  it('locks the window through unattended first-use setup and releases it on failure', async () => {
    scope.run.mockResolvedValue({ok:false,code:'PROFILE_NOT_FOUND'})
    scope.get.mockResolvedValue('staff')
    scope.setup.mockImplementation(async (_action, _name, _existing, report) => {
      report('machine')
      expect(scope.window.webContents.send).toHaveBeenLastCalledWith('profile-vpn:progress',
        [expect.objectContaining({stage:'machine'})])
      throw new Error('Setup failed')
    })
    await expect(ensureOfficeAccess()).rejects.toThrow('Setup failed')
    expect(scope.window.webContents.send).toHaveBeenLastCalledWith('profile-vpn:progress', [])
  })
  it('rejects a result returned after logout', async () => {
    scope.run.mockImplementation(async()=>{scope.session=null;return {ok:true,connected:true,officeRouteActive:true}})
    await expect(ensureOfficeAccess()).rejects.toThrow('sign in again')
  })
})

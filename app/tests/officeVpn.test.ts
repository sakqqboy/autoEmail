import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PassThrough } from 'node:stream'
// These legacy helper tests use mocked subprocesses and an open policy only.
vi.mock('../src/main/network-monitor/connection-policy', async importOriginal => ({ ...await importOriginal<object>(), officeConnectionsSuspended: () => false }))

const scope=vi.hoisted(()=>({exec:vi.fn(),spawn:vi.fn(),exists:vi.fn(),focused:vi.fn(),windows:vi.fn()}))
vi.mock('node:child_process',()=>({execFile:vi.fn(),spawn:scope.spawn}))
vi.mock('node:util',()=>({promisify:()=>scope.exec}))
vi.mock('node:fs',()=>({existsSync:scope.exists}))
vi.mock('electron',()=>({BrowserWindow:{getFocusedWindow:scope.focused,getAllWindows:scope.windows}}))
import { connectOfficeVpn,disconnectOfficeVpn,runOfficeVpn } from '../src/main/network-monitor/office-vpn'

const platform=Object.getOwnPropertyDescriptor(process,'platform')!
const resources=Object.getOwnPropertyDescriptor(process,'resourcesPath')
Object.defineProperty(process,'platform',{value:'win32',configurable:true})
Object.defineProperty(process,'resourcesPath',{value:'C:\\TCF Local\\resources',configurable:true})
afterAll(()=>{
  Object.defineProperty(process,'platform',platform)
  if(resources)Object.defineProperty(process,'resourcesPath',resources)
  else delete (process as unknown as Record<string,unknown>).resourcesPath
})
const packet={ok:false,action:'connect',profile:'TCF VPN',connected:false,needsCredentials:true,message:'Open Windows VPN sign-in.'}
beforeEach(()=>{
  scope.focused.mockReset().mockReturnValue({getNativeWindowHandle:()=>Buffer.from([73,0,0,0,0,0,0,0])})
  scope.exec.mockReset();scope.spawn.mockReset();scope.exists.mockReset();scope.exists.mockReturnValue(true)
  scope.exec.mockResolvedValue({stdout:JSON.stringify(packet),stderr:''})
})
describe('fixed Windows office VPN helper',()=>{
  it('streams only complete allowlisted stage markers before the helper finishes', async () => {
    const stderr = new PassThrough()
    let done!: () => void
    const task = new Promise(resolve => { done = () => resolve({stdout:JSON.stringify(packet)}) })
    scope.exec.mockReturnValue(Object.assign(task, {child:{stderr}}))
    const report = vi.fn()
    const waiting = runOfficeVpn('connect', undefined, undefined, undefined, false, false, report)
    stderr.write('TCF_STA')
    stderr.write('GE hello\r\nprivate diagnostic\nTCF_STAGE unexpected\nTCF_STAGE dial\n')
    expect(report.mock.calls).toEqual([['hello'], ['dial']])
    done()
    await waiting
  })
  it('restores the requesting app window for a manual Hello confirmation after focus is lost',async()=>{
    const owner={isDestroyed:()=>false,isMinimized:()=>true,isVisible:()=>false,restore:vi.fn(),show:vi.fn(),getNativeWindowHandle:()=>Buffer.from([91,0,0,0,0,0,0,0])}
    scope.focused.mockReturnValue(null)
    scope.windows.mockReturnValue([owner])
    await connectOfficeVpn()
    expect(owner.restore).toHaveBeenCalledOnce()
    expect(owner.show).toHaveBeenCalledOnce()
    expect(scope.exec.mock.calls[0][1].slice(-2)).toEqual(['-OwnerWindow','91'])
  })
  it('runs only the bundled connect action without a password or command string',async()=>{
    expect(await connectOfficeVpn()).toEqual(packet)
    const [file,args,options]=scope.exec.mock.calls[0]
    expect(file).toMatch(/WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/)
    expect(args.slice(0,5)).toEqual(['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File'])
    expect(args[5].replaceAll('\\','/')).toBe('C:/TCF Local/resources/connect-office-vpn.ps1')
    expect(args.slice(6)).toEqual(['-Action','connect','-OwnerWindow','73'])
    expect(options).toMatchObject({windowsHide:true,timeout:300000})
    expect(scope.spawn).not.toHaveBeenCalled()
  })
  it('accepts a structured credential-required result on a nonzero exit',async()=>{
    scope.exec.mockRejectedValue({stdout:JSON.stringify(packet),stderr:'private diagnostic'})
    expect(await connectOfficeVpn()).toEqual(packet)
  })
  it('does not display raw helper diagnostics or accept an unexpected profile',async()=>{
    scope.exec.mockRejectedValue({stderr:'private diagnostic'})
    await expect(connectOfficeVpn()).rejects.toThrow('Windows could not complete the office VPN connection.')
    scope.exec.mockResolvedValue({stdout:JSON.stringify({...packet,profile:'Other VPN'})})
    await expect(connectOfficeVpn()).rejects.toThrow('The office VPN helper returned an invalid response.')
  })
  it('disconnects only with the fixed disconnect action',async()=>{
    scope.exec.mockResolvedValue({stdout:JSON.stringify({...packet,action:'disconnect',ok:true,needsCredentials:false})})
    expect((await disconnectOfficeVpn()).action).toBe('disconnect')
    expect(scope.exec.mock.calls[0][1].slice(-2)).toEqual(['-Action','disconnect'])
  })
})

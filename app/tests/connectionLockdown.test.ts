import { beforeEach, describe, expect, it, vi } from 'vitest'
const io=vi.hoisted(()=>({exec:vi.fn(()=>{throw Error('Subprocess must not run')}),provision:vi.fn(),secret:vi.fn().mockResolvedValue('saved-account'),write:vi.fn()}))
vi.mock('node:child_process',()=>({execFile:io.exec}))
vi.mock('node:util',()=>({promisify:()=>io.exec}))
vi.mock('electron',()=>({BrowserWindow:{getFocusedWindow:()=>{throw Error('No UI or authentication allowed')}}}))
vi.mock('../src/main/auth/session',()=>({requireSignedIn:()=>({user:{id:'fixture'},signedInAt:'fixed'}),readSession:()=>({user:{id:'fixture'},signedInAt:'fixed'})}))
vi.mock('../src/main/config/store',()=>({getSecret:io.secret,setSecret:io.write}))
vi.mock('../src/main/api/tcf-asset',()=>({readOfficeVpnProvisioning:io.provision}))
import {runOfficeVpn} from '../src/main/network-monitor/office-vpn'
import {ensureOfficeAccess,clearOfficeDemandHold} from '../src/main/network-monitor/office-demand'
import {profileVpnAction} from '../src/main/network-monitor/profile-vpn'
beforeEach(()=>vi.clearAllMocks())
describe('owner connection suspension',()=>{
  it.each(['status','setup','connect'] as const)('blocks %s before a subprocess or Windows authentication',async action=>{
    const result=await runOfficeVpn(action,undefined,undefined,undefined,false,true)
    expect(result).toMatchObject({ok:false,code:'CONNECTIONS_DISABLED',needsCredentials:false})
    expect(io.exec).not.toHaveBeenCalled()
  })
  it('never resumes automatically after another office request or resetting a hold',async()=>{
    for(let i=0;i<3;i++){
      clearOfficeDemandHold()
      await expect(ensureOfficeAccess()).rejects.toThrow('disabled by the owner')
    }
    expect(io.exec).not.toHaveBeenCalled()
    expect(io.provision).not.toHaveBeenCalled()
  })
  it.each(['setup','connect'] as const)('does not fetch credentials or change the saved account for %s',async action=>{
    const result=await profileVpnAction(action,'new-input')
    expect(result).toMatchObject({username:'saved-account',connection:{code:'CONNECTIONS_DISABLED'}})
    expect(io.provision).not.toHaveBeenCalled();expect(io.exec).not.toHaveBeenCalled();expect(io.write).not.toHaveBeenCalled()
  })
})

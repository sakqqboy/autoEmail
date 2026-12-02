vi.mock('../src/main/network-monitor/data-source',()=>({networkDataSource:()=>({readOnly:scope.readOnly}),selectNetworkDataSource:vi.fn()}))
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import type { IpcResult } from '../src/shared/types'
import type { NetworkAgentState,NetworkConnection,NetworkLiveState } from '../src/shared/networkMonitor'

const scope=vi.hoisted(()=>({
  handlers:new Map<string,(...args:unknown[])=>Promise<unknown>>(),
  readOnly:false,owner:'it-user',department:'it',packaged:true,localBuild:false,apiUrl:'http://127.0.0.1:9060/api/v1',api:vi.fn(),open:vi.fn(),proxyOpen:vi.fn(),proxyClose:vi.fn(),vpn:vi.fn(),vpnDisconnect:vi.fn(),vpnPrompt:vi.fn()
}))
vi.mock('electron',()=>({app:{once:vi.fn(),get isPackaged(){return scope.packaged}},ipcMain:{handle:(name:string,handler:(...args:unknown[])=>Promise<unknown>)=>scope.handlers.set(name,handler)},shell:{openExternal:scope.open}}))
vi.mock('../src/main/local-build',()=>({isLocalBuild:()=>scope.localBuild}))
vi.mock('../src/main/network-monitor/office-vpn',()=>({disconnectOfficeVpn:scope.vpnDisconnect,runOfficeVpn:async()=>({location:'Remote'})}))
vi.mock('../src/main/network-monitor/profile-vpn',()=>({connectProfileVpn:scope.vpn}))
vi.mock('../src/main/auth/session',()=>({requireSignedIn:()=>({user:{id:scope.owner},signedInAt:'2026-11-08'}),readSession:()=>({user:{id:scope.owner},signedInAt:'2026-11-08'})}))
vi.mock('../src/main/network-monitor/manage-proxy',()=>({createNetworkManagementProxy:()=>({open:scope.proxyOpen,closeAll:scope.proxyClose})}))
vi.mock('../src/main/api/tcf-asset',()=>({
  AssetApiError:class extends Error {},
  assetApiUrl:()=>scope.apiUrl,
  usesProductionData:()=>scope.packaged,
  getMe:async()=>({department:{portalDepartment:scope.department}}),
  requestFromRenderer:async(request:{path:string})=>request.path==='/app-control'?{disabled:[],enabled:[],canManage:scope.department==='it',access:{'network-monitor':scope.department==='it'?'manage':'none'}}:scope.api(request)
}))
import { registerNetworkMonitorHandlers } from '../src/main/ipc/network-monitor'

const live:NetworkLiveState={samples:[],printers:[],discovery:null,scanning:false,error:null,
  monitor:{enabled:true,status:'online',lastRunAt:'2026-11-04T03:00:00Z',lastSuccessAt:'2026-11-04T03:00:00Z',error:null,source:'server-vpn',subnet:'192.168.1.0/24'},
  internetSource:{expectedIp:'192.168.1.253',hostname:null,status:'not-enrolled',lastSeenAt:null,lastSampleAt:null,error:null}}
async function invoke<T>(name:string,...args:unknown[]):Promise<IpcResult<T>> {
  const handler=scope.handlers.get(`network-monitor:${name}`)
  if(!handler)throw new Error('Missing handler')
  return await handler({sender:{isDestroyed:()=>false,send:vi.fn()}},...args) as IpcResult<T>
}
beforeEach(async()=>{
  scope.handlers.clear();scope.api.mockReset();scope.open.mockReset();scope.proxyOpen.mockReset();scope.proxyClose.mockReset();scope.owner='it-user';scope.department='it'
  scope.readOnly=false;scope.packaged=true;scope.localBuild=false;scope.apiUrl='http://127.0.0.1:9060/api/v1';scope.vpn.mockReset();scope.vpnDisconnect.mockReset();scope.vpnPrompt.mockReset();vi.stubEnv('TCF_CONNECT_LOCAL_PROFILE','')
  scope.api.mockResolvedValue(live)
  await registerNetworkMonitorHandlers()
})
afterEach(()=>vi.unstubAllEnvs())

describe('central Network Monitor IPC',()=>{
  it('reads the shared snapshot and derives state without claiming desktop probe jobs',async()=>{
    expect(await invoke('live')).toEqual({ok:true,value:live})
    expect(await invoke<NetworkAgentState>('state')).toEqual({ok:true,value:{enabled:true,busy:false,lastRunAt:live.monitor!.lastRunAt,error:null}})
    expect(scope.api.mock.calls.map(([request])=>request.path)).toEqual(['/network-monitor/live','/network-monitor/live'])
  })
  it('queues discovery on the central server and never imports this desktop gateway',async()=>{
    expect(await invoke('live',true)).toEqual({ok:true,value:live})
    expect(scope.api.mock.calls.map(([request])=>request)).toEqual([
      {method:'POST',path:'/network-monitor/discovery',body:{}},{path:'/network-monitor/live'}
    ])
  })
  it('reports an unavailable API without substituting measurements from this PC',async()=>{
    scope.api.mockRejectedValue(new Error('Central server unavailable'))
    expect(await invoke('live')).toEqual({ok:false,error:{message:'Central server unavailable'}})
    expect(scope.api).toHaveBeenCalledTimes(1)
    expect(scope.open).not.toHaveBeenCalled()
  })
  it('refuses a non-IT account before reaching monitoring or cloud endpoints',async()=>{
    scope.department='hr'
    for(const channel of ['live','state','hpe'])expect((await invoke(channel,'sync')).ok).toBe(false)
    expect(scope.api).not.toHaveBeenCalled()
  })
  it('discards an in-flight snapshot when the signed-in account changes',async()=>{
    scope.api.mockImplementation(async()=>{scope.owner='other-user';return live})
    expect(await invoke('live')).toEqual({ok:false,error:{message:'Please sign in again.'}})
  })
  it('refuses provider login, manual probes, management and VPN actions on viewers',async()=>{
    for(const action of ['connect','sync','disconnect','restart'])expect((await invoke('hpe',action,{id:4,rowVersion:2,confirmed:true})).ok).toBe(false)
    for(const name of ['manage','set-connection','connect-vpn','disconnect-vpn','stop'])expect((await invoke(name,4)).ok).toBe(false)
    expect(scope.api).not.toHaveBeenCalled();expect(scope.proxyOpen).not.toHaveBeenCalled();expect(scope.vpn).not.toHaveBeenCalled();expect(scope.open).not.toHaveBeenCalled()
  })
  it('Local and Production viewers share the database-only connection state',async()=>{
    scope.localBuild=true
    expect((await invoke<NetworkConnection>('connection'))).toMatchObject({ok:true,value:{environment:'production',status:'ready',interfaceName:null}})
    expect(scope.api).not.toHaveBeenCalled()
  })
})

it('Production reads do not depend on Local policy or trigger a discovery job',async()=>{
 scope.readOnly=true;scope.department='hr'
 expect(await invoke('live')).toEqual({ok:true,value:live})
 scope.api.mockClear()
 expect((await invoke('live',true)).ok).toBe(false)
 expect(scope.api).not.toHaveBeenCalled()
})

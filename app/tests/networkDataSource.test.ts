import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const state=vi.hoisted(()=>({directory:'',owner:'user-a',signedInAt:'one',packaged:false,local:false}))
vi.mock('electron',()=>({app:{getPath:()=>state.directory,getVersion:()=> '0.6.79',get isPackaged(){return state.packaged}}}))
vi.mock('../src/main/local-build',()=>({isLocalBuild:()=>state.local}))
vi.mock('../src/main/auth/session',()=>({requireAccessToken:()=> 'test-token',requireSignedIn:()=>({user:{id:state.owner},signedInAt:state.signedInAt})}))
import { networkDataSource, selectNetworkDataSource } from '../src/main/network-monitor/data-source'
import { requestFromRenderer, supportApiUrl } from '../src/main/api/tcf-asset'
const local='http://127.0.0.1:9060/api/v1',production='https://kpconnext.com/api/v1'
const fetcher=vi.fn(async(_url:string|URL|Request,_init?:RequestInit)=>new Response(JSON.stringify({success:true,data:[]}),{headers:{'X-TCF-Network-Viewer':'stored-v1'}}))
beforeEach(()=>{state.directory=mkdtempSync(join(tmpdir(),'tcf-network-source-'));state.packaged=false;state.local=false;state.owner='user-a';state.signedInAt='one';fetcher.mockClear();vi.stubEnv('TCF_CONNECT_API_URL',local);vi.stubEnv('TCF_CONNECT_LOCAL_PROFILE','');vi.stubEnv('PROGRAMDATA','')})
afterEach(()=>{rmSync(state.directory,{recursive:true,force:true});vi.unstubAllEnvs()})
it('selects only Network Monitor Production reads; unrelated programs stay Local',async()=>{
  expect(networkDataSource(local).source).toBe('development')
  selectNetworkDataSource('production',local)
  await requestFromRenderer({path:'/network-monitor/live',query:{section:'internet'}},fetcher)
  await requestFromRenderer({path:'/app-control'},fetcher)
  expect(fetcher.mock.calls.map(call=>String(call[0]))).toEqual([production+'/network-monitor-viewer/live?section=internet',local+'/app-control'])
  expect(fetcher.mock.calls[0][1]).toMatchObject({method:'GET',redirect:'error',headers:{Authorization:'Bearer test-token'}})
})
it('blocks every write and unsafe query before the generic native transport',async()=>{
  selectNetworkDataSource('production',local)
  for(const request of [
    {method:'POST',path:'/network-monitor/discovery',body:{}},
    {method:'PUT',path:'/network-monitor/devices/1',body:{}},
    {method:'POST',path:'/network-monitor/devices/1/check',body:{}},
    {method:'POST',path:'/network-monitor/devices/1/proxy',body:{}},
    {method:'POST',path:'/network-monitor/devices/1/restart',body:{}},
    {method:'POST',path:'/network-monitor/collectors/enrollment',body:{}},
    {method:'POST',path:'/network-monitor/incidents/1/acknowledge',body:{}},
    {path:'/network-monitor/live',query:{refresh:true}},
    {path:'/network-monitor/live',body:{}},
    {path:'/network-monitor/connection'},
  ] as import('../src/shared/asset').AssetRequest[]) await expect(requestFromRenderer(request,fetcher)).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
})
it('fails closed on an older API and never falls back or retries',async()=>{
  selectNetworkDataSource('production',local)
  const old=vi.fn(async()=>new Response('{}',{status:404}))
  await expect(requestFromRenderer({path:'/network-monitor/live'},old)).rejects.toThrow('not available')
  expect(old).toHaveBeenCalledTimes(1)
})
it('discards an in-flight answer after switching source or account',async()=>{
  selectNetworkDataSource('production',local)
  const changing=vi.fn(async()=>{selectNetworkDataSource('development',local);return new Response(JSON.stringify({success:true,data:[]}),{headers:{'X-TCF-Network-Viewer':'stored-v1'}})})
  await expect(requestFromRenderer({path:'/network-monitor'},changing)).rejects.toThrow('changed')
  selectNetworkDataSource('production',local)
  const logout=vi.fn(async()=>{state.owner='user-b';selectNetworkDataSource('production',local);return new Response(JSON.stringify({success:true,data:[]}),{headers:{'X-TCF-Network-Viewer':'stored-v1'}})})
  await expect(requestFromRenderer({path:'/network-monitor'},logout)).rejects.toThrow('changed')
})
it('keeps per-account choice and locks ordinary Production viewers to Production',()=>{
  selectNetworkDataSource('production',local);state.owner='user-b'
  expect(networkDataSource(local).source).toBe('development')
  state.owner='user-a';expect(networkDataSource(local).readOnly).toBe(true)
  state.packaged=true
  expect(networkDataSource(local)).toMatchObject({source:'production',canSelect:false,readOnly:true,apiUrl:production})
  expect(()=>selectNetworkDataSource('development',local)).toThrow()
})

it('locks installed Local to Production even with an old Local environment and preference',async()=>{
  selectNetworkDataSource('development',local)
  state.packaged=true;state.local=true
  vi.stubEnv('TCF_CONNECT_LOCAL_PROFILE','1')
  expect(networkDataSource(local)).toMatchObject({source:'production',canSelect:false,readOnly:true})
  await expect(requestFromRenderer({method:'POST',path:'/scanner-attendance/terminals/tcf/sync'},fetcher)).rejects.toThrow('read-only')
  await expect(requestFromRenderer({method:'POST',path:'/network-monitor/discovery',body:{}},fetcher)).rejects.toThrow('read-only')
  await requestFromRenderer({path:'/workforce/presence',query:{force:true}},fetcher)
  await requestFromRenderer({path:'/scanner-attendance/terminals/tcf/scans'},fetcher)
  await requestFromRenderer({path:'/network-monitor/live'},fetcher)
  expect(fetcher.mock.calls.map(call=>String(call[0]))).toEqual([
    production+'/workforce/presence',production+'/scanner-attendance/terminals/tcf/scans',production+'/network-monitor-viewer/live'
  ])
})

it('uses Production data in the source launcher without honoring old development preferences', async () => {
  selectNetworkDataSource('development',local)
  vi.stubEnv('TCF_CONNECT_LOCAL_PROFILE','1')
  vi.stubEnv('TCF_CONNECT_API_URL',production)
  vi.stubEnv('TCF_SUPPORT_DEV_API_URL','https://support-dev.example.test/api/v1')
  expect(supportApiUrl()).toBe(production)
  expect(networkDataSource(production)).toMatchObject({source:'production',canSelect:false,readOnly:true,apiUrl:production})
  expect(() => selectNetworkDataSource('development',production)).toThrow()
  await expect(requestFromRenderer({method:'POST',path:'/scanner-attendance/terminals/tcf/sync'},fetcher)).rejects.toThrow('read-only')
  await expect(requestFromRenderer({method:'POST',path:'/network-monitor/discovery',body:{}},fetcher)).rejects.toThrow('read-only')
  await requestFromRenderer({path:'/workspace/directory/employees'},fetcher)
  await requestFromRenderer({path:'/app-control'},fetcher)
  await requestFromRenderer({path:'/workforce/presence',query:{force:true,summary:true}},fetcher)
  await requestFromRenderer({path:'/network-monitor/live'},fetcher)
  expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual([
    production+'/workspace/directory/employees', production+'/app-control',
    production+'/workforce/presence?summary=true', production+'/network-monitor-viewer/live'
  ])
  expect(fetcher.mock.calls.every(([,init])=>init?.redirect==='error')).toBe(true)
})

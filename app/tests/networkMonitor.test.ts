import { createServer } from 'node:net'
import { afterEach,describe,expect,it,vi } from 'vitest'
import { NetworkMonitorAgent } from '../src/main/network-monitor/agent'
import { probeNetwork } from '../src/main/network-monitor/probe'
import { canAccessModule,findModule } from '../src/shared/departments'
import { isNetworkFault,networkFaultNotices,networkOfficeTime,type NetworkDevice } from '../src/shared/networkMonitor'

const job={id:1,ip:'127.0.0.1',method:'TCP' as const,port:1,leaseToken:'lease'}
const success={reachable:true,latencyMs:1,error:null}
afterEach(()=>vi.restoreAllMocks())
describe('Network monitor desktop',()=>{
  it.each([
    ['2026-11-02T01:29:59Z',false],['2026-11-02T01:30:00Z',true],
    ['2026-11-02T10:29:59Z',true],['2026-11-02T10:30:00Z',false],
    ['2026-11-06T02:00:00Z',true],['2026-11-07T02:00:00Z',false],
    ['2026-11-08T02:00:00Z',false],['2026-11-09T01:30:00Z',true]
  ])('uses Bangkok business hours for %s', (date,workingHours)=>{
    expect(networkOfficeTime(new Date(date)).workingHours).toBe(workingHours)
  })
  it('uses the Bangkok calendar date for daily alert IDs, regardless of UTC day',()=>{
    expect(networkOfficeTime(new Date('2026-11-01T18:00:00Z'))).toEqual({workingHours:false,workday:'2026-11-02'})
  })
  it('targets only confirmed current faults and preserves acknowledged outages until recovery',()=>{
    const down={id:42,name:'Office printer',ip:'192.168.1.22',enabled:true,status:'DOWN',incidentId:7,acknowledgedAt:'2026-11-02T03:00:00Z'} as NetworkDevice
    const rows=[down,{...down,id:43,status:'UP' as const},{...down,id:44,status:'STALE' as const},{...down,id:45,enabled:false}]
    const monday=networkOfficeTime(new Date('2026-11-02T03:00:00Z'))
    const notices=networkFaultNotices(rows,monday)
    expect(notices).toEqual([{id:'network:incident:7:2026-11-02',deviceId:42,title:'Device connection failed',message:'Office printer · 192.168.1.22'}])
    expect(networkFaultNotices(rows,networkOfficeTime(new Date('2026-11-02T11:00:00Z')))).toEqual([])
    expect(networkFaultNotices(rows,networkOfficeTime(new Date('2026-11-03T03:00:00Z')))[0]!.id).not.toBe(notices[0]!.id)
    expect(isNetworkFault({...down,status:'STALE'})).toBe(false)
  })
  it('does not grant a non-IT admin or temporary test account access',()=>{
    const module=findModule('network-monitor')!
    expect(canAccessModule(module,'it')).toBe(true)
    expect(canAccessModule(module,'hr','TH5002',{administer:true,grants:{}})).toBe(false)
  })
  it('probes a real TCP listener without sending application data and detects refusal',async()=>{
    const server=createServer(socket=>{socket.on('data',()=>{throw new Error('Probe sent data')});socket.end()})
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
    const port=(server.address() as {port:number}).port
    try { expect(await probeNetwork({...job,port})).toMatchObject({reachable:true,error:null}) }
    finally {await new Promise<void>(resolve=>server.close(()=>resolve()))}
    expect(await probeNetwork({...job,port})).toMatchObject({reachable:false,error:'REFUSED'})
    expect(await probeNetwork({...job,ip:'127.0.0.1;whoami'})).toMatchObject({reachable:false,error:'PROBE_ERROR'})
  })
  it('never claims jobs for a different account or while a tick is already running',async()=>{
    let resolve!:(jobs:typeof job[])=>void
    const claim=vi.fn(()=>new Promise<typeof job[]>(done=>{resolve=done})),report=vi.fn(),probe=vi.fn(async()=>success)
    let owner='someone-else'
    const agent=new NetworkMonitorAgent({owner:()=>owner,claim,report,probe})
    agent.activate('it');await agent.tick();expect(claim).not.toHaveBeenCalled()
    owner='it';const running=agent.tick();await agent.tick();expect(claim).toHaveBeenCalledTimes(1)
    resolve([job]);await running;expect(report).toHaveBeenCalledTimes(1)
  })
  it('discards in-flight results after sign-out/stop',async()=>{
    let resolve!:(result:typeof success)=>void
    const probe=vi.fn(()=>new Promise<typeof success>(done=>{resolve=done})),report=vi.fn()
    const agent=new NetworkMonitorAgent({owner:()=> 'it',claim:async()=>[job],probe,report})
    agent.activate('it');const pending=agent.tick();await vi.waitFor(()=>expect(probe).toHaveBeenCalled())
    agent.activate(null);resolve(success);await pending
    expect(report).not.toHaveBeenCalled();expect(agent.stateFor('it').enabled).toBe(false)
  })
  it('keeps a tick busy until every probe settles and never reports a broken probe tool as a device fault',async()=>{
    let release!:(result:typeof success)=>void
    const claim=vi.fn(async()=>[job,{...job,id:2}]),report=vi.fn()
    const probe=vi.fn(async(item:typeof job)=>item.id===1?{reachable:false,latencyMs:null,error:'PROBE_ERROR' as const}:new Promise<typeof success>(done=>{release=done}))
    const agent=new NetworkMonitorAgent({owner:()=> 'it',claim,probe,report})
    agent.activate('it');const pending=agent.tick()
    await vi.waitFor(()=>expect(probe).toHaveBeenCalledTimes(2))
    await agent.tick();expect(claim).toHaveBeenCalledTimes(1)
    release(success);await pending
    expect(report).toHaveBeenCalledTimes(1);expect(agent.stateFor('it').error).toBeTruthy()
  })
})

import { describe,expect,it } from 'vitest'
import { currentOfficeReading,retainNetworkLive,type InternetSample,type NetworkLiveState } from '../src/shared/networkMonitor'
import { signalHead,signalTrace } from '../src/shared/networkSignal'
const at=Date.parse('2026-11-03T03:00:00Z')
const sample=(offset:number,latencyMs:number|null):InternetSample=>({at:new Date(at+offset).toISOString(),latencyMs,reachable:latencyMs!==null,downloadMbps:null})
describe('continuous network signal',()=>{
  it('interpolates only between measured points and keeps outages/missing measurements as gaps',()=>{
    const trace=signalTrace([sample(0,20),sample(5000,40),sample(10000,null),sample(15000,30),sample(35000,50)])
    expect(signalHead(trace,at+2500)?.latency).toBe(30)
    expect(signalHead(trace,at-1)).toBeNull()
    expect(signalHead(trace,at+7500)).toBeNull()
    expect(signalHead(trace,at+12500)).toBeNull()
    expect(signalHead(trace,at+25000)).toBeNull()
    expect(signalHead(trace,at+36000)?.latency).toBe(50)
    expect(signalHead(trace,at+51000)).toBeNull()
    expect(trace.path.match(/M/g)).toHaveLength(3)
    expect(trace.points).toHaveLength(5)
  })
  it('ignores invalid/duplicate timestamps and keeps the scale on stable 100 ms steps',()=>{
    const trace=signalTrace([sample(0,110),sample(0,300),{...sample(5000,100),at:'invalid'},sample(5000,115)])
    expect(trace.points).toHaveLength(2);expect(trace.max).toBe(200)
    expect(signalTrace([sample(0,119)]).max).toBe(200)
    expect(signalTrace([]).path).toBe('')
  })
  it('preserves unchanged telemetry references when a new signal sample arrives',()=>{
    const previous:NetworkLiveState={samples:[sample(0,20)],printers:[],discovery:null,scanning:false,error:null,
      connection:{environment:'development',mode:'dev-office',interfaceName:'Wi-Fi',status:'ready',message:null}}
    const copy=structuredClone(previous)
    expect(retainNetworkLive(previous,copy)).toBe(previous)
    copy.samples.push(sample(5000,25))
    const next=retainNetworkLive(previous,copy)
    expect(next).not.toBe(previous);expect(next.samples).not.toBe(previous.samples)
    expect(next.printers).toBe(previous.printers)
    expect(next.connection).toBe(previous.connection)
    expect(previous.samples).toHaveLength(1)
    const switched=retainNetworkLive(next,{...next,connection:{...next.connection!,mode:'dev-remote',status:'checking'}})
    expect(switched.connection?.mode).toBe('dev-remote');expect(switched.samples).toBe(next.samples)
  })
  it('keeps historical points while refusing current readings from a missing or stale office collector',()=>{
    const live:NetworkLiveState={samples:[{...sample(0,20),downloadMbps:85}],printers:[],discovery:null,scanning:false,error:null,
      internetSource:{expectedIp:'192.168.1.253',hostname:'Office collector',status:'online',lastSeenAt:new Date(at).toISOString(),lastSampleAt:new Date(at).toISOString(),error:null}}
    expect(currentOfficeReading(live,at+5000)).toEqual({sample:live.samples[0],speed:live.samples[0]})
    expect(currentOfficeReading({...live,internetSource:undefined},at+5000)).toEqual({sample:null,speed:null})
    expect(currentOfficeReading({...live,internetSource:{...live.internetSource!,status:'stale'}},at+5000)).toEqual({sample:null,speed:null})
    expect(currentOfficeReading(live,at+95000)).toEqual({sample:null,speed:null})
    expect(currentOfficeReading(live,at-6000)).toEqual({sample:null,speed:null})
    expect(live.samples).toHaveLength(1)
  })
  it('does not present an old speed estimate as current during a measured Internet outage',()=>{
    const samples=[{...sample(0,20),downloadMbps:85},sample(5000,null)]
    const live:NetworkLiveState={samples,printers:[],discovery:null,scanning:false,error:null,
      internetSource:{expectedIp:'192.168.1.253',hostname:null,status:'online',lastSeenAt:new Date(at+5000).toISOString(),lastSampleAt:new Date(at+5000).toISOString(),error:null}}
    expect(currentOfficeReading(live,at+10000)).toEqual({sample:samples[1],speed:null})
  })
  it('uses the configured collector identity and waits for readings after changing the source IP',()=>{
    const previous:NetworkLiveState={samples:[{...sample(0,20),downloadMbps:85}],printers:[],discovery:null,scanning:false,error:null,
      internetSource:{expectedIp:'192.168.1.99',hostname:'Previous collector',status:'online',lastSeenAt:new Date(at).toISOString(),lastSampleAt:new Date(at).toISOString(),error:null}}
    const waiting=retainNetworkLive(previous,{...structuredClone(previous),internetSource:{expectedIp:'192.168.1.253',hostname:'Office NAS',status:'waiting',lastSeenAt:null,lastSampleAt:null,error:null}})
    expect(waiting.internetSource?.expectedIp).toBe('192.168.1.253')
    expect(currentOfficeReading(waiting,at+5000)).toEqual({sample:null,speed:null})
    const next=retainNetworkLive(waiting,{...waiting,samples:[{...sample(5000,35),downloadMbps:72}],internetSource:{...waiting.internetSource!,status:'online',lastSeenAt:new Date(at+5000).toISOString(),lastSampleAt:new Date(at+5000).toISOString()}})
    expect(currentOfficeReading(next,at+10000)).toEqual({sample:next.samples[0],speed:next.samples[0]})
    expect(previous.internetSource?.expectedIp).toBe('192.168.1.99')
  })
})

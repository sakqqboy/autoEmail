import {describe,it,expect} from 'vitest'
import {networkClientCounts as counts} from '../src/shared/networkClientCounts'
import {hpeDevice} from '../src/main/network-monitor/hpe-inventory'
import type {HpeState,NetworkDevice} from '../src/shared/networkMonitor'

const now=Date.parse('2026-11-20T08:00:00Z'),at=new Date(now).toISOString()
const row={kind:'ACCESS_POINT',enabled:true,status:'UP',hpeSiteId:'site-fixture',hpeRemoteId:'device-fixture',ip:'192.0.2.10'} as NetworkDevice
const remote={...hpeDevice({id:row.hpeSiteId},{id:row.hpeRemoteId,deviceType:'accessPoint',status:'up',wiredClientsCount:1,
  radios:[{band:'2.4ghz',wirelessClientsCount:4},{band:'5ghz',wirelessClientsCount:19}]})!,ip:row.ip}
const state:HpeState={connected:true,error:null,email:null,lastSyncAt:at,syncing:false,devices:[remote],uplinks:[]}
const values=(s=state,r=row,t=now)=>counts(r,s,t)!
describe('identity-bound reported network client counts',()=>{
  it('uses the existing provider-derived total and each named band independently (total includes wired)',()=>{
    expect(values().total.count).toBe(24)
    expect(values().bands.map(b=>[b.label,b.reading.count])).toEqual([['2.4 GHz',4],['5 GHz',19]])
    expect(values().at).toBe(at)
  })
  it('does not create client readings for servers, printers or scanners',()=>{
    for(const kind of ['SERVER','PRINTER','FINGER_SCANNER','OTHER'] as const)expect(counts({...row,kind},state,now)).toBeNull()
  })
  it('supports a bound router or switch count, without inventing Wi-Fi bands',()=>{
    for(const kind of ['ROUTER','SWITCH'] as const){
      const view=values({...state,devices:[{...remote,kind,clients:7,radios:[]}]},{...row,kind})
      expect(view.total.count).toBe(7);expect(view.bands).toEqual([])
    }
  })
  it('does not invent counts for unbound reachable routers or switches',()=>{
    for(const kind of ['ROUTER','SWITCH'] as const)expect(values(state,{...row,kind,hpeRemoteId:null}).total).toMatchObject({count:null,reason:expect.stringContaining('Reachability')})
  })
  it('requires an exact unique site/device/IP/type binding, not an IP or uplink alone',()=>{
    for(const change of [{siteId:'other'},{id:'other'},{ip:'192.0.2.11'},{kind:'SWITCH' as const}])expect(values({...state,devices:[{...remote,...change}]}).total.count).toBeNull()
    expect(values({...state,devices:[remote,remote]}).total.count).toBeNull()
  })
  it('hides counts on expired, invalid, missing or future timestamps',()=>{
    for(const lastSyncAt of [new Date(now-120_000).toISOString(),new Date(now+60_000).toISOString(),'invalid',null]){
      const view=values({...state,lastSyncAt});expect(view.total.count).toBeNull();expect(view.bands.every(b=>b.reading.count===null)).toBe(true)
    }
    expect(values(state,row,now+119_999).total.count).toBe(24)
    expect(values(state,row,now+120_000).total.count).toBeNull()
  })
  it('requires a successful current read and online device, respecting pause and connection loss',()=>{
    for(const change of [{connected:false},{error:'Fixture error'}])expect(values({...state,...change}).total.count).toBeNull()
    for(const change of [{enabled:false},{status:'STALE' as const},{status:'PAUSED' as const},{status:'DOWN' as const}])expect(values(state,{...row,...change}).total.count).toBeNull()
    expect(values({...state,devices:[{...remote,status:'down'}]}).total.count).toBeNull()
    expect(counts(row,state,now,'Fixture read failed')!.total.count).toBeNull()
  })
  it('does not mistake a legacy default zero for a confirmed zero',()=>{
    const missing=hpeDevice({id:row.hpeSiteId},{id:row.hpeRemoteId,deviceType:'accessPoint',status:'up',radios:[{band:'2.4ghz'}]})!
    const view=values({...state,devices:[{...missing,ip:row.ip}]})
    expect(view.total.count).toBeNull();expect(view.bands[0]!.reading.reason).toContain('zero and missing')
    expect(view.bands[1]!.reading.reason).toContain('did not provide')
  })
  it('keeps a reported total when band data is missing without dividing it between bands',()=>{
    const view=values({...state,devices:[{...remote,clients:12,radios:[]}]})
    expect(view.total.count).toBe(12);expect(view.bands.map(b=>b.reading.count)).toEqual([null,null])
  })
  it('never derives missing band counts from channel, utilization, ports or the other band',()=>{
    const view=values({...state,devices:[{...remote,radios:[{band:'5ghz',clients:19,channel:1,utilization:4},{band:'unknown',clients:4,channel:1,utilization:50}]}]})
    expect(view.bands.map(b=>b.reading.count)).toEqual([null,19])
  })
  it('does not sum duplicate-band records whose radio identities were discarded',()=>{
    const view=values({...state,devices:[{...remote,clients:43,radios:[...remote.radios,remote.radios[1]!]}]})
    expect(view.total.count).toBeNull();expect(view.bands.map(b=>b.reading.count)).toEqual([4,null])
  })
  it('leaves other-band/wired counts in the supplied total without adding them to 2.4/5 GHz',()=>{
    const view=values({...state,devices:[{...remote,clients:31,radios:[...remote.radios,{band:'6ghz',clients:7,channel:1,utilization:1}]}]})
    expect(view.total.count).toBe(31);expect(view.bands.map(b=>b.reading.count)).toEqual([4,19])
  })
  it('rejects invalid counts and inconsistent totals',()=>{
    for(const clients of [NaN,Infinity,-1,2.5,Number.MAX_SAFE_INTEGER+1,0])expect(values({...state,devices:[{...remote,clients}]}).total.count).toBeNull()
    const view=values({...state,devices:[{...remote,clients:2}]})
    expect(view.total.count).toBeNull();expect(view.bands.every(b=>b.reading.count===null)).toBe(true)
  })
})

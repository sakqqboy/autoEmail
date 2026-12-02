import { describe, expect, it } from 'vitest'
import { networkDeviceAttention as attention } from '../src/shared/networkDeviceAttention'
import type { HpeDevice, NetworkDevice, NetworkLiveState, PrinterTelemetry } from '../src/shared/networkMonitor'

const now=Date.parse('2026-11-04T08:00:00Z'),at=new Date(now).toISOString()
const device={enabled:true,status:'UP',kind:'PRINTER',ip:'192.168.1.50',hpeSiteId:'site',hpeRemoteId:'ap'} as NetworkDevice
const printer:PrinterTelemetry={ip:device.ip,checkedAt:at,model:'Printer',status:'READY',error:null,alerts:[],
  toner:[{colour:'K',percent:1,state:'LOW'}],trays:[{name:'Tray 1',size:'A4',percent:25,state:'READY'}]}
const live=(patch:Partial<PrinterTelemetry>={}):NetworkLiveState=>({samples:[],printers:[{...printer,...patch}],discovery:null,scanning:false,error:null})
describe('device warning priorities and trustworthy readings',()=>{
  it('uses only fresh confirmed VPN service failures for a red server border',()=>{
    const vpn={...device,kind:'SERVER' as const,ip:'192.168.1.253'}
    const state={...live(),servers:[{id:'vpn',status:'ready' as const,checkedAt:at,error:null,hostname:'NAS',volumes:[],vpn:{ready:false,activeConnections:0,protocols:[]}}]}
    expect(attention(vpn,state,now)).toMatchObject({severity:'danger',label:'VPN unavailable'})
    state.servers[0].checkedAt=new Date(now-90_000).toISOString()
    expect(attention(vpn,state,now).severity).toBe('normal')
    expect(attention(vpn,{...live(),servers:[]},now).severity).toBe('normal')
  })
  it.each([0,0.5,1])('warns for any toner at %s%%',percent=>expect(attention(device,live({toner:[{colour:'C',percent,state:'LOW'}]}),now)).toMatchObject({severity:'warning',label:'Toner ≤1%'}))
  it.each([null,1.1,2,NaN,-1])('does not invent a 1%% warning from %s',percent=>expect(attention(device,live({toner:[{colour:'K',percent,state:''}]}),now).severity).toBe('normal'))
  it('requires every configured A4 tray to be confirmed empty and ignores A3',()=>{
    const trays=[{name:'1',size:'A4',percent:0,state:'EMPTY'},{name:'2',size:'A4_LEF',percent:0,state:'EMPTY'},{name:'3',size:'A3',percent:25,state:'READY'}]
    expect(attention(device,live({trays}),now)).toMatchObject({severity:'danger',label:'A4 paper empty'})
    for(const percent of [null,25])expect(attention(device,live({toner:[],trays:trays.map(t=>t.name==='2'?{...t,percent,state:'UNKNOWN'}:t)}),now).severity).toBe('normal')
    expect(attention(device,live({toner:[],trays:[]}),now).severity).toBe('normal')
    expect(attention(device,live({toner:[],trays:[{name:'3',size:'A3',percent:0,state:'EMPTY'}]}),now).severity).toBe('normal')
  })
  it('accepts explicit empty states but not an unknown level or contradictory positive paper',()=>{
    const tray={name:'1',size:'A4 (210 × 297 mm)',percent:null,state:'PAPER_EMPTY'}
    expect(attention(device,live({trays:[tray]}),now).severity).toBe('danger')
    expect(attention(device,live({toner:[],trays:[{...tray,state:'NOT_EMPTY'}]}),now).severity).toBe('normal')
    expect(attention(device,live({toner:[],trays:[{...tray,percent:25}]}),now).severity).toBe('normal')
  })
  it('gives red faults priority over toner warnings',()=>{
    expect(attention({...device,status:'DOWN'},live(),now)).toMatchObject({severity:'danger',label:null})
    expect(attention({...device,status:'WARNING'},live(),now).severity).toBe('danger')
    expect(attention(device,live({status:'FAULT'}),now)).toMatchObject({severity:'danger',label:'Printer fault'})
  })
  it('ignores stale, partial, future, paused and unavailable readings',()=>{
    for(const patch of [{checkedAt:new Date(now-90_000).toISOString()},{checkedAt:'invalid'},{checkedAt:new Date(now+60_000).toISOString()},{error:'Partial reading'}])expect(attention(device,live(patch),now).severity).toBe('normal')
    for(const patch of [{enabled:false},{status:'STALE' as const},{status:'PAUSED' as const}])expect(attention({...device,...patch},live(),now).severity).toBe('normal')
    expect(attention(device,{...live(),monitor:{enabled:true,status:'unavailable',lastRunAt:at,lastSuccessAt:at,error:null,source:'server-vpn',subnet:'192.168.1.0/24'}},now).severity).toBe('normal')
  })
  it('warns only on current, bound HPE wireless signal classified fair or poor',()=>{
    const ap={...device,kind:'ACCESS_POINT' as const}
    const remote={siteId:'site',id:'ap',ip:device.ip,kind:'ACCESS_POINT',status:'up',wirelessUplink:{quality:'fair',snrDb:20}} as HpeDevice
    const state:NetworkLiveState={...live(),hpe:{connected:true,error:null,email:null,syncing:false,lastSyncAt:at,devices:[remote],uplinks:[]}}
    expect(attention(ap,state,now)).toMatchObject({severity:'warning',label:'Weak Wi-Fi'})
    expect(attention({...ap,lastAgent:'HPE Instant On'},{...state,connection:{environment:'development',mode:'dev-office',interfaceName:null,status:'unavailable',message:'Suspended'}},now)).toMatchObject({severity:'warning',label:'Weak Wi-Fi'})
    remote.wirelessUplink={quality:'poor',snrDb:10};expect(attention(ap,state,now).severity).toBe('warning')
    for(const quality of ['good',null] as const){remote.wirelessUplink={quality,snrDb:null};expect(attention(ap,state,now).severity).toBe('normal')}
    remote.wirelessUplink={quality:'poor',snrDb:10}
    for(const patch of [{connected:false},{error:'Provider offline'},{lastSyncAt:new Date(now-120_000).toISOString()}])expect(attention(ap,{...state,hpe:{...state.hpe!,...patch}},now).severity).toBe('normal')
    expect(attention({...ap,ip:'192.168.1.99'},state,now).severity).toBe('normal')
    expect(attention({...ap,status:'DOWN'},state,now).severity).toBe('danger')
  })
})

import {describe,it,expect} from 'vitest'
import {withHpeStatus} from '../../src/modules/network-monitor/hpe-status.ts'
import type {HpeState} from '../../src/modules/network-monitor/network-monitor.types.ts'
const now=Date.now()
const row={kind:'ACCESS_POINT',enabled:true,ip:'192.168.1.4',hpeSiteId:'site',hpeRemoteId:'ap',status:'STALE',incidentId:99,latencyMs:20}
const state=():HpeState=>({connected:true,email:'fixture@example.invalid',lastSyncAt:new Date(now).toISOString(),error:null,syncing:false,uplinks:[],
 devices:[{siteId:'site',id:'ap',kind:'ACCESS_POINT',ip:row.ip,status:'up'} as HpeState['devices'][number]]})
describe('HPE is the Internet device status source',()=>{
 it('shows measured collector reachability for unbound routers and switches without inventing cloud telemetry',()=>{
  for(const kind of ['ROUTER','SWITCH']){
   const measured={...row,kind,hpeSiteId:null,hpeRemoteId:null,lastAgent:'Office collector',status:'UP'}
   expect(withHpeStatus(measured,state(),now)).toBe(measured)
   expect(withHpeStatus({...measured,status:'STALE'},state(),now).status).toBe('STALE')
  }
  expect(withHpeStatus({...row,lastAgent:'Office collector',status:'UP'},{...state(),error:'cloud unavailable'},now).status).toBe('STALE')
 })
 it.each(['ACCESS_POINT','SWITCH','ROUTER'])('uses cloud status for %s without an office route',kind=>{
  const hpe=state();hpe.devices[0]!.kind=kind as 'ACCESS_POINT'
  expect(withHpeStatus({...row,kind},hpe,now)).toMatchObject({status:'UP',lastAgent:'HPE Instant On',latencyMs:null,incidentId:null})
  hpe.devices[0]!.status='down';expect(withHpeStatus({...row,kind},hpe,now).status).toBe('DOWN')
 })
 it('does not present stale, failed, future or unknown HPE results as online',()=>{
  for(const patch of [{lastSyncAt:new Date(now-120000).toISOString()},{lastSyncAt:new Date(now+6000).toISOString()},{lastSyncAt:'invalid'},{error:'unavailable'},{connected:false}])
   expect(withHpeStatus(row,{...state(),...patch},now).status).toBe('STALE')
  const hpe=state();hpe.devices[0]!.status='unknown';expect(withHpeStatus(row,hpe,now).status).toBe('STALE')
 })
 it('requires the exact site, device identity, kind and IP and never falls back to an old LAN UP',()=>{
  for(const patch of [{hpeSiteId:'other'},{hpeRemoteId:'other'},{kind:'SWITCH'},{ip:'192.168.1.5'}]){
   expect(withHpeStatus({...row,status:'UP',...patch},state(),now)).toMatchObject({status:'STALE',lastError:'This device is not managed by the connected HPE account.'})
  }
 })
 it('preserves paused devices and leaves printers, scanners and servers untouched',()=>{
  expect(withHpeStatus({...row,enabled:false},state(),now).status).toBe('PAUSED')
  for(const kind of ['PRINTER','SERVER','FINGER_SCANNER']){const other={...row,kind};expect(withHpeStatus(other,state(),now)).toBe(other)}
 })
})

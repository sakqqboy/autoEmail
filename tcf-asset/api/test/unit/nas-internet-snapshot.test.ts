import {describe,expect,it} from 'vitest'
import {readNasSnapshot} from '../../src/modules/network-monitor/office-telemetry.ts'
const now=Date.parse('2026-11-10T12:00:00Z')
const row=(offset:number)=>({at:new Date(now+offset).toISOString(),reachable:true,latencyMs:12,downloadMbps:null})
const snapshot=(rows:unknown[],ip='192.168.1.253')=>JSON.stringify({ip,hostname:'TCFNAS',samples:rows})
describe('office-origin graph',()=>{
 it('uses actual measurement times and marks a stopped collector stale',()=>{
  const raw=snapshot([row(-5000),row(0)])
  expect(readNasSnapshot(raw,now)).toMatchObject({samples:[row(-5000),row(0)],internetSource:{status:'online',lastSampleAt:row(0).at}})
  expect(readNasSnapshot(raw,now+31000).internetSource.status).toBe('stale')
  expect(readNasSnapshot(raw,now+430000).samples).toEqual([])
 })
 it('does not accept laptop, future or out-of-order measurements',()=>{
  for(const input of [snapshot([row(0)],'192.168.1.193'),snapshot([row(6500)]),snapshot([row(0),row(-5000)])])expect(()=>readNasSnapshot(input,now)).toThrow()
 })
})

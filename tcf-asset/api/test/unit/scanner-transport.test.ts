import {describe,it,expect,vi} from 'vitest'
const fixture=vi.hoisted(()=>({reads:0,endpoints:[] as Array<{ip:string;port:number}>}))
vi.mock('@graphland/zkteco',()=>({ZKTecoClient:class{constructor(options:{ip:string;port:number}){fixture.endpoints.push({ip:options.ip,port:options.port})}async connect(){}async disconnect(){}async getAttendances(){fixture.reads++;return[{deviceUserId:'0017',recordTime:'2026-11-04T08:00:00+07:00'}]}}}))
import {readScanner} from '../../src/modules/workforce/scanner-reader.ts'
describe('optional Development scanner transport',()=>{
 it('keeps the original endpoint cache key while a temporary loopback transport is used',async()=>{
  const scanner={id:'tcf' as const,name:'fixture',entityId:null,privateIp:'192.168.1.163',publicIp:'',port:4370,commKey:0,udpPort:0}
  let transports=0
  const first=await readScanner(scanner,false,async(ip,port,read)=>{transports++;expect([ip,port]).toEqual(['192.168.1.163',4370]);return read('127.0.0.1',54321)})
  const second=await readScanner(scanner,false,async()=>{throw Error('A cached read must not create another relay')})
  expect(second).toEqual(first);expect(fixture.reads).toBe(1);expect(transports).toBe(1);expect(fixture.endpoints).toEqual([{ip:'127.0.0.1',port:54321}])
 })
})

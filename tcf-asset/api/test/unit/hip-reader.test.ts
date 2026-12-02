import {describe,it,expect,vi} from 'vitest'
import {parseHipRecords,readHipScanner} from '../../src/modules/workforce/hip-reader.ts'
import {loadConfig} from '../../src/config.ts'
const row={deviceUserId:'00017',recordTime:'2026-10-16T17:37:56+07:00',status:3,punch:0}
const response=(extra:object={})=>JSON.stringify({ok:true,complete:true,loadResult:1,endResult:-7,recordsRead:1,records:[row],...extra})
describe('HIP attendance read contract',()=>{
 it('keeps original string IDs, verification and Bangkok clock fields without judging old logs stale',()=>{
  expect(parseHipRecords(response())).toEqual([row])
  expect(parseHipRecords(response({recordsRead:0,records:[]}))).toEqual([])
 })
 it('refuses partial transfers, wrong counts and malformed records',()=>{
  for(const extra of [{complete:false},{loadResult:-2},{endResult:0},{recordsRead:2},{records:[{...row,deviceUserId:17}]},{records:[{...row,recordTime:'2026-10-16T17:37:56Z'}]}])expect(()=>parseHipRecords(response(extra))).toThrow()
 })
 it('decodes the vendor fixed-width ID field without dropping leading zeros or letters',()=>{
  for(const id of ['00017','TH6016']){
   const records=parseHipRecords(response({records:[{...row,deviceUserId:id.padEnd(16,' ')+'.\u0016'}]}))
   expect(records[0]?.deviceUserId).toBe(id)
  }
  expect(()=>parseHipRecords(response({records:[{...row,deviceUserId:'17\u0016'}]}))).toThrow()
  expect(parseHipRecords(response({records:[{...row,deviceUserId:' '.repeat(16)+'.\u0016'}]}))[0]?.deviceUserId).toBe('')
 })
 it('uses only private IAPF with the protected credential path and cannot target a public endpoint',async()=>{
  const scanner={id:'iapf' as const,name:'IAPF',entityId:'entity_iapf',privateIp:'192.168.10.10',publicIp:'83.118.61.200',port:5005,commKey:0,udpPort:0,hip:{machineNumber:1,credentialFile:'protected.dpapi'}}
  const run=vi.fn(async()=>response())
  expect(await readHipScanner(scanner,'192.168.10.10',5005,run)).toEqual([row])
  expect(run).toHaveBeenCalledWith({ip:'192.168.10.10',port:5005,machineNumber:1,commKey:0,credentialFile:'protected.dpapi'})
  for(const ip of ['83.118.61.200','192.168.1.163'])await expect(readHipScanner(scanner,ip,5005,run)).rejects.toThrow()
  expect(run).toHaveBeenCalledTimes(1)
 })
 it('discards legacy public fallback configuration without changing TCF defaults',()=>{
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:'postgres://test:test@localhost/test',IAPF_FINGERPRINT_PUBLIC_IP:'83.118.61.200'} as NodeJS.ProcessEnv)
  expect(config.workforce.scanners[0]).toMatchObject({id:'tcf',privateIp:'192.168.1.163',port:4370})
  expect(config.workforce.scanners[1]).toMatchObject({id:'iapf',privateIp:'192.168.10.10',port:5005,publicIp:'',enabled:false})
 })
})

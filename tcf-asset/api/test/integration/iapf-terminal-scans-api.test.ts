import {afterAll,beforeAll,describe,it,expect,vi} from 'vitest'
import {freshDatabase} from '../support/db.ts'
import {startServer,person,type TestServer} from '../support/server.ts'
const fixture=vi.hoisted(()=>({fail:false,ids:[] as string[],rows:[{deviceUserId:'00017',recordTime:'2026-10-16T17:37:56+07:00',status:3,punch:0},{deviceUserId:'',recordTime:'2026-05-21T09:47:03+07:00',status:0,punch:0}]}))
vi.mock('../../src/modules/workforce/scanner-reader.ts',()=>({readScanner:async(scanner:{id:string})=>{fixture.ids.push(scanner.id);if(fixture.fail)throw Error('password must never escape');return scanner.id==='iapf'?fixture.rows:[]}}))
let server:TestServer
const base='/scanner-attendance/terminals/iapf',token='t-hip-hr'
const data=(r:{body:unknown})=>(r.body as {data:any}).data
beforeAll(async()=>{
 await freshDatabase();server=await startServer({NODE_ENV:'development',WORKFORCE_ENABLED:'true',IAPF_FINGERPRINT_ENABLED:'true'},{networkMonitorDependencies:{connectionResolver:async()=>({ready:false,interfaceName:null,message:'TCF fixture disconnected'})}})
 server.directory.set([person({tcgUserId:'u-hip-hr',displayName:'IAPF HR',department:'HR Department'})])
 await server.call('/auth/me',{token})
 await server.db.transaction({userId:null},client=>client.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload)
 SELECT id,tcg_user_id,'Active','entity_iapf',jsonb_build_object('deviceUserId','00017') FROM users WHERE tcg_user_id='u-hip-hr'`))
})
afterAll(async()=>{await server?.close()})
describe('IAPF private HIP central history',()=>{
 it('exposes only configured metadata and enables the distinct HIP source',async()=>{
  const settings=data(await server.call('/scanner-attendance/settings',{token}))
  expect(settings.terminals[1]).toMatchObject({id:'iapf',ip:'192.168.10.10',port:5005,driver:'hip',supported:true,enabled:true})
  expect(JSON.stringify(settings)).not.toMatch(/commKey|credentialFile|83\.118/)
  expect((await server.call(base+'/sync',{token,method:'POST',body:{ip:'83.118.61.200'}})).status).toBe(400)
 })
 it('accepts historical scans as a successful fresh read and keeps office identity scoped',async()=>{
  const response=await server.call(base+'/sync',{token,method:'POST',body:{}})
  expect(response.status,JSON.stringify(response.body)).toBe(200)
  const sync=data(response)
  expect(sync).toMatchObject({status:'READY',phase:'ready',downloaded:2,added:2})
  const history=data(await server.call(base+'/scans',{token}))
  expect(history.records[0]).toMatchObject({userId:'00017',employeeName:'IAPF HR',scannedAt:'2026-10-16T17:37:56+07:00',deviceIp:'192.168.10.10',devicePort:5005,status:3})
  expect(history.records.find((row:any)=>row.userId==='')).toMatchObject({employeeName:null})
  expect(history.summary).toMatchObject({total:2,latestScanAt:'2026-10-16T17:37:56+07:00'})
  const presence=data(await server.call('/workforce/presence?force=true',{token}))
  expect(presence.sources.find((s:any)=>s.id==='iapf')).toMatchObject({status:'live',message:null})
  expect(presence.coverage.excludedSources).not.toContain('iapf')
  expect(presence.sources.find((s:any)=>s.id==='tcf')).toMatchObject({status:'unavailable'})
  expect(fixture.ids).not.toContain('tcf')
  expect((await server.call('/scanner-attendance/terminals/tcf/sync',{token,method:'POST',body:{}})).status).toBe(503)
  expect(data(await server.call('/scanner-attendance/terminals/tcf/scans',{token})).total).toBe(0)
 })
 it('deduplicates rereads and retains history when HIP fails',async()=>{
  const expire=()=>server.db.transaction({userId:null},client=>client.query("UPDATE terminal_scan_sync SET last_attempt_at=now()-interval '61 seconds' WHERE terminal_id='iapf'"))
  await expire();expect(data(await server.call(base+'/sync',{token,method:'POST',body:{}}))).toMatchObject({status:'READY',added:0})
  fixture.fail=true;await expire()
  const failed=await server.call(base+'/sync',{token,method:'POST',body:{}})
  expect(data(failed)).toMatchObject({status:'ERROR',lastSyncAt:expect.any(String)})
  expect(JSON.stringify(failed.body)).not.toContain('password')
  expect(data(await server.call(base+'/scans',{token})).total).toBe(2)
 })
})

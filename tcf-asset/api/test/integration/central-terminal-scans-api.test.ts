import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person,startServer,type TestServer } from '../support/server.ts'
const fixture=vi.hoisted(()=>{
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
 const yesterday=new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10)
 return {today,yesterday,calls:0,readIds:[] as string[],fail:false,rows:[
 {deviceUserId:'00017',recordTime:`${today}T08:15:00+07:00`,status:1,punch:0},
 {deviceUserId:'00017',recordTime:`${today}T08:15:00+07:00`,status:1,punch:0},
 {deviceUserId:'=unsafe',recordTime:`${today}T08:16:00+07:00`},
 {deviceUserId:'00017',recordTime:`${yesterday}T17:00:00+07:00`,status:1,punch:1}
 ] as Array<{deviceUserId:string;recordTime:string;status?:number;punch?:number}>}})
vi.mock('../../src/modules/workforce/scanner-reader.ts',()=>({readScanner:async(scanner:{id:string})=>{fixture.calls++;fixture.readIds.push(scanner.id);if(scanner.id!=='tcf')throw Error('IAPF must never be polled');if(fixture.fail)throw Error('Comm Key=secret internal host');return fixture.rows}}))
let server:TestServer
const base='/scanner-attendance/terminals/tcf'
const post=(path:string,body:unknown={},token='t-raw-hr')=>server.call(path,{method:'POST',body,token})
const data=(response:{body:unknown})=>(response.body as {data:any}).data
beforeAll(async()=>{
 await freshDatabase();server=await startServer({WORKFORCE_ENABLED:'true',IAPF_FINGERPRINT_ENABLED:'false'})
 server.directory.set([person({tcgUserId:'u-raw-hr',department:'HR Department'}),person({tcgUserId:'u-raw-it',department:'IT Department'}),
  person({tcgUserId:'u-raw-admin',employeeCode:'TH5002',department:'IT Department'})])
})
afterAll(async()=>{await server?.close()})
describe('central raw TCF terminal history',()=>{
 it('requires central permission and returns sanitized configured endpoints only',async()=>{
  expect((await server.call('/scanner-attendance/settings')).status).toBe(401)
  expect((await server.call('/scanner-attendance/settings',{token:'t-raw-it'})).status).toBe(403)
  const result=await server.call('/scanner-attendance/settings',{token:'t-raw-hr'})
  expect(result.status).toBe(200);expect(data(result)).toMatchObject({source:'central-scanner',terminals:[{id:'tcf',enabled:true},{id:'iapf',enabled:false,supported:true,message:expect.stringContaining('paused')}]})
  expect(JSON.stringify(data(result))).not.toMatch(/commKey|publicIp|password/)
  expect((await server.call('/scanner-attendance/settings',{token:'t-raw-admin'})).status).toBe(403)
 })
 it('rejects arbitrary targets, keys, unsupported HIP reads and missing terminals',async()=>{
  for(const body of [{ip:'192.168.1.25'},{commKey:123},{force:true}])expect((await post(base+'/sync',body)).status).toBe(400)
  expect((await post('/scanner-attendance/terminals/iapf/sync')).status).toBe(400)
  expect((await post('/scanner-attendance/terminals/other/sync')).status).toBe(404)
  expect(fixture.calls).toBe(0)
 })
 it('persists deduplicated raw records and shares history across permitted users',async()=>{
  await server.db.query("UPDATE program_catalog SET scope='public' WHERE module_id='time-attendance'")
  await server.db.query("UPDATE department_program_access SET level='view' WHERE department='it' AND module_id='time-attendance'")
  const sync=await post(base+'/sync');expect(sync.status).toBe(200);expect(data(sync)).toMatchObject({phase:'ready',automatic:true,downloaded:4,added:3,busy:false,device:null})
  const page=await server.call(base+`/scans?from=${fixture.today}&to=${fixture.today}`,{token:'t-raw-admin'})
  expect(data(page)).toMatchObject({total:2,records:[{userId:'=unsafe',uid:'',status:null,punch:null},{userId:'00017',scannedAt:`${fixture.today}T08:15:00+07:00`,status:1,punch:0}]})
  await post(base+'/sync');expect(fixture.calls).toBe(1)
  await server.db.transaction({userId:null},client=>client.query("UPDATE terminal_scan_sync SET last_attempt_at=now()-interval '61 seconds'"))
  expect(data(await post(base+'/sync'))).toMatchObject({added:0,downloaded:4});expect(fixture.calls).toBe(2)
  const history=await server.call(base+'/scans?search=00017&limit=1&offset=1',{token:'t-raw-hr'})
  expect(data(history)).toMatchObject({total:2,records:[{scannedAt:`${fixture.yesterday}T17:00:00+07:00`}]})
  await expect(server.db.transaction({userId:null},client=>client.query('DELETE FROM terminal_scans'))).rejects.toThrow()
 })
 it('keeps the whole-terminal overview independent of search and date filters',async()=>{
  for(const [query,total] of [['search=00017',2],[`from=${fixture.today}&to=${fixture.today}`,2],[`from=${fixture.yesterday}&to=${fixture.yesterday}`,1]] as const){
   const page=data(await server.call(base+'/scans?'+query,{token:'t-raw-hr'}))
   expect(page.total).toBe(total)
   expect(page.summary).toMatchObject({total:3,today:2,peopleToday:2})
   expect(page.summary.hourly).toHaveLength(24);expect(page.summary.hourly[8]).toBe(2)
   expect(page.summary.hourly.reduce((sum:number,count:number)=>sum+count,0)).toBe(2)
  }
 })
 it('exports raw rows with formula escaping and validates filters',async()=>{
  const exported=await server.call(base+`/export?from=${fixture.today}`,{token:'t-raw-hr'})
  expect(exported.status).toBe(200);expect(data(exported).records).toBe(2);expect(data(exported).csv).toContain("\"'=unsafe\"")
  expect((await server.call(base+'/scans?from=2026-02-30',{token:'t-raw-hr'})).status).toBe(400)
  expect((await server.call(base+'/scans?ip=8.8.8.8',{token:'t-raw-hr'})).status).toBe(400)
 })
 it('keeps the last successful history and masks secrets on read failure',async()=>{
  fixture.fail=true
  await server.db.transaction({userId:null},client=>client.query("UPDATE terminal_scan_sync SET last_attempt_at=now()-interval '61 seconds'"))
  const result=await post(base+'/sync');expect(data(result)).toMatchObject({phase:'error',status:'ERROR',errorCode:'network',lastSyncAt:expect.any(String)})
  expect(JSON.stringify(result.body)).not.toContain('secret');expect(data(await server.call(base+'/scans',{token:'t-raw-hr'})).total).toBe(3)
 })
 it('enforces the shared app control on every raw endpoint',async()=>{
  await server.call('/app-control/time-attendance',{token:'t-raw-it',method:'PUT',body:{enabled:false}})
  expect((await post(base+'/sync')).status).toBe(403)
  expect((await server.call(base+'/scans',{token:'t-raw-admin'})).status).toBe(403)
 })
 it('skips IAPF polling and excludes its people from the scanner denominator',async()=>{
  fixture.fail=false
  await server.db.transaction({userId:null},async client=>{
   for(const [id,entity,device] of [['u-raw-hr','entity_tcf','00017'],['u-raw-it','entity_iapf','iapf-user']])await client.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload)
    SELECT id,tcg_user_id,'Active',$2,jsonb_build_object('deviceUserId',$3::text) FROM users WHERE tcg_user_id=$1`,[id,entity,device])
  })
  const before=fixture.readIds.length,result=await server.call('/workforce/presence?force=true',{token:'t-raw-hr'})
  expect(result.status).toBe(200);expect(fixture.readIds.slice(before).length).toBeGreaterThan(0);expect(new Set(fixture.readIds.slice(before))).toEqual(new Set(['tcf']))
  expect(data(result)).toMatchObject({total:1,coverage:{includedEmployees:1,excludedEmployees:1,excludedSources:['iapf']},sources:expect.arrayContaining([{id:'iapf',name:'IAPF office',enabled:false,status:'unavailable',message:expect.stringContaining('paused')}])})
 })
})

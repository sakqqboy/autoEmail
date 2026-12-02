import { afterAll,beforeAll,describe,it,expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { freshDatabase } from '../support/db.ts'
import { startServer,person,type TestServer } from '../support/server.ts'
import { scannerGroups,presence } from '../../src/modules/workforce/workforce.service.ts'
import { memberStatuses } from '../../src/modules/workforce/member-status.service.ts'
let server:TestServer,reads=0,tcgUnavailable=true
const collectorId=randomUUID(),base='/scanner-attendance/collector'
const record={deviceUserId:'00017',recordTime:'2026-11-13T08:00:00+07:00',status:1,punch:0}
const batches=(records=[record],batchId=randomUUID())=>({collectorId,batchId,records})
const post=(path:string,body:unknown,token='t-admin')=>server.call(base+path,{method:'POST',token,body})
beforeAll(async()=>{
 await freshDatabase()
 server=await startServer({WORKFORCE_ENABLED:'false'}, {terminalScannerReader:async()=>{throw new Error('Forbidden native read')},tcgSyncReader:async(_token,options)=>{
  reads++
  const details=(options?.deviceUserIds??[]).flatMap(id=>id==='00999'?[{id:'u-new',eid:'TH999',name:'New Employee',status:'Active',entity_id:'entity_tcf',deviceUserId:id}]:id==='00888'?[{id:'u-iapf',eid:'IAPF888',name:'Other Company',status:'Active',entity_id:'entity_iapf',deviceUserId:id}]:id==='00777'?[{id:'u-next',eid:'TH777',name:'Next Employee',status:'Active',entity_id:'entity_tcf',deviceUserId:id}]:[])
  if(options?.deviceUserIds?.includes('00666')){
   if(tcgUnavailable)throw new Error('TCG temporarily unavailable')
   details.push({id:'u-recovered',eid:'TH666',name:'Recovered Employee',status:'Active',entity_id:'entity_tcf',deviceUserId:'00666'})
  }
  return {roster:details,details,detailsUnavailable:false}
 }})
 server.directory.set([person({tcgUserId:'u-admin',employeeCode:'TH5002',department:'IT Department'}),person({tcgUserId:'u-hr',employeeCode:'TH6000',department:'HR Department'})])
 await server.call('/auth/me',{token:'t-admin'});await server.call('/auth/me',{token:'t-hr'})
 await server.db.transaction({userId:null},async c=>{
  await c.query(`UPDATE program_catalog SET scope='public' WHERE module_id='time-attendance'`)
  await c.query(`UPDATE department_program_access SET level='manage' WHERE module_id='time-attendance' AND department='it'`)
  await c.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload) SELECT id,tcg_user_id,'Active','entity_tcf','{"deviceUserId":"00017"}'::jsonb FROM users WHERE tcg_user_id='u-admin'`)
 })
})
afterAll(async()=>server?.close())
describe('HTTPS office collector',()=>{
 it('requires authorized IT and advertises only TCF',async()=>{
  expect((await server.call(base)).status).toBe(401)
  expect((await server.call(base,{token:'t-hr'})).status).toBe(403)
  expect((await server.call(base,{token:'t-admin'})).body.data).toMatchObject({protocol:1,terminalId:'tcf'})
 })
 it('appends raw scans once and replays identical receipt after lost ACK',async()=>{
  const batch=batches();const first=await post('/batches',batch);expect(first.status).toBe(200);expect(first.body.data).toMatchObject({received:1,added:1,batchId:batch.batchId})
  expect((await post('/batches',batch)).body.data).toEqual(first.body.data)
  expect((await post('/batches',batches())).body.data).toMatchObject({added:0})
  expect((await post('/batches',{...batch,records:[{...record,punch:1}]})).status).toBe(400)
  expect((await server.db.one<{n:number}>('SELECT count(*)::int AS n FROM terminal_scans'))?.n).toBe(1)
  expect(reads).toBe(0)
 })
 it('finds successive new IDs in TCG without reusing the wrong query cache',async()=>{
  for(const id of ['00999','00777']){
   expect((await post('/batches',batches([{...record,deviceUserId:id}]))).status).toBe(200)
   await expect.poll(async()=>(await server.db.one<{state:string}>('SELECT state FROM workspace_scanner_lookups WHERE device_user_id=$1',[id]))?.state).toBe('RESOLVED')
  }
  expect(reads).toBe(2)
  const raw=(await server.call('/scanner-attendance/terminals/tcf/scans',{token:'t-admin'})).body.data as {records:Array<{userId:string;employeeName:string}>}
  expect(raw.records.find(r=>r.userId==='00999')?.employeeName).toBe('New Employee')
  expect(raw.records.find(r=>r.userId==='00777')?.employeeName).toBe('Next Employee')
 })
 it('keeps raw data if TCG is unavailable or only matches another company',async()=>{
  for(const [id,state] of [['00888','NOT_FOUND'],['00666','UNAVAILABLE']]){
   expect((await post('/batches',batches([{...record,deviceUserId:id!}]))).status).toBe(200)
   await expect.poll(async()=>(await server.db.one<{state:string}>('SELECT state FROM workspace_scanner_lookups WHERE device_user_id=$1',[id]))?.state).toBe(state)
   expect(await server.db.one('SELECT id FROM terminal_scans WHERE device_user_id=$1',[id])).toBeTruthy()
  }
  expect(await server.db.one(`SELECT external_id FROM workspace_employee_profiles WHERE external_id='u-iapf'`)).toBeUndefined()
 })
 it('retries unresolved identity on heartbeat without needing another scan',async()=>{
  tcgUnavailable=false
  await server.db.transaction({userId:null},c=>c.query(`UPDATE workspace_scanner_lookups SET retry_after=now()-interval '1 second' WHERE device_user_id='00666'`))
  const now=new Date().toISOString();await post('/heartbeat',{collectorId,observedAt:now,caughtUpAt:now,pending:0,ready:true})
  await expect.poll(async()=>(await server.db.one<{state:string}>(`SELECT state FROM workspace_scanner_lookups WHERE device_user_id='00666'`))?.state).toBe('RESOLVED')
  const raw=(await server.call('/scanner-attendance/terminals/tcf/scans',{token:'t-admin'})).body.data as {records:Array<{userId:string;employeeName:string}>}
  expect(raw.records.find(r=>r.userId==='00666')?.employeeName).toBe('Recovered Employee')
 })
 it('reads inbound ledger with native collection disabled, without pretending old backlog is fresh',async()=>{
  const now=new Date().toISOString();expect((await post('/heartbeat',{collectorId,observedAt:now,caughtUpAt:'2026-11-13T01:00:00Z',pending:0,ready:true})).status).toBe(200)
  const groups=await scannerGroups(server.db,{...server.config.workforce,enabled:false,connectionReady:async()=>{throw new Error('Must not probe LAN')}})
  expect(groups.groups[0]?.records.length).toBe(5);expect(groups.sources.find(s=>s.id==='tcf')?.status).toBe('unavailable')
  expect((await server.call('/scanner-attendance/settings',{token:'t-admin'})).body.data).toMatchObject({enabled:true})
  expect((await server.call('/scanner-attendance/terminals/tcf/sync',{token:'t-admin',method:'POST',body:{}})).status).toBe(200)
  const fresh=new Date().toISOString();await post('/heartbeat',{collectorId,observedAt:fresh,caughtUpAt:fresh,pending:0,ready:true})
  expect((await scannerGroups(server.db,{...server.config.workforce,enabled:false})).sources.find(s=>s.id==='tcf')?.status).toBe('live')
  expect((await server.call('/workforce/attendance?startDate=2026-11-13&endDate=2026-11-13',{token:'t-admin'})).status).toBe(200)
  expect((await presence(server.db,{...server.config.workforce,enabled:false},true)).coverage?.includedEmployees).toBeGreaterThan(0)
  expect((await memberStatuses(server.db,{...server.config.workforce,enabled:false})).updatedAt).toBeTruthy()
 })
 it('rejects view-only upload, oversized batches, invalid timestamps and unknown fields',async()=>{
  expect((await post('/batches',batches(Array.from({length:501},()=>record)))).status).toBe(400)
  expect((await post('/batches',batches([{...record,recordTime:'2039-01-01T00:00:00Z'}]))).status).toBe(400)
  expect((await post('/batches',{...batches(),terminalId:'iapf'})).status).toBe(400)
  await server.db.transaction({userId:null},c=>c.query(`UPDATE department_program_access SET level='view' WHERE module_id='time-attendance' AND department='it'`))
  expect((await post('/batches',batches())).status).toBe(403)
 })
})

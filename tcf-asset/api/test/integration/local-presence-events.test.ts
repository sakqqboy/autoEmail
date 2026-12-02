import {beforeAll,afterAll,it,expect,vi} from 'vitest'
import pg from 'pg'
import {randomUUID} from 'node:crypto'
import {APP_URL,OWNER_URL,freshDatabase} from '../support/db.ts'
import {startServer,person,type TestServer} from '../support/server.ts'
import {localPresenceEvents} from '../../src/modules/workforce/local-presence-events.ts'
import {storedPresence} from '../../src/modules/workforce/workforce.service.ts'
import {attendanceRecords,saveAttendanceChoice} from '../../src/modules/workforce/attendance-records.ts'
import {localAttendanceNotificationSql} from '../../scripts/local-attendance-notifications.ts'
let server:TestServer,events:ReturnType<typeof localPresenceEvents>,owner:pg.Client,notifications=0,streamTask:Promise<void>
const controller=new AbortController(),collectorId=randomUUID()
const snapshot=async()=>((await server.call('/workforce/presence',{token:'t-admin'})).body.data as {present:number;unmatchedScans:number})
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const batch=(deviceUserId:string)=>({collectorId,batchId:randomUUID(),records:[{deviceUserId,recordTime:new Date(Math.min(Date.now(),Date.parse(day()+'T08:00:00+07:00'))).toISOString(),status:1,punch:0}]})
const post=(body:unknown)=>server.call('/scanner-attendance/collector/batches',{method:'POST',token:'t-admin',body})
beforeAll(async()=>{
 if(!new URL(OWNER_URL()).pathname.endsWith('_test'))throw Error('A dedicated test database is required.')
 await freshDatabase();owner=new pg.Client({connectionString:OWNER_URL()});await owner.connect();await owner.query(localAttendanceNotificationSql)
 const url=new URL(APP_URL());url.searchParams.set('options','-c default_transaction_read_only=on');events=localPresenceEvents(url.href)
 server=await startServer({WORKFORCE_ENABLED:'false'},{localPresence:()=>storedPresence(server.db,{...server.config.workforce,enabled:false}),localPresenceSubscribe:events.subscribe,
  localAttendance:(context,input)=>attendanceRecords(context,{...server.config.workforce,enabled:false},input,server.db),
  localAttendanceWriter:(context,kind,input)=>saveAttendanceChoice(context,{...server.config.workforce,enabled:false},kind,input,server.db),
  terminalScannerReader:async()=>{throw Error('No native scanner in this test')},
  tcgSyncReader:async(_token,options)=>{const details=(options?.deviceUserIds??[]).filter(id=>id==='00999').map(id=>({id:'new-fixture',eid:'TEST999',name:'New Fixture',status:'Active',entity_id:'entity_tcf',deviceUserId:id}));return {roster:details,details,detailsUnavailable:false}}
 })
 server.directory.set([person({tcgUserId:'admin-fixture',employeeCode:'TH5002',department:'IT Department'})]);await server.call('/auth/me',{token:'t-admin'})
 await server.db.transaction({userId:null},async c=>{
  await c.query("UPDATE program_catalog SET scope='public' WHERE module_id='time-attendance'")
  await c.query("UPDATE department_program_access SET level='manage' WHERE module_id='time-attendance' AND department='it'")
  await c.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload) SELECT id,tcg_user_id,'Active','entity_tcf','{"deviceUserId":"00017"}'::jsonb FROM users WHERE tcg_user_id='admin-fixture'`)
 })
 const now=new Date().toISOString();await server.call('/scanner-attendance/collector/heartbeat',{method:'POST',token:'t-admin',body:{collectorId,observedAt:now,caughtUpAt:now,pending:0,ready:true}})
 const response=await fetch(server.url+'/api/v1/workforce/presence/events',{headers:{Authorization:'Bearer t-admin','X-Client-Version':'0.6.72'},signal:controller.signal})
 expect(response.status).toBe(200)
 streamTask=(async()=>{let buffer='';const decoder=new TextDecoder();try{for await(const chunk of response.body!){buffer+=decoder.decode(chunk,{stream:true});let end:number;while((end=buffer.indexOf('\n\n'))>=0){if(buffer.slice(0,end).includes('event: changed'))notifications++;buffer=buffer.slice(end+2)}}}catch{}})()
})
afterAll(async()=>{controller.abort();await streamTask;await events?.close();await server?.close();await owner?.end()})
it('pushes committed scanner arrivals immediately and reads fresh totals without a minute cache',async()=>{
 await expect.poll(()=>notifications).toBeGreaterThanOrEqual(2)
 expect((await snapshot()).present).toBe(0);const before=notifications,request=batch('00017')
 expect((await post(request)).status).toBe(200);await expect.poll(()=>notifications,{interval:10,timeout:2000}).toBeGreaterThan(before)
 expect((await snapshot()).present).toBe(1)
 await post(request);expect((await snapshot()).present).toBe(1)
})
it('pushes again when missing employee metadata is committed, without inventing a second scan',async()=>{
 const before=notifications;expect((await post(batch('00999'))).status).toBe(200)
 await expect.poll(()=>notifications,{interval:10,timeout:2000}).toBeGreaterThanOrEqual(before+2)
 expect(await snapshot()).toMatchObject({present:2,unmatchedScans:0})
 expect((await server.db.one<{count:string}>('SELECT count(*) FROM terminal_scans'))?.count).toBe('2')
})
it('keeps rolled-back changes private and requires authentication for the event stream',async()=>{
 const before=notifications;await owner.query('BEGIN');await owner.query("UPDATE workspace_employee_profiles SET nickname='rollback fixture'");await owner.query('ROLLBACK')
 await new Promise(resolve=>setTimeout(resolve,100));expect(notifications).toBe(before)
 const denied=await fetch(server.url+'/api/v1/workforce/presence/events',{headers:{'X-Client-Version':'0.6.72'}});expect(denied.status).toBe(401)
})
it('pushes checkout and OT changes into Home and the authorized attendance API from stored scans only',async()=>{
 const insert=async(time:string)=>owner.query(`INSERT INTO terminal_scans(terminal_id,device_user_id,scanned_at,fingerprint,device_ip,device_port)
  VALUES('tcf','00017',$1::text::timestamptz,repeat(md5($1::text),2),'192.168.1.163',4370)`,[day()+'T'+time+'+07:00'])
 let before=notifications;await insert('17:30:00')
 await expect.poll(()=>notifications,{interval:10,timeout:2000}).toBeGreaterThan(before)
 let result=(await server.call('/workforce/presence',{token:'t-admin'})).body.data
 expect(result).toMatchObject({present:1,departures:[{employeeId:'admin-fixture',overtimeSeconds:0}]})
 before=notifications;await insert('19:15:00')
 await expect.poll(()=>notifications,{interval:10,timeout:2000}).toBeGreaterThan(before)
 result=(await server.call('/workforce/presence',{token:'t-admin'})).body.data
 expect(result).toMatchObject({present:1,departures:[{employeeId:'admin-fixture',overtimeSeconds:4500}]})
 const path='/workforce/attendance?startDate='+day()+'&endDate='+day()+'&employeeId=admin-fixture'
 expect((await server.call(path)).status).toBe(401)
 expect((await server.call(path,{token:'t-admin'})).body.data).toMatchObject({employees:[{scanPolicy:'tcf-1730-1800',daily:{[day()]:{clockIn:'08:00:00',clockOut:'19:15:00',overtimeSeconds:4500,status:'checked_out'}},summary:{overtimeSeconds:4500}}]})
 expect((await server.call('/workforce/member-status',{token:'t-admin'})).body.data).toMatchObject({leaveAvailable:false,members:expect.arrayContaining([{employeeId:'admin-fixture',presenceStatus:'offline',attendanceStatus:'checked-out'}])})
})
it('resets at Bangkok midnight while preserving a missed checkout and all raw history, even with the collector offline',async()=>{
 const previousDay=day(),next=new Date(Date.parse(previousDay+'T00:00:00+07:00')+86400000)
 const count=await server.db.one<{count:string}>('SELECT count(*) FROM terminal_scans')
 await owner.query('UPDATE attendance_collectors SET ready=false')
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(next)
 try{
  expect((await server.call('/workforce/presence',{token:'t-admin'})).body.data).toMatchObject({workDate:day(),present:0,arrivals:[],departures:[],status:'stale'})
  const path='/workforce/attendance?startDate='+previousDay+'&endDate='+previousDay+'&employeeId=new-fixture'
  expect((await server.call(path,{token:'t-admin'})).body.data).toMatchObject({employees:[{daily:{[previousDay]:{clockOut:null,overtimeSeconds:0,flags:{missingClockOut:true}}}}]})
  expect(await server.db.one('SELECT count(*) FROM terminal_scans')).toEqual(count)
 }finally{vi.useRealTimers()}
})

it('persists an audited overnight choice, pushes a refresh and links a 05:00 scan without a new-day arrival',async()=>{
 const workDate=day(),early=new Date(Date.parse(workDate+'T00:00:00+07:00')+29*3600000).toISOString()
 await owner.query(`INSERT INTO terminal_scans(terminal_id,device_user_id,scanned_at,fingerprint,device_ip,device_port)
  VALUES('tcf','00999',$1::text::timestamptz,repeat(md5($1::text),2),'192.168.1.163',4370)`,[early])
 const raw=await owner.query('SELECT * FROM terminal_scans ORDER BY id')
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(early))
 try{
  let summary=(await server.call('/workforce/presence',{token:'t-admin'})).body.data
  expect(summary).toMatchObject({present:0,arrivals:[],pendingReviews:[{employeeId:'new-fixture'}]})
  const body={employeeId:'new-fixture',workDate,enabled:true,revision:0},before=notifications
  expect((await server.call('/workforce/attendance/overnight',{method:'PUT',token:'t-admin',body})).body.data).toEqual({revision:1})
  await expect.poll(()=>notifications,{interval:10,timeout:2000}).toBeGreaterThan(before)
  expect((await server.call('/workforce/attendance/overnight',{method:'PUT',token:'t-admin',body})).status).toBe(409)
  summary=(await server.call('/workforce/presence',{token:'t-admin'})).body.data
  expect(summary).toMatchObject({present:0,arrivals:[],departures:[],pendingReviews:[]})
  const report=(await server.call('/workforce/attendance?startDate='+workDate+'&endDate='+day()+'&employeeId=new-fixture',{token:'t-admin'})).body.data
  expect(report).toMatchObject({employees:[{canEditAttendance:true,overnightOptions:{[workDate]:{enabled:true,revision:1}},daily:{[workDate]:{clockOut:'05:00:00',clockOutDate:day(),overtimeSeconds:39600,status:'checked_out'},[day()]:{clockIn:null,status:'overnight_checkout'}},summary:{daysWorked:1,overtimeSeconds:39600}}]})
  const audit=await owner.query("SELECT a.user_id,u.tcg_user_id,a.after FROM audit_logs a JOIN users u ON u.id=a.user_id WHERE a.entity='attendance_overnight_options'")
  expect(audit.rows).toEqual([expect.objectContaining({tcg_user_id:'admin-fixture',after:expect.objectContaining({enabled:true})})])
  expect((await owner.query('SELECT * FROM terminal_scans ORDER BY id')).rows).toEqual(raw.rows)
 }finally{vi.useRealTimers()}
})

it('resolves and resets early scans through the API, updating Home without changing raw timestamps',async()=>{
 const workDate=day(),early=new Date(Date.parse(workDate+'T00:00:00+07:00')+29*3600000).toISOString()
 const raw=(await owner.query('SELECT * FROM terminal_scans ORDER BY id')).rows
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(early))
 try{
  const path='/workforce/attendance/review',body={employeeId:'new-fixture',scannedAt:early,decision:'clock_in',revision:0}
  const before=notifications
  expect((await server.call(path,{method:'PUT',token:'t-admin',body})).body.data).toEqual({revision:1})
  await expect.poll(()=>notifications,{interval:10,timeout:2000}).toBeGreaterThan(before)
  expect((await snapshot()).present).toBe(1)
  expect((await server.call(path,{method:'PUT',token:'t-admin',body:{...body,decision:'previous_day_out',revision:1}})).body.data).toEqual({revision:2})
  expect((await snapshot()).present).toBe(0)
  expect((await server.call('/workforce/attendance/overnight',{method:'PUT',token:'t-admin',body:{employeeId:'new-fixture',workDate,enabled:false,revision:1}})).body.data).toEqual({revision:2})
  expect((await server.call(path,{method:'PUT',token:'t-admin',body:{...body,decision:'auto',revision:2}})).body.data).toEqual({revision:3})
  expect((await server.call('/workforce/presence',{token:'t-admin'})).body.data).toMatchObject({present:0,pendingReviews:[{employeeId:'new-fixture'}]})
  expect((await owner.query('SELECT * FROM terminal_scans ORDER BY id')).rows).toEqual(raw)
 }finally{vi.useRealTimers()}
})

it('rejects unauthenticated, view-only, invalid and foreign-company writes and requires the Local writer',async()=>{
 const path='/workforce/attendance/overnight',body={employeeId:'admin-fixture',workDate:day(),enabled:true,revision:0}
 expect((await server.call(path,{method:'PUT',body})).status).toBe(401)
 await owner.query("UPDATE department_program_access SET level='view' WHERE module_id='time-attendance' AND department='it'")
 expect((await server.call(path,{method:'PUT',token:'t-admin',body})).status).toBe(403)
 await owner.query("UPDATE department_program_access SET level='manage' WHERE module_id='time-attendance' AND department='it'")
 expect((await server.call(path,{method:'PUT',token:'t-admin',body:{...body,workDate:'2026-02-30'}})).status).toBe(400)
 expect((await server.call(path,{method:'PUT',token:'t-admin',body:{...body,employeeId:'not-visible'}})).status).toBe(403)
 await owner.query("UPDATE workspace_employee_profiles SET external_entity_id='entity_iapf' WHERE external_id='admin-fixture'")
 expect((await server.call(path,{method:'PUT',token:'t-admin',body})).status).toBe(403)
 await owner.query("UPDATE workspace_employee_profiles SET external_entity_id='entity_tcf' WHERE external_id='admin-fixture'")
 expect((await server.call('/workforce/attendance/review',{method:'PUT',token:'t-admin',body:{employeeId:'admin-fixture',scannedAt:day()+'T05:42:00+07:00',decision:'clock_in',revision:0}})).status).toBe(400)
 const other=await startServer({WORKFORCE_ENABLED:'false'})
 try{other.directory.set([person({tcgUserId:'admin-fixture',employeeCode:'TH5002',department:'IT Department'})]);expect((await other.call(path,{method:'PUT',token:'t-admin',body})).status).toBe(403)}finally{await other.close()}
})

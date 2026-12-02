import {afterAll,beforeAll,it,expect} from 'vitest'
import {randomUUID} from 'node:crypto'
import {freshDatabase,OWNER_URL} from '../support/db.ts'
import {startServer,person,type TestServer} from '../support/server.ts'

let server:TestServer
const operator=person({tcgUserId:'u-admin',employeeCode:'TH5002',department:'IT Department'})
const original=person({tcgUserId:'u-original',employeeCode:'TH7001',displayName:'Original employee'})
const conflicting=person({tcgUserId:'u-replacement',employeeCode:'TH7001',displayName:'Conflicting roster employee'})
beforeAll(async()=>{
 if(!new URL(OWNER_URL()).pathname.endsWith('_test'))throw Error('Dedicated test database required')
 await freshDatabase();server=await startServer({WORKFORCE_ENABLED:'false'})
 server.directory.set([operator,original])
 expect((await server.call('/auth/me',{token:'t-admin'})).status).toBe(200)
 await server.db.transaction({userId:null},async client=>{
  await client.query("UPDATE program_catalog SET scope='public' WHERE module_id='time-attendance'")
  await client.query("UPDATE department_program_access SET level='manage' WHERE module_id='time-attendance' AND department='it'")
 })
})
afterAll(async()=>server?.close())

it('accepts the first collector heartbeat after a fresh verification even when another roster identity conflicts',async()=>{
 server.directory.set([operator,conflicting])
 const now=new Date().toISOString()
 const result=await server.call('/scanner-attendance/collector/heartbeat',{method:'POST',token:'t-admin',body:{
  collectorId:randomUUID(),observedAt:now,caughtUpAt:now,pending:0,ready:true
 }})
 expect(result.status).toBe(200)
 expect(await server.db.query("SELECT tcg_user_id,display_name FROM users WHERE employee_code='TH7001'"))
  .toEqual([{tcg_user_id:'u-original',display_name:'Original employee'}])
 expect(await server.db.query("SELECT id FROM users WHERE tcg_user_id='u-replacement'")).toEqual([])
})
it('still reports conflicts on an explicitly requested directory refresh',async()=>{
 const result=await server.call('/directory/refresh',{method:'POST',token:'t-admin'})
 expect(result.status).toBe(409)
 expect(await server.db.query("SELECT id FROM users WHERE tcg_user_id='u-replacement'")).toEqual([])
})
it('does not let a conflicting signed-in identity take over an existing employee code or roles',async()=>{
 server.directory.set([operator,conflicting],conflicting.tcgUserId)
 expect((await server.call('/auth/me',{token:'t-replacement'})).status).toBe(409)
 expect(await server.db.query("SELECT id FROM users WHERE tcg_user_id='u-replacement'")).toEqual([])
})
it('continues to reject revoked and inactive sign-ins',async()=>{
 server.directory.reject('revoked','unauthorized')
 expect((await server.call('/auth/me',{token:'revoked'})).status).toBe(401)
 server.directory.set([{...operator,isActive:false},conflicting])
 expect((await server.call('/auth/me',{token:'t-admin'})).status).toBe(403)
})

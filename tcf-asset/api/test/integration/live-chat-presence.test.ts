import {beforeAll,afterAll,it,expect} from 'vitest'
import {randomUUID} from 'node:crypto'
import {freshDatabase} from '../support/db.ts'
import {startServer,person,type TestServer} from '../support/server.ts'
let server:TestServer
const read=(token='t-bob')=>server.call('/chat/presence',{token})
const touch=(sessionId:string,token='t-bob')=>server.call('/chat/presence/sessions',{token,method:'POST',body:{sessionId}})
const close=(id:string,token='t-bob')=>server.call('/chat/presence/sessions/'+id,{token,method:'DELETE'})
beforeAll(async()=>{
 await freshDatabase();server=await startServer({WORKFORCE_ENABLED:'false'})
 server.directory.set([person({tcgUserId:'alice',employeeCode:'LIVE-A',department:'IT Department'}),person({tcgUserId:'bob',employeeCode:'LIVE-B',department:'HR Department'})])
 for(const token of ['t-alice','t-bob'])await server.call('/auth/me',{token})
})
afterAll(async()=>{await server?.close()})
it('stored Online preferences and signing in alone never imply a running app',async()=>{
 expect((await read()).body.data).toEqual({status:'offline',preference:'online'})
 await server.call('/chat/presence',{token:'t-bob',method:'PUT',body:{status:'online'}})
 expect((await read()).body.data).toMatchObject({status:'offline'})
 const people=(await server.call('/workforce/member-status',{token:'t-alice'})).body.data as {members:Array<{presenceStatus:string}>}
 expect(people.members.every(row=>row.presenceStatus==='offline')).toBe(true)
})
it('a live lease enables Online, preserves Busy/Offline, and closing it switches the light off',async()=>{
 const id=randomUUID();expect((await touch(id)).body.data).toMatchObject({status:'online'})
 for(const preference of ['busy','offline','online'])expect((await server.call('/chat/presence',{token:'t-bob',method:'PUT',body:{status:preference}})).body.data).toMatchObject({status:preference,preference})
 const people=(await server.call('/workforce/member-status',{token:'t-alice'})).body.data as {members:Array<{employeeId:string;presenceStatus:string}>}
 expect(people.members.find(row=>row.employeeId==='bob')?.presenceStatus).toBe('online')
 expect(people.members.find(row=>row.employeeId==='alice')?.presenceStatus).toBe('offline')
 expect((await close(id)).body.data).toMatchObject({status:'offline',preference:'online'})
})
it('one device signing out leaves another device online; delayed heartbeats cannot revive closed sessions',async()=>{
 const first=randomUUID(),second=randomUUID();await touch(first);await touch(second)
 expect((await close(first)).body.data).toMatchObject({status:'online'})
 await close(second);await touch(first);expect((await read()).body.data).toMatchObject({status:'offline'})
 const neverStarted=randomUUID();await close(neverStarted);await touch(neverStarted);expect((await read()).body.data).toMatchObject({status:'offline'})
})
it('lost connections expire using server time and a recovered heartbeat restores the session',async()=>{
 const id=randomUUID();await touch(id)
 await server.db.transaction({userId:null},client=>client.query("UPDATE chat_presence_sessions SET last_seen_at=now()-interval '46 seconds' WHERE session_id=$1",[id]))
 expect((await read()).body.data).toMatchObject({status:'offline'})
 expect((await touch(id)).body.data).toMatchObject({status:'online'});await close(id)
})
it('a client cannot set or close another user presence and cannot supply its own timestamp',async()=>{
 const id=randomUUID();await touch(id)
 await close(id,'t-alice');expect((await read()).body.data).toMatchObject({status:'online'})
 expect((await server.call('/chat/presence/sessions',{token:'t-alice',method:'POST',body:{sessionId:id,userId:2,lastSeenAt:'2099-01-01'}})).status).toBe(400)
 expect((await server.call('/chat/presence/sessions',{method:'POST',body:{sessionId:id}})).status).toBe(401)
 await close(id)
})

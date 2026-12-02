import { randomUUID } from 'node:crypto'
import { afterAll,beforeAll,describe,expect,it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person,startServer,type TestServer } from '../support/server.ts'

let server:TestServer,id:number
const submission={requestId:randomUUID(),subject:'Printer cannot print',details:'The office printer is unreachable from my workstation.',category:'PRINTER',priority:'NORMAL'}
const post=(path:string,body:unknown,token='t-case-alice')=>server.call(path,{token,method:'POST',body})
const read=(token='t-case-alice')=>server.call(`/it-issues/${id}`,{token})
type Detail={canManage:boolean;issue:{id:number;rowVersion:number;status:string;priority:string};events:Array<{id:number;kind:string;body:string;fromStatus:string;toStatus:string;actorName:string}>;hasMoreEvents:boolean}
const data=<T>(response:Awaited<ReturnType<TestServer['call']>>):T=>response.body.data as T
beforeAll(async()=>{
  await freshDatabase();server=await startServer()
  server.directory.set([
    person({tcgUserId:'u-case-alice',displayName:'Alice Reporter',department:'HR Department'}),
    person({tcgUserId:'u-case-bob',displayName:'Bob Reporter',department:'Accounts Department'}),
    person({tcgUserId:'u-case-it',displayName:'IT Support',department:'IT Department'}),
    person({tcgUserId:'u-case-admin',employeeCode:'TH5002',department:'HR Department'})
  ])
})
afterAll(async()=>{await server?.close()})
describe('IT Issue Case Report',()=>{
  it('requires sign-in, validates input and records one case for duplicate submissions',async()=>{
    expect((await server.call('/it-issues')).status).toBe(401)
    for(const patch of [{subject:' '},{details:''},{priority:'INVALID'},{createdBy:999}])expect((await post('/it-issues',{...submission,...patch})).status).toBe(400)
    const results=await Promise.all([post('/it-issues',submission),post('/it-issues',submission)])
    expect(results.map(r=>r.status)).toEqual([200,200]);id=data<{id:number}>(results[0]!).id
    expect(data<{id:number}>(results[1]!).id).toBe(id)
    expect((await server.db.query(`SELECT id FROM it_issue_cases`)).length).toBe(1)
    expect(data<Detail>(await read()).events).toHaveLength(1)
    expect((await post('/it-issues',{...submission,subject:'A different request'})).status).toBe(409)
  })
  it('keeps the case and history private to its reporter and verified IT, including against SYS_ADMIN/5002',async()=>{
    for(const token of ['t-case-bob','t-case-admin']){
      const board=data<{issues:unknown[];canManage:boolean;total:number}>(await server.call('/it-issues',{token}))
      expect(board).toMatchObject({issues:[],canManage:false,total:0})
      expect((await read(token)).status).toBe(404)
      expect((await post(`/it-issues/${id}/comments`,{requestId:randomUUID(),body:'Not my case'},token)).status).toBe(404)
      expect((await server.call(`/it-issues/${id}`,{token,method:'PUT',body:{rowVersion:1,status:'CLOSED',priority:'URGENT',note:'Override'}})).status).toBe(403)
    }
    expect(data<Detail>(await read('t-case-it'))).toMatchObject({canManage:true,issue:{id,status:'OPEN'}})
    expect(data<{canManage:boolean}>(await server.call('/it-issues',{token:'t-case-it'})).canManage).toBe(true)
  })
  it('appends comments once and never accepts replacement content for the same comment request',async()=>{
    const body={requestId:randomUUID(),body:'The printer is powered on.'}
    const results=await Promise.all([post(`/it-issues/${id}/comments`,body),post(`/it-issues/${id}/comments`,body)])
    expect(results.map(r=>r.status)).toEqual([200,200])
    expect((await post(`/it-issues/${id}/comments`,{...body,body:'Replacement comment'})).status).toBe(409)
    const detail=data<Detail>(await read())
    expect(detail.events.filter(e=>e.kind==='COMMENT')).toHaveLength(1)
    expect(detail.events.at(-1)).toMatchObject({body:body.body,actorName:'Alice Reporter'})
    await expect(server.db.transaction({userId:null},client=>client.query(`UPDATE it_issue_events SET body='Changed' WHERE issue_id=$1`,[id]))).rejects.toThrow()
    await expect(server.db.transaction({userId:null},client=>client.query(`DELETE FROM it_issue_events WHERE issue_id=$1`,[id]))).rejects.toThrow()
  })
  it('lets only IT triage, protects concurrent edits and requires a resolution before closing',async()=>{
    const current=data<Detail>(await read())
    const update={rowVersion:current.issue.rowVersion,status:'IN_PROGRESS',priority:'HIGH',note:'Checking the network connection.'}
    expect((await server.call(`/it-issues/${id}`,{token:'t-case-alice',method:'PUT',body:update})).status).toBe(403)
    const saved=await server.call(`/it-issues/${id}`,{token:'t-case-it',method:'PUT',body:update})
    expect(saved.status).toBe(200)
    expect((await server.call(`/it-issues/${id}`,{token:'t-case-it',method:'PUT',body:update})).status).toBe(409)
    // Replaying the original creation must still work after IT changes priority.
    expect(data<{id:number}>(await post('/it-issues',submission)).id).toBe(id)
    const rowVersion=data<{rowVersion:number}>(saved).rowVersion
    expect((await server.call(`/it-issues/${id}`,{token:'t-case-it',method:'PUT',body:{rowVersion,status:'RESOLVED',priority:'HIGH',note:''}})).status).toBe(400)
    expect((await server.call(`/it-issues/${id}`,{token:'t-case-it',method:'PUT',body:{rowVersion,status:'RESOLVED',priority:'HIGH',note:'Restored the printer network connection.'}})).status).toBe(200)
    const resolved=data<Detail>(await read())
    expect(resolved.issue).toMatchObject({status:'RESOLVED',priority:'HIGH'})
    expect(resolved.events.at(-1)).toMatchObject({kind:'UPDATED',fromStatus:'IN_PROGRESS',toStatus:'RESOLVED',body:'Restored the printer network connection.',actorName:'IT Support'})
    expect(data<{total:number}>(await server.call('/it-issues?status=RESOLVED&q=Printer',{token:'t-case-alice'})).total).toBe(1)
    expect(data<{total:number}>(await server.call('/it-issues?status=OPEN',{token:'t-case-alice'})).total).toBe(0)
  })
  it('pages history without leaking other cases and enforces App control at every endpoint',async()=>{
    const actor=(await server.db.one<{id:string}>(`SELECT id FROM users WHERE tcg_user_id='u-case-it'`))!
    await server.db.transaction({userId:Number(actor.id)},async client=>{
      await client.query(`INSERT INTO it_issue_events(issue_id,actor_id,kind,body) SELECT $1,$2,'COMMENT','History '||n FROM generate_series(1,105) n`,[id,actor.id])
    })
    const latest=data<Detail>(await read())
    expect(latest.events).toHaveLength(100);expect(latest.hasMoreEvents).toBe(true)
    const earlier=data<Detail>(await server.call(`/it-issues/${id}?beforeEventId=${latest.events[0]!.id}`,{token:'t-case-alice'}))
    expect(earlier.hasMoreEvents).toBe(false)
    expect(earlier.events.at(-1)!.id).toBeLessThan(latest.events[0]!.id)
    await server.call('/app-control/it-issue-report',{token:'t-case-it',method:'PUT',body:{enabled:false}})
    expect((await server.call('/it-issues',{token:'t-case-alice'})).status).toBe(403)
    expect((await read('t-case-it')).status).toBe(403)
    expect((await post('/it-issues',{...submission,requestId:randomUUID()})).status).toBe(403)
    expect((await post(`/it-issues/${id}/comments`,{requestId:randomUUID(),body:'Hidden'})).status).toBe(403)
  })
})

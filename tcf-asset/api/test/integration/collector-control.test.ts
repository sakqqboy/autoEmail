import { randomUUID,randomBytes,generateKeyPairSync } from 'node:crypto'
import {beforeAll,afterAll,beforeEach,it,expect,vi} from 'vitest'
import {freshDatabase,APP_URL,OWNER_URL} from '../support/db.ts'
import {person,startServer,type TestServer} from '../support/server.ts'
let server:TestServer,token:string,collectorId:string,generation:string,key:string
const keys=generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}})
const io=vi.fn(async()=>{throw Error('No device I/O permitted in this fixture')})
const base='/network-monitor-control'
async function call(path:string,body?:unknown,credential=key,auth=token){
 const response=await fetch(server.url+'/api/v1'+base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json',...(credential?{'X-Collector-Control-Key':credential}:{})},body:body===undefined?undefined:JSON.stringify(body)})
 return {status:response.status,body:await response.json() as any}
}
const heartbeat=(extras={})=>({collectorId,generation,version:'1.7.0',ready:true,completedCommandId:null,...extras})
const request=()=>({collectorId,commandId:randomUUID(),expectedGeneration:generation,expiresAt:new Date(Date.now()+55000).toISOString(),sealedPassword:{key:'YWJj',nonce:'YWJj',tag:'YWJj',data:'ZW5jcnlwdGVk'}})
async function enroll(){return call('/enroll',{collectorId,generation,hostname:'OFFICE-FIXTURE',version:'1.7.0',restartPublicKey:keys.publicKey})}
beforeAll(async()=>{
 for(const value of [APP_URL(),OWNER_URL()]){const u=new URL(value);if(u.hostname!=='127.0.0.1'||!u.pathname.endsWith('_test'))throw Error('Isolated loopback test database required')}
 await freshDatabase();server=await startServer({NETWORK_MONITOR_ENABLED:'false',WORKFORCE_ENABLED:'false'},{terminalScannerReader:io,networkMonitorDependencies:{probe:io,routeReady:io,printer:io,discover:io,hpeFetch:io,connectionResolver:io,serverReaderTransport:io,officeTelemetryFetch:io}})
})
beforeEach(async()=>{
 const suffix=randomUUID();token='t-control-'+suffix;collectorId=randomUUID();generation=randomUUID();key=randomBytes(32).toString('base64url')
 server.directory.set([person({tcgUserId:'u-control-'+suffix,employeeCode:'9'+suffix.slice(0,7),department:'IT Department'}),person({tcgUserId:'u-control-hr',department:'HR Department',employeeCode:'FIXTURE-HR'})])
 expect((await server.call('/auth/me',{token})).status).toBe(200)
 expect((await enroll()).status).toBe(200)
 expect((await call('/heartbeat',heartbeat())).status).toBe(200)
})
afterAll(async()=>{await server?.close()})
it('requires current IT Full access and rejects plaintext passwords or arbitrary commands',async()=>{
 expect((await call('',undefined,'','t-control-hr')).status).toBe(403)
 expect((await call('/restart',{...request(),password:'must-not-be-accepted'})).status).toBe(400)
 expect((await call('/restart',{...request(),action:'reboot-windows'})).status).toBe(400)
 expect((await call('/heartbeat',heartbeat(),randomBytes(32).toString('base64url'))).status).toBe(403)
 expect((await call('/heartbeat',heartbeat(),'' )).status).toBe(400)
 expect(io).not.toHaveBeenCalled()
})
it('rejects a non-IT department even when it has Full Network Monitor access',async()=>{
 const hr='t-control-hr'
 await server.db.transaction({userId:null},async c=>{
  await c.query("UPDATE program_catalog SET scope='public' WHERE module_id='network-monitor'")
  await c.query("UPDATE department_program_access SET level='manage' WHERE department='hr' AND module_id='network-monitor'")
 })
 try {
  const grants=await server.call('/app-control',{token:hr})
  expect(grants.body.data).toMatchObject({department:'hr',access:{'network-monitor':'manage'}})
  expect((await call('',undefined,'',hr)).status).toBe(403)
  expect((await call('/restart',request(),'',hr)).status).toBe(403)
 } finally {
  await server.db.transaction({userId:null},async c=>{
   await c.query("UPDATE department_program_access SET level='none' WHERE department='hr' AND module_id='network-monitor'")
   await c.query("UPDATE program_catalog SET scope='department' WHERE module_id='network-monitor'")
  })
 }
})
it('binds collector credential to its owner and does not permit replacing an enrolled identity',async()=>{
 expect((await enroll()).status).toBe(200)
 const prior=key;key=randomBytes(32).toString('base64url');expect((await enroll()).status).toBe(403);key=prior
 server.directory.set([person({tcgUserId:'u-different-it',employeeCode:'OTHER-IT',department:'IT Department'})])
 expect((await call('/heartbeat',heartbeat(),key,'t-different-it')).status).toBe(403)
})
it('queues only encrypted confirmation; acceptance and a new ready generation are separate states',async()=>{
 expect((await call('/heartbeat',heartbeat())).status).toBe(200)
 const input=request(),created=await call('/restart',input);expect(created.status,JSON.stringify(created.body)).toBe(200);expect(created.body.data.state).toBe('queued');expect(created.body.data.sealedPassword).toBeUndefined()
 const listed=(await call('')).body.data.collectors.find((row:{id:string})=>row.id===collectorId)
 expect(listed.activeCommand).toMatchObject({id:input.commandId,state:'queued'})
 expect(listed.activeCommand.sealedPassword).toBeUndefined();expect(listed.credential_hash).toBeUndefined()
 const before=await call('/heartbeat',heartbeat());expect(before.body.data.command.id).toBe(input.commandId)
 expect((await call('/accept',{collectorId,commandId:input.commandId,generation:randomUUID()})).status).toBe(409)
 expect((await call('/accept',{collectorId,commandId:input.commandId,generation})).body.data.state).toBe('accepted')
 expect((await call('/accept',{collectorId,commandId:input.commandId,generation})).status).toBe(200)
 expect((await server.db.one('SELECT sealed_password FROM network_collector_commands WHERE id=$1',[input.commandId]))?.sealed_password).toBeNull()
 await call('/heartbeat',heartbeat({completedCommandId:input.commandId}));expect((await call('/commands/'+input.commandId)).body.data.state).toBe('accepted')
 const next=randomUUID();await call('/heartbeat',heartbeat({generation:next,ready:false,completedCommandId:input.commandId}));expect((await call('/commands/'+input.commandId)).body.data.state).toBe('accepted')
 await call('/heartbeat',heartbeat({generation:next,ready:true,completedCommandId:input.commandId}));const done=await call('/commands/'+input.commandId);expect(done.body.data.state).toBe('completed');expect(done.body.data.completedGeneration).toBe(next)
 expect((await call('/accept',{collectorId,commandId:input.commandId,generation:next})).status).toBe(409)
})
it('offline commands expire, are erased, and never execute after a delayed heartbeat',async()=>{
 const input=request();expect((await call('/restart',input)).status).toBe(200)
 await server.db.transaction({userId:null},c=>c.query("UPDATE network_collector_commands SET requested_at=now()-interval '2 minutes',expires_at=now()-interval '1 minute' WHERE id=$1",[input.commandId]))
 expect((await call('/heartbeat',heartbeat())).body.data.command).toBeNull()
 expect((await call('/commands/'+input.commandId)).body.data.state).toBe('expired')
 expect((await server.db.one('SELECT sealed_password FROM network_collector_commands WHERE id=$1',[input.commandId]))?.sealed_password).toBeNull()
 expect((await call('/accept',{collectorId,commandId:input.commandId,generation})).status).toBe(409)
})
it('rejects expired submissions and rate limits a double click before any second command',async()=>{
 expect((await call('/restart',{...request(),expiresAt:new Date(Date.now()-1).toISOString()})).status).toBe(400)
 const input=request(),results=await Promise.all([call('/restart',input),call('/restart',input)])
 expect(results.map(r=>r.status).sort()).toEqual([200,429]);expect((await server.db.query('SELECT id FROM network_collector_commands WHERE collector_id=$1',[collectorId])).length).toBe(1)
})
it('password refusal keeps the collector generation and creates a secret-free audit',async()=>{
 const input=request();await call('/restart',input);await call('/heartbeat',heartbeat())
 expect((await call('/reject',{collectorId,commandId:input.commandId,generation})).status).toBe(200)
 expect((await call('/commands/'+input.commandId)).body.data.state).toBe('failed')
 expect((await server.db.one('SELECT generation FROM network_collector_control WHERE id=$1',[collectorId]))?.generation).toBe(generation)
 const row=await server.db.one('SELECT sealed_password FROM network_collector_commands WHERE id=$1',[input.commandId]);expect(row?.sealed_password).toBeNull()
 expect((await call('/heartbeat',heartbeat())).body.data.command).toBeNull()
})
it('a newly revoked program grant prevents control despite a cached valid session',async()=>{
 await server.db.transaction({userId:null},c=>c.query("UPDATE department_program_access SET level='view' WHERE department='it' AND module_id='network-monitor'"))
 expect((await call('/restart',request())).status).toBe(403);expect((await call('/heartbeat',heartbeat())).status).toBe(403)
 await server.db.transaction({userId:null},c=>c.query("UPDATE department_program_access SET level='manage' WHERE department='it' AND module_id='network-monitor'"))
})

it('changes the collector owner only after the current agent accepts an encrypted credential command',async()=>{
 const replacement='t-collector-replacement'
 server.directory.set([
  person({tcgUserId:token.replace(/^t-/,'u-'),employeeCode:'9'+token.slice('t-control-'.length,'t-control-'.length+7),department:'IT Department'}),
  person({tcgUserId:'u-collector-replacement',employeeCode:'FIXTURE-REPLACEMENT',department:'IT Department'}),
  person({tcgUserId:'u-control-hr',department:'HR Department',employeeCode:'FIXTURE-HR'})
 ])
 const input=request(), ids={collectorId,generation,commandId:input.commandId}
 await call('/heartbeat',heartbeat({version:'1.8.0'}))
 expect((await call('/credentials',input,'','t-control-hr')).status).toBe(403)
 const queued=await call('/credentials',input)
 expect(queued.body.data).toMatchObject({id:input.commandId,kind:'credentials',state:'queued'})
 expect(queued.body.data.sealedPassword).toBeUndefined()
 expect((await call('/credential-complete',ids,key,replacement)).status).toBe(409)
 expect((await call('/heartbeat',heartbeat())).body.data.command).toBeNull()
 expect((await call('/heartbeat',heartbeat({version:'1.8.0'}))).body.data.command.sealedPassword).toEqual(input.sealedPassword)
 expect((await call('/accept',ids,key,replacement)).status).toBe(403)
 expect((await call('/accept',ids)).body.data).toMatchObject({kind:'credentials',state:'accepted'})
 const next=randomUUID()
 await call('/heartbeat',heartbeat({version:'1.8.0',generation:next,completedCommandId:input.commandId}))
 expect((await call('/commands/'+input.commandId)).body.data.state).toBe('accepted')
 await call('/heartbeat',heartbeat({version:'1.8.0'}))
 expect((await call('/credential-complete',ids,randomBytes(32).toString('base64url'),replacement)).status).toBe(403)
 const applied=await call('/credential-complete',ids,key,replacement)
 expect(applied.body.data).toMatchObject({state:'completed',completedGeneration:generation})
 expect((await call('/credential-complete',ids,key,replacement)).body.data).toEqual(applied.body.data)
 expect((await call('/heartbeat',heartbeat())).status).toBe(403)
 expect((await call('/heartbeat',heartbeat({version:'1.8.0'}),key,replacement)).status).toBe(200)
})

it('does not deliver credential changes to an older Data Service',async()=>{
 const input=request()
 expect((await call('/credentials',input)).status).toBe(409)
 expect((await call('/commands/'+input.commandId)).status).toBe(404)
})

it.each(['offline','not ready','changed generation'])('refuses the restart when the selected collector is %s',async state=>{
 if(state==='offline')await server.db.transaction({userId:null},c=>c.query("UPDATE network_collector_control SET last_seen_at=now()-interval '1 minute' WHERE id=$1",[collectorId]))
 else if(state==='not ready')await call('/heartbeat',heartbeat({ready:false}))
 else await call('/heartbeat',heartbeat({generation:randomUUID()}))
 const input=request()
 expect((await call('/restart',input)).status).toBe(409)
 expect((await call('/commands/'+input.commandId)).status).toBe(404)
})

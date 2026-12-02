/** Installed desktop + real API/TEST PostgreSQL. Only terminal hardware is injected. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { freshDatabase } from '../test/support/db.ts'
import { person,startServer } from '../test/support/server.ts'

for(const key of ['TEST_DATABASE_URL','TEST_DATABASE_URL_MIGRATE']){
 const target=new URL(process.env[key]??'')
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(target.hostname)&&target.port==='5440'&&target.pathname==='/tcf_asset_test','This smoke can reset only the explicit localhost:5440/tcf_asset_test database.')
}
await freshDatabase()
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'}).format(new Date())
const yesterday=new Date(Date.parse(today+'T12:00:00Z')-86400000).toISOString().slice(0,10)
const rows=[
 {deviceUserId:'00017',recordTime:`${today}T08:15:00+07:00`,status:1,punch:0},
 {deviceUserId:'00017',recordTime:`${today}T08:15:00+07:00`,status:1,punch:0},
 {deviceUserId:'00017',recordTime:`${today}T17:05:00+07:00`,status:1,punch:1},
 {deviceUserId:'88',recordTime:`${today}T08:25:00+07:00`},
 {deviceUserId:'00123',recordTime:`${today}T09:00:00+07:00`,status:15,punch:0}
]
let failed=false,readCalls=0
const terminalIds:string[]=[]
// The unrelated Home workforce endpoints use the existing native reader. Their
// fixture configuration is loopback/discard, so they cannot contact office devices.
const scannerIp='127.0.0.1',scannerPort=9
const iapfRows=[{deviceUserId:'00017',recordTime:'2026-10-16T17:37:56+07:00',status:3,punch:0}]
const fixtureRead=async(scanner:{id:string;privateIp:string;port:number})=>{
  terminalIds.push(scanner.id);readCalls++
  if(scanner.id==='iapf')return iapfRows
  assert.equal(scanner.id,'tcf');assert.equal(scanner.privateIp,scannerIp);assert.equal(scanner.port,scannerPort)
  if(failed)throw Error('Fixture private SDK failure; commKey=must-not-escape')
  return rows
}
const server=await startServer({WORKFORCE_ENABLED:'true',IAPF_FINGERPRINT_ENABLED:'true',NETWORK_MONITOR_ENABLED:'false',
 TCF_FINGERPRINT_IP:scannerIp,TCF_FINGERPRINT_PUBLIC_IP:scannerIp,TCF_FINGERPRINT_PORT:String(scannerPort),
 CONFIG_SECRET_KEY_FILE:join(mkdtempSync(join(tmpdir(),'tcf-attendance-smoke-')),'key')},{terminalScannerReader:fixtureRead})
server.config.workforce.readScanner=fixtureRead
server.directory.set([
 person({tcgUserId:'u-smoke-attendance',employeeCode:'TH9998',displayName:'Central HR Fixture',department:'HR Department'}),
 person({tcgUserId:'u-smoke-attendance-second',employeeCode:'TH9997',displayName:'Second HR Fixture',department:'HR Department'})
])
let proxy:ReturnType<typeof createServer>|undefined
try{
 for(const token of ['t-smoke-attendance','t-smoke-attendance-second'])assert.equal((await server.call('/auth/me',{token})).status,200)
 await server.db.transaction({userId:null},client=>client.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload)
  SELECT id,tcg_user_id,'Active','entity_tcf',jsonb_build_object('deviceUserId','00017') FROM users WHERE tcg_user_id='u-smoke-attendance'`))
 await server.db.transaction({userId:null},client=>client.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload)
  SELECT id,tcg_user_id,'Active','entity_iapf',jsonb_build_object('deviceUserId','00017') FROM users WHERE tcg_user_id='u-smoke-attendance-second'`))
 const settings=await server.call('/scanner-attendance/settings',{token:'t-smoke-attendance'})
 assert.equal(settings.status,200);assert.equal(readCalls,0,'Fixture must start without a pre-populated raw import')
 proxy=createServer(async(request,response)=>{
  try{
   const send=(value:unknown,status=200)=>{response.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify(value))}
   if(request.url==='/smoke/provider'&&request.method==='GET'){send({readCalls,terminalIds,today,yesterday,sourceRows:5,uniqueRows:4,scannerIp,scannerPort});return}
   if(request.url==='/smoke/history'&&request.method==='GET'){
    const history=await server.db.one(`SELECT count(*)::int AS "storedCount" FROM terminal_scans`)
    const sync=await server.db.one(`SELECT last_sync_at AS "lastSyncAt",status,downloaded,added,message FROM terminal_scan_sync WHERE terminal_id='tcf'`)
    send({...history,...sync});return
   }
   if(['/smoke/fail','/smoke/recover'].includes(request.url??'')&&request.method==='POST'){
    request.resume();failed=request.url==='/smoke/fail'
    await server.db.transaction({userId:null},client=>client.query(`UPDATE terminal_scan_sync SET last_attempt_at=now()-interval '61 seconds' WHERE terminal_id='tcf'`))
    send({failed});return
   }
   if(request.url==='/smoke/shared'&&request.method==='GET'){
    const result=await server.call('/scanner-attendance/terminals/tcf/scans',{token:'t-smoke-attendance-second'})
    assert.equal(result.status,200)
    const page=result.body.data as {total:number;records:Array<{id:number}>}
    send({storedCount:page.total,ids:page.records.map(row=>row.id),...page});return
   }
   if(request.url==='/api/auth/login'&&request.method==='POST'){
    const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk))
    const input=JSON.parse(Buffer.concat(chunks).toString('utf8'))as{username?:string;password?:string}
    if(!['ATTENDANCE','ATTENDANCE-SECOND'].includes(input.username??'')||input.password!=='local-smoke-only'){send({message:'Fixture credentials required'},401);return}
    const second=input.username==='ATTENDANCE-SECOND'
    send({token:second?'t-smoke-attendance-second':'t-smoke-attendance',user:{id:second?'u-smoke-attendance-second':'u-smoke-attendance',eid:second?'TH9997':'TH9998',
     name:second?'Second HR Fixture':'Central HR Fixture',role:'Staff',department:'HR',designation:'Staff',status:'Active',email:'fixture@example.invalid'}});return
   }
   if(request.url?.startsWith('/api/v1/')){
    const chunks:Buffer[]=[];for await(const chunk of request)chunks.push(Buffer.from(chunk))
    const headers=Object.fromEntries(Object.entries(request.headers).flatMap(([name,value])=>typeof value==='string'&&!['host','connection','content-length'].includes(name)?[[name,value]]:[]))
    const upstream=await fetch(server.url+request.url,{method:request.method!,headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})})
    response.writeHead(upstream.status,Object.fromEntries([...upstream.headers].filter(([key])=>!['transfer-encoding','content-encoding','content-length'].includes(key))))
    response.end(Buffer.from(await upstream.arrayBuffer()));return
   }
   response.writeHead(404).end()
  }catch{response.writeHead(500,{'Content-Type':'application/json'}).end(JSON.stringify({message:'Central Time Attendance fixture failed'}))}
 })
 await new Promise<void>(done=>proxy!.listen(0,'127.0.0.1',done))
 const url=`http://127.0.0.1:${(proxy.address()as{port:number}).port}`
 const env:NodeJS.ProcessEnv={...process.env,TCF_CONNECT_LOCAL_PROFILE:'1',TCG_WORKSPACE_API_URL:url,TCF_CONNECT_API_URL:url+'/api/v1',
  ATTENDANCE_SMOKE_URL:url,ATTENDANCE_SMOKE_IP:scannerIp,ATTENDANCE_SMOKE_PORT:String(scannerPort),ATTENDANCE_SMOKE_TODAY:today,ATTENDANCE_SMOKE_YESTERDAY:yesterday,
  TA_SMOKE_URL:url,TA_SMOKE_IP:scannerIp,TA_SMOKE_PORT:String(scannerPort),TA_SMOKE_TODAY:today,TA_SMOKE_EXPECTED_TODAY:'4'}
 delete env.ELECTRON_RUN_AS_NODE
 const child=spawn(resolve('../../app/node_modules/electron/dist/electron.exe'),[resolve('../../app/scripts/smoke-central-time-attendance.cjs')],{env,windowsHide:true,stdio:'inherit',cwd:resolve('../../app')})
 const result=await new Promise<number|null>((done,reject)=>{child.once('error',reject);child.once('exit',done)})
 process.exitCode=result??1
 assert.deepEqual([...new Set(terminalIds)].sort(),['iapf','tcf'],'Both configured offices use injected readers, never hardware during this smoke')
}finally{
 if(proxy)await new Promise<void>(done=>proxy!.close(()=>done()))
 await server.close()
}

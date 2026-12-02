import { randomUUID } from 'node:crypto'
import { beforeAll, afterAll, expect, it, vi } from 'vitest'
import { freshDatabase, APP_URL, OWNER_URL } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
let server:TestServer
const itPerson=person({tcgUserId:'u-viewer-it',department:'IT Department',employeeCode:'9001'})
const hrPerson=person({tcgUserId:'u-viewer-hr',department:'HR Department',employeeCode:'9002'})
const io=vi.fn(async()=>{throw Error('Unexpected device or provider I/O')})
const token='t-viewer-it'
async function fingerprint(){
  const result:Record<string,unknown>={}
  for(const table of ['users','audit_logs','role_assignments','network_devices','network_incidents','network_office_requests','network_office_collectors','network_office_batches','network_office_snapshots','network_office_server_telemetry']){
    result[table]=await server.db.query(`SELECT md5(coalesce(string_agg(row::text,'' ORDER BY row::text),'')) AS digest FROM (SELECT to_jsonb(t) AS row FROM ${table} t) x`)
  }
  return result
}
beforeAll(async()=>{
  for(const value of [APP_URL(),OWNER_URL()]){const u=new URL(value);if(u.hostname!=='127.0.0.1'||!u.pathname.endsWith('_test'))throw Error('Isolated loopback test database required')}
  await freshDatabase()
  server=await startServer({NODE_ENV:'production',NETWORK_MONITOR_ENVIRONMENT:'production',WORKFORCE_ENABLED:'true'},{terminalScannerReader:io,tcgSyncReader:async()=>{throw Error('No directory refresh in this test')},networkMonitorDependencies:{probe:io,routeReady:io,printer:io,discover:io,hpeFetch:io,connectionResolver:io,serverReaderTransport:io,officeTelemetryFetch:io}})
  server.directory.set([itPerson,hrPerson])
  expect((await server.call('/auth/me',{token})).status).toBe(200)
  const at=new Date(Date.now()-1000).toISOString()
  const batch={protocol:1,collectorId:randomUUID(),batchId:randomUUID(),snapshots:[{id:randomUUID(),observedAt:at,devices:[],
    servers:[{id:'tcf-server',checkedAt:at,hostname:'OFFICE-FIXTURE',volumes:[{name:'C:',totalBytes:1000,usedBytes:400,freeBytes:600}],vpn:null}]}]}
  // Inbound uploads work in Production mode without enabling any central reader.
  expect((await server.call('/network-monitor/office-collector/batches',{token,method:'POST',body:batch})).status).toBe(200)
  expect((await server.call('/network-monitor/office-collector/batches',{token,method:'POST',body:batch})).status).toBe(200)
})
afterAll(async()=>{await server?.close()})
it('reads all stored sections with current permissions and no database writes or device operations',async()=>{
  const before=await fingerprint()
  for(const path of ['', '?section=summary','?section=devices','/incidents','/live','/live?section=internet','/live?section=devices','/live?section=office','/live?section=servers','/live?section=hpe-status','/live?discovery=true']){
    const response=await server.call('/network-monitor-viewer'+path,{token})
    expect(response.status,path).toBe(200)
    if(path==='/live?section=servers')expect(response.body.data).toMatchObject({servers:[{id:'tcf-server',hostname:'OFFICE-FIXTURE',status:'ready'},{id:'tcf-nas'},{id:'vpn'}]})
    expect(response.headers.get('x-tcf-network-viewer')).toBe('stored-v1')
  }
  expect(await fingerprint()).toEqual(before)
  expect(io).not.toHaveBeenCalled()
})
it('rejects write verbs, work requests, and unknown query flags before normal authentication writes',async()=>{
  const before=await fingerprint()
  for(const method of ['POST','PUT','PATCH','DELETE']) expect((await server.call('/network-monitor-viewer/live',{token,method,body:{}})).status).toBe(403)
  for(const path of ['/discovery','/devices/1/check','/hpe/sync','/collectors/enrollment','/devices/1/proxy'])expect((await server.call('/network-monitor-viewer'+path,{token})).status).toBe(403)
  expect((await server.call('/network-monitor-viewer/live?refresh=true',{token})).status).toBe(400)
  expect(await fingerprint()).toEqual(before)
  expect(io).not.toHaveBeenCalled()
})
it('requires a verified existing active identity and preserves Production access decisions',async()=>{
  const before=await fingerprint()
  expect((await server.call('/network-monitor-viewer')).status).toBe(401)
  expect((await server.call('/network-monitor-viewer',{token:'t-viewer-hr'})).status).toBe(403)
  server.directory.set([person({...itPerson,employeeCode:'changed'})])
  expect((await server.call('/network-monitor-viewer',{token})).status).toBe(403)
  server.directory.set([person({...itPerson,isActive:false})])
  expect((await server.call('/network-monitor-viewer',{token})).status).toBe(403)
  server.directory.set([person({tcgUserId:'u-unregistered',department:'IT Department'})])
  expect((await server.call('/network-monitor-viewer',{token:'t-unregistered'})).status).toBe(403)
  server.directory.set([itPerson,hrPerson])
  expect(await fingerprint()).toEqual(before)
})

it('keeps legacy attendance refresh from connecting to devices in Production',async()=>{
 const result=await server.call('/scanner-attendance/terminals/tcf/sync',{token:'t-viewer-hr',method:'POST',body:{}})
 expect(result.status,JSON.stringify(result.body)).toBe(200)
 expect(result.body.data).toMatchObject({status:'ERROR',added:0})
 expect(io).not.toHaveBeenCalled()
})
it('denies a newly revoked Production grant even with a cached valid token',async()=>{
 await server.db.transaction({userId:null},c=>c.query("UPDATE department_program_access SET level='none' WHERE department='it' AND module_id='network-monitor'"))
 const before=await fingerprint()
 expect((await server.call('/network-monitor-viewer',{token})).status).toBe(403)
 expect(await fingerprint()).toEqual(before)
})

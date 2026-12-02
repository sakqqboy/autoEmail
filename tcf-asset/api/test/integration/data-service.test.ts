import { beforeAll, afterAll, it, expect } from 'vitest'
import { randomUUID, randomBytes, createHash } from 'node:crypto'
import { mkdtemp,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSecretVault } from '../../src/common/secret-vault.ts'
import { freshDatabase } from '../support/db.ts'
import { startServer, person, type TestServer } from '../support/server.ts'
import { persistTerminalRead } from '../../src/modules/workforce/terminal-scans.ts'
let server: TestServer
let configRoot:string
const id=randomUUID(), key=randomBytes(32).toString('base64url'), scan={deviceUserId:'00017',recordTime:'2025-01-01T01:00:00Z',status:1,punch:0}
async function call(path:string,body?:unknown,credential=key,identity=id){
  const r=await fetch(server.url+'/api/v1/data-service'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Data-Service-Id':identity,'X-Data-Service-Key':credential},body:body?JSON.stringify(body):undefined})
  return {status:r.status,body:await r.json() as {data:any;error?:unknown}}
}
beforeAll(async()=>{
  await freshDatabase()
  configRoot=await mkdtemp(join(tmpdir(),'data-service-api-'))
  server=await startServer({WORKFORCE_ENABLED:'false',DATA_SERVICE_COLLECTOR_ID:id,CONFIG_SECRET_KEY_FILE:join(configRoot,'key')},{terminalScannerReader:async()=>{throw Error('No central LAN reads')},tcgSyncReader:async()=>{throw Error('No TCG data reads')}})
  server.directory.set([person({tcgUserId:'u-machine-owner',employeeCode:'TH5002',department:'IT Department'})])
  await server.call('/auth/me',{token:'t-machine-owner'})
  await server.db.transaction({userId:null},async c=>{
    await c.query(`INSERT INTO network_collector_control(id,actor_id,credential_hash,hostname,version,generation,restart_public_key)
      SELECT $1,id,$2,'TCF-ITSERVER','1.8.12',$3,'unused-in-data-plane' FROM users WHERE tcg_user_id='u-machine-owner'`,[id,createHash('sha256').update(key).digest('hex'),randomUUID()])
    await c.query(`UPDATE department_program_access SET level='none' WHERE department='it'`)
    await c.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload)
      SELECT id,tcg_user_id,'Active','entity_tcf','{"deviceUserId":"00017"}'::jsonb FROM users WHERE tcg_user_id='u-machine-owner'`)
  })
})
afterAll(async()=>{await server?.close()})
it('rejects missing/wrong keys and another machine without contacting TCG',async()=>{
  const calls=server.directory.calls
  expect((await call('/employees',undefined,'')).status).toBe(401)
  expect((await call('/employees',undefined,randomBytes(32).toString('base64url'))).status).toBe(401)
  expect((await call('/employees',undefined,key,randomUUID())).status).toBe(401)
  expect(server.directory.calls).toBe(calls)
})
it('mirrors the complete stored directory with all human program grants revoked',async()=>{
  const calls=server.directory.calls,r=await call('/employees')
  expect(r.status,JSON.stringify(r.body)).toBe(200)
  expect(r.body.data).toMatchObject({total:1,rows:[{externalId:'u-machine-owner',deviceUserId:'00017'}]})
  expect(server.directory.calls).toBe(calls)
})
it('ingests, replays ACK, downloads history and resumes without user authentication',async()=>{
  const batch={collectorId:randomUUID(),batchId:randomUUID(),records:[scan]},calls=server.directory.calls
  const first=await call('/scanner-attendance/collector/batches',batch)
  expect(first.status,JSON.stringify(first.body)).toBe(200)
  expect(first.body.data).toMatchObject({added:1,received:1})
  expect((await call('/scanner-attendance/collector/batches',batch)).body).toEqual(first.body)
  const history=await call('/history?cursor=0')
  expect(history.body.data.rows).toHaveLength(1)
  expect(history.body.data.rows[0]).toMatchObject({...scan,recordTime:'2025-01-01T01:00:00.000Z',terminal:'tcf'})
  expect((await call('/history?cursor='+history.body.data.cursor)).body.data.rows).toEqual([])
  expect((await call('/history?cursor=invalid')).status).toBe(400)
  expect(server.directory.calls).toBe(calls)
})
it('stores internal server telemetry through the same pinned machine channel',async()=>{
  const at=new Date().toISOString(),body={protocol:1,collectorId:id,batchId:randomUUID(),snapshots:[{id:randomUUID(),observedAt:at,devices:[],servers:[{id:'tcf-server',hostname:'TCF SERVER',checkedAt:at,volumes:[{name:'C:',totalBytes:100,freeBytes:30,usedBytes:70}],vpn:null}]}]}
  const r=await call('/network-monitor/office-collector/batches',body)
  expect(r.status,JSON.stringify(r.body)).toBe(200)
  expect((await server.db.one<{payload:{hostname:string}}>("SELECT payload FROM network_office_server_telemetry WHERE server_id='tcf-server'"))?.payload.hostname).toBe('TCF SERVER')
  expect((await call('/profile-vpn/provisioning',{})).status).toBe(404)
})
it('exports more than one page of old history without losing rows at page boundaries',async()=>{
  const scanner=server.config.workforce.scanners.find(row=>row.id==='tcf')!
  await persistTerminalRead(server.db,scanner,Array.from({length:1001},(_,n)=>({...scan,deviceUserId:'page-'+n})),{userId:null})
  const first=(await call('/history?cursor=0')).body.data
  expect(first.rows).toHaveLength(1000);expect(first.complete).toBe(false)
  const second=(await call('/history?cursor='+first.cursor)).body.data
  expect(second.rows).toHaveLength(2);expect(second.complete).toBe(true)
  expect(new Set([...first.rows,...second.rows].map((row:{id:string})=>row.id)).size).toBe(1002)
})
it('provisions only the pinned machine and stores bounded local evidence without user grants',async()=>{
  const body={collectorId:id,readers:[['tcf-server','192.168.1.10'],['tcf-nas','192.168.1.128'],['vpn','192.168.1.253']].map(([id,ip])=>({id,ip,username:'reader',port:22,privateKey:'x'.repeat(120),knownHosts:'pinned '.repeat(8)}))}
  const vault=createSecretVault(server.config.configurationSecretKeyFile)
  await writeFile(join(configRoot,'data-service-readers.sealed'),await vault.seal(JSON.stringify(body)))
  expect((await call('/configuration',undefined,'')).status).toBe(401)
  expect((await call('/configuration')).body.data).toMatchObject({collectorId:id,readers:body.readers})
  const state={version:'1.8.13',hostname:'TCF-ITSERVER',addresses:['192.168.1.40'],observedAt:new Date().toISOString(),
    employees:{total:204,receivedAt:null,error:null},history:{cursor:'1002',error:null},archive:{tcf:1002,iapf:0},scanner:{lastReadAt:null,latestScanAt:null,error:null},
    attendance:{pending:0,lastSentAt:null,error:null},network:{pending:0,lastReadAt:null,lastSentAt:null,error:null},configuration:{revision:null,error:null}}
  expect((await call('/state',state)).status).toBe(200)
  expect((await server.db.one<{local_state:typeof state}>('SELECT local_state FROM network_office_collectors WHERE id=$1',[id]))?.local_state.employees.total).toBe(204)
  expect((await call('/state',{...state,command:'arbitrary'})).status).toBe(400)
  await writeFile(join(configRoot,'data-service-readers.sealed'),await vault.seal(JSON.stringify({...body,collectorId:randomUUID()})))
  expect((await call('/configuration')).body.data.collectorId).toBe(id)
})
it('renamed and replacement installations work without a deployment pin or human program grants',async()=>{
  await server.db.transaction({userId:null},c=>c.query("UPDATE network_collector_control SET hostname='another-machine' WHERE id=$1",[id]))
  expect((await call('/employees')).status).toBe(200)
  const nextId=randomUUID(),nextKey=randomBytes(32).toString('base64url')
  await server.db.transaction({userId:null},c=>c.query(`INSERT INTO network_collector_control(id,actor_id,credential_hash,hostname,version,generation,restart_public_key)
    SELECT $1,actor_id,$2,'Replacement PC','1.8.15',$3,restart_public_key FROM network_collector_control WHERE id=$4`,[nextId,createHash('sha256').update(nextKey).digest('hex'),randomUUID(),id]))
  expect((await call('/employees',undefined,nextKey,nextId)).status).toBe(200)
  expect((await call('/configuration',undefined,nextKey,nextId)).body.data.collectorId).toBe(nextId)
  expect((await call('/employees',undefined,key,nextId)).status).toBe(401)
})
it('serves encrypted approved LAN accounts only to enrolled installations without human grants',async()=>{
  const body={readers:[{id:'tcf-nas',username:'administrator',password:'fixture-nas-only'},{id:'vpn',username:'tcfadmin',password:'fixture-vpn-only'}]}
  const vault=createSecretVault(server.config.configurationSecretKeyFile),file=join(configRoot,'data-service-lan.sealed')
  await writeFile(file,await vault.seal(JSON.stringify(body)))
  expect((await call('/lan-configuration',undefined,'')).status).toBe(401)
  const r=await call('/lan-configuration');expect(r.status).toBe(200);expect(r.body.data).toMatchObject({...body,collectorId:id});expect(r.body.data.revision).toMatch(/^[a-f0-9]{64}$/)
  await writeFile(file,await vault.seal(JSON.stringify({readers:[{...body.readers[0],username:'wrong'},body.readers[1]]})))
  const denied=await call('/lan-configuration');expect(denied.status).toBe(404);expect(JSON.stringify(denied.body)).not.toContain('fixture-nas-only')
})
it('accepts measured NAS storage for .253 without inventing VPN service state',async()=>{
  const at=new Date().toISOString(),body={protocol:1,collectorId:id,batchId:randomUUID(),snapshots:[{id:randomUUID(),observedAt:at,devices:[],servers:[{id:'vpn',hostname:'192.168.1.253',checkedAt:at,volumes:[{name:'/volume1',totalBytes:100,freeBytes:30,usedBytes:70}],vpn:null}]}]}
  const uploaded=await call('/network-monitor/office-collector/batches',body);expect(uploaded.status,JSON.stringify(uploaded.body)).toBe(200)
  const saved=await server.db.one<{payload:{volumes:unknown[];vpn:unknown}}>("SELECT payload FROM network_office_server_telemetry WHERE server_id='vpn'")
  expect(saved?.payload.vpn).toBeNull();expect(saved?.payload.volumes).toHaveLength(1)
})
it('revoking the installation key blocks further exports',async()=>{
  await server.db.transaction({userId:null},c=>c.query('UPDATE network_collector_control SET credential_hash=$2 WHERE id=$1',[id,'0'.repeat(64)]))
  expect((await call('/employees')).status).toBe(401)
})
it('Production rejects plain HTTP and old user-token collection endpoints',async()=>{
  await server.db.transaction({userId:null},c=>c.query('UPDATE network_collector_control SET credential_hash=$2 WHERE id=$1',[id,createHash('sha256').update(key).digest('hex')]))
  const production=await startServer({NODE_ENV:'production',WORKFORCE_ENABLED:'false',DATA_SERVICE_COLLECTOR_ID:id})
  try {
    const url=production.url+'/api/v1'
    const headers={'X-Data-Service-Id':id,'X-Data-Service-Key':key}
    expect((await fetch(url+'/data-service/employees',{headers})).status).toBe(403)
    expect((await fetch(url+'/data-service/employees',{headers:{...headers,'X-Forwarded-Proto':'https'}})).status).toBe(200)
    expect((await fetch(url+'/scanner-attendance/collector',{headers:{Authorization:'Bearer user-session'}})).status).toBe(403)
    expect((await fetch(url+'/network-monitor/office-collector',{headers:{Authorization:'Bearer user-session'}})).status).toBe(403)
    expect((await fetch(url+'/profile-vpn/provisioning',{method:'POST'})).status).toBe(403)
    expect(production.config.networkMonitor.enabled).toBe(false)
    expect(production.config.networkMonitor.officeVpnOnDemand).toBe(false)
    expect(production.config.networkMonitor.serverReadersFile).toBeUndefined()
  } finally {await production.close()}
})

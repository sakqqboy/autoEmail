/** Isolated Local API. Real scans and synthetic demos use separate databases. */
import pg from 'pg'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { migrate } from '../src/db/migrate.ts'
import { startServer,person } from '../test/support/server.ts'
import { ApiError } from '../src/common/errors.ts'
import { localTcgReader } from './attendance-tcg.ts'
import { installLocalAttendanceNotifications } from './local-attendance-notifications.ts'

const simulation=process.argv.includes('--simulate')
const name=simulation?'tcf_attendance_dev':'tcf_attendance_local'
const operatorCode=simulation?'TH5002':'LOCAL-COLLECTOR'
function localUrl(value:string|undefined){
 if(!value)throw new Error('Local database configuration is missing.')
 const url=new URL(value)
 if(url.hostname!=='127.0.0.1'||url.port!=='5440')throw new Error('Development database must be 127.0.0.1:5440.')
 url.pathname='/'+name;return url
}
const owner=localUrl(process.env.DATABASE_URL_MIGRATE),application=localUrl(process.env.DATABASE_URL)
const admin=new pg.Client({host:'127.0.0.1',port:5440,database:'postgres',user:'postgres',password:process.env.LOCAL_PG_SUPERUSER_PASSWORD})
await admin.connect()
try{if(!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1',[name])).rowCount)await admin.query(`CREATE DATABASE ${name} OWNER tcf_asset_owner`)}finally{await admin.end()}
await migrate(owner.href)
await installLocalAttendanceNotifications(owner.href)
// The reusable HTTP fixture runs the actual API/routes and restricted DB role.
process.env.TEST_DATABASE_URL=application.href
const data=resolve(simulation?'.local/attendance-dev':'.local/attendance-local');mkdirSync(data,{recursive:true})
const token=randomBytes(32).toString('hex')
const server=await startServer({DATABASE_URL:application.href,BOOTSTRAP_ADMIN_EIDS:operatorCode,WORKFORCE_ENABLED:'false',NETWORK_MONITOR_ENABLED:'false',NETWORK_OFFICE_VPN_ON_DEMAND:'false',NETWORK_SERVER_READERS_FILE:'',TCG_WORKSPACE_API_URL:'http://127.0.0.1:1',CONFIG_SECRET_KEY_FILE:resolve(data,'secrets.key'),DATA_DIR:data,CLIENT_RELEASE_DIR:resolve(data,'releases')},{
 terminalScannerReader:async()=>{throw new Error('Real scanner is disabled in Local simulation.')},
 tcgSyncReader:simulation?async(_token,options)=>{
  const details=(simulation?options?.deviceUserIds??[]:[]).filter(id=>id==='DEV00999').map(id=>({id:'local-new-employee',eid:'DEV00999',name:'New Local Employee',status:'Active',entity_id:'entity_tcf',deviceUserId:id}))
  return {roster:details,details,detailsUnavailable:false}
 }:localTcgReader()
})
server.directory.set([person({tcgUserId:'local-it',employeeCode:operatorCode,displayName:simulation?'Local Demo Employee':'Local collector operator',department:'IT Department'})])
const verify=server.directory.verify.bind(server.directory)
server.directory.verify=async value=>{if(value!==token)throw ApiError.unauthorized('Local development token required.');return verify(value)}
await server.call('/auth/me',{token})
await server.db.transaction({userId:null},async client=>{
 await client.query(`UPDATE program_catalog SET scope='public' WHERE module_id='time-attendance'`)
 await client.query(`UPDATE department_program_access SET level='manage' WHERE module_id='time-attendance' AND department='it'`)
 if(simulation)await client.query(`INSERT INTO workspace_employee_profiles(user_id,external_id,status,external_entity_id,source_payload)
  SELECT id,tcg_user_id,'Active','entity_tcf','{"deviceUserId":"DEV00017"}'::jsonb FROM users WHERE tcg_user_id='local-it'
  ON CONFLICT(user_id) DO NOTHING`)
})
if(!simulation){
 // Revisit metadata left unresolved by the earlier offline Local directory.
 // The resolver checks existing profiles before making any TCG read.
 await server.db.transaction({userId:null},async client=>{
  await client.query(`UPDATE workspace_scanner_lookups SET retry_after=now() WHERE terminal_id='tcf' AND state<>'RESOLVED'`)
 })
 const ids=await server.db.query<{id:string}>(`SELECT DISTINCT device_user_id AS id FROM terminal_scans WHERE terminal_id='tcf' LIMIT 500`)
 if(ids.length){
  const resolved=await server.call('/workspace/directory/resolve-scan-identities',{method:'POST',token,body:{terminalId:'tcf',deviceUserIds:ids.map(row=>row.id)}})
  if(resolved.status!==200)throw new Error('Local employee resolution could not start (HTTP '+resolved.status+').')
 }
}
process.send?.({ready:true,base:server.url+'/api/v1',token,database:name})
console.log('Local attendance API ready: '+server.url+'; database='+name+'; source='+(simulation?'simulation':'office scanner; missing employee metadata from TCG HTTPS')+'; Production disabled')
let closing=false
async function close(){if(closing)return;closing=true;setTimeout(()=>process.exit(0),5000).unref();await server.close();process.exit(0)}
process.on('SIGTERM',()=>void close());process.on('SIGINT',()=>void close());process.on('disconnect',()=>void close())

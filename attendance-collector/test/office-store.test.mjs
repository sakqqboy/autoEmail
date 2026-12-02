import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, cpSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Queue } from '../src/queue.mjs'
import { NetworkQueue } from '../src/network-queue.mjs'
import { EmployeeStore } from '../src/employee-store.mjs'
import { AttendanceArchive } from '../src/attendance-archive.mjs'
import { OfficeStore, officeStoreEnabled } from '../src/office-store.mjs'
import { Central } from '../src/central.mjs'
import { consoleMonitors } from '../src/console-monitors.mjs'
import { CENTRAL_API } from '../src/target.mjs'

const employee = (id = 'person-1') => ({ id, externalId: id, employeeCode: 'TH0007', deviceUserId: '0007', fullName: 'Synthetic Employee', isActive: true })
const scan = { deviceUserId: '0007', recordTime: '2025-04-24T11:42:35+07:00', status: 1, punch: 0 }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'tcf-office-store-'))
  const employees = new EmployeeStore(join(root, 'employees.sqlite')), archive = new AttendanceArchive(join(root, 'attendance-archive.sqlite'))
  const calls = [], central = { stored: async path => {
    calls.push(path)
    if (path === '/scanner-attendance/settings') return { terminals: [{ id: 'tcf', ip: '192.168.1.163', port: 4370 }] }
    if (path === '/workspace/directory/summary') return { employees: { total: 1 } }
    if (path === '/workspace/directory/employees') return [employee()]
    throw Error('Unexpected endpoint')
  } }
  const service = new OfficeStore({ archive, employees, central, address: async () => '192.168.1.40', secret: () => 0,
    reader: async () => [scan], now: () => Date.parse('2026-11-20T10:00:00Z') })
  service.running = true; service.abort = new AbortController()
  return { root, employees, archive, service, calls, close: async () => { await service.stop(); employees.close(); archive.close() } }
}

test('central store follows the installed Production target, independently of hostname', () => {
  assert.equal(officeStoreEnabled({ base: CENTRAL_API, local: false }, 'TCF-ITSERVER'), true)
  assert.equal(officeStoreEnabled({ base: CENTRAL_API, local: false }, 'TeamE-PuKani'), true)
  assert.equal(officeStoreEnabled({ base: CENTRAL_API, local: true }, 'TCF-ITSERVER'), false)
  assert.equal(officeStoreEnabled({ base: 'http://127.0.0.1:9060/api/v1' }, 'TCF-ITSERVER'), false)
})

test('complete old scanner history persists without a date filter or upload, survives reopening and deduplicates', async () => {
  const f = fixture()
  let received
  f.service.reader = async options => { received = options; return [scan, { ...scan, deviceUserId: '0008' }] }
  await f.service.readScanner(); await f.service.readScanner()
  assert.deepEqual(received, { host: '192.168.1.163', port: 4370, localAddress: '192.168.1.40', commKey: 0 })
  assert.equal(f.archive.summary('tcf').total, 2)
  assert.equal(f.archive.summary('tcf').downloaded, 2)
  assert.equal(f.archive.summary('tcf').added, 0)
  assert.equal(f.archive.summary('tcf').earliestScanAt, '2025-04-24T04:42:35.000Z')
  assert.deepEqual(f.calls, ['/scanner-attendance/settings', '/scanner-attendance/settings'])
  await f.close()
  const reopened = new AttendanceArchive(join(f.root, 'attendance-archive.sqlite'))
  assert.equal(reopened.summary('tcf').total, 2)
  assert.equal(reopened.summary('tcf').lastReadAt, '2026-11-20T10:00:00.000Z')
  reopened.close()
})

test('employee mirror is complete, keeps raw identities/inactive data and preserves history across snapshots', async () => {
  const f = fixture()
  await f.service.readEmployees()
  assert.equal(f.employees.status().total, 1)
  const inactive = { ...employee(), isActive: false }
  f.employees.save([inactive, employee('person-2')], 2)
  assert.equal(JSON.parse(f.employees.db.prepare('SELECT payload FROM employees WHERE id=?').get(inactive.id).payload).deviceUserId, '0007')
  f.employees.save([inactive], 1)
  assert.equal(f.employees.status().stored, 2)
  assert.equal(f.employees.db.prepare('SELECT present FROM employees WHERE id=?').get('person-2').present, 0)
  assert.equal(f.employees.db.prepare('SELECT is_active FROM employees WHERE id=?').get(inactive.id).is_active, 0)
  assert.deepEqual(f.calls, ['/workspace/directory/summary', '/workspace/directory/employees', '/workspace/directory/summary'])
  await f.close()
  const reopened = new EmployeeStore(join(f.root, 'employees.sqlite'))
  assert.equal(reopened.status().total, 1); assert.equal(reopened.status().stored, 2); reopened.close()
})

test('partial or invalid employee snapshots and failed transactions preserve the previous database', async () => {
  const f = fixture(); f.employees.save([employee()], 1)
  const initial = f.employees.status()
  for (const rows of [[employee(), employee()], [{ ...employee(), fullName: null }], [employee('new'), { ...employee('another'), externalId: 'new' }]]) {
    assert.throws(() => f.employees.save(rows, rows.length))
    assert.deepEqual(f.employees.status(), initial)
  }
  assert.throws(() => f.employees.save([], 1))
  // Valid shape but conflicting retained external identity exercises rollback.
  assert.throws(() => f.employees.save([{ ...employee('replacement'), externalId: employee().externalId }], 1))
  assert.deepEqual(f.employees.status(), initial)
  assert.equal(f.employees.db.prepare('SELECT present FROM employees').get().present, 1)
  await f.close()
})

test('scanner and employee operations fail independently; denied read access never opens the scanner', async () => {
  const f = fixture(); let reads = 0
  f.service.reader = async () => { reads++; return [scan] }
  const original = f.service.central.stored
  f.service.central.stored = async path => { if (path.includes('scanner')) throw Error('Permission denied'); return original(path) }
  await Promise.all([f.service.readScanner(), f.service.readEmployees()])
  assert.equal(reads, 0); assert.equal(f.archive.counts().tcf, 0); assert.equal(f.employees.status().total, 1)
  assert.match(f.service.status().scanner.error, /Permission denied/)
  await f.close()
})

test('wrong source address, wrong scanner identity and incomplete transfer cannot update the archive checkpoint', async () => {
  const f = fixture(); let reads = 0
  f.service.reader = async () => { reads++; throw Error('Incomplete terminal history') }
  f.service.address = async () => 'invalid-source'
  await f.service.readScanner(); assert.equal(reads, 0)
  f.service.address = async () => '192.168.1.40'
  await f.service.readScanner(); assert.equal(reads, 1)
  assert.equal(f.archive.summary('tcf').lastReadAt, undefined)
  f.service.central.stored = async () => ({ terminals: [{ id: 'tcf', ip: '192.168.1.164', port: 4370 }] })
  await f.service.readScanner(); assert.equal(reads, 1)
  await f.close()
})

test('graceful shutdown waits for scanner I/O and never commits a cancelled result', async () => {
  const f = fixture(); let release, entered
  const started = new Promise(resolve => { entered = resolve })
  f.service.reader = async () => { entered(); return new Promise(resolve => { release = resolve }) }
  f.service.nextScanner = 0; f.service.nextEmployees = Infinity; f.service.tick()
  await started; let drained = false
  const stopping = f.service.stop().then(() => { drained = true })
  await Promise.resolve(); assert.equal(drained, false)
  release([scan]); await stopping
  assert.equal(f.archive.counts().tcf, 0); assert.equal(f.archive.summary('tcf').lastReadAt, undefined)
  await f.close()
})

test('existing attendance reader is reused and no duplicate scanner connection is opened', async () => {
  const f = fixture(); let reads = 0
  f.service.reader = async () => { reads++; return [] }; f.service.legacyStatus = () => ({ running: true })
  await f.service.readScanner(); assert.equal(reads, 0); assert.deepEqual(f.calls, []); await f.close()
})

test('employee count changing during download retains the old snapshot', async () => {
  const f = fixture(); f.employees.save([employee()], 1); const initial = f.employees.status(); let calls = 0
  f.service.central.stored = async path => path.endsWith('employees') ? [employee('new')] : { employees: { total: ++calls } }
  await f.service.readEmployees(); assert.deepEqual(f.employees.status(), initial); assert.match(f.service.employeeError, /changed/); await f.close()
})

test('local storage transport accepts only the three stored-data GET endpoints', async () => {
  const requests = [], central = new Central({ loadSecret: () => null, saveSecret() {}, request: async (url, options) => {
    requests.push({ url, method: options.method, body: options.body }); return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) }
  } })
  central.token = 'synthetic-test-token'
  for (const path of ['/workspace/directory/employees', '/workspace/directory/summary', '/scanner-attendance/settings']) await central.stored(path)
  await assert.rejects(central.stored('/scanner-attendance/terminals/tcf/sync'), /Unsupported/)
  assert.ok(requests.every(r => r.url.startsWith(CENTRAL_API) && r.method === 'GET' && r.body === undefined))
})

test('console exposes aggregate office database evidence without employee records or scanner secrets', async () => {
  const f = fixture(); await f.service.readScanner(); await f.service.readEmployees()
  const publish = consoleMonitors({ root: f.root, queue: { dailyScans() { throw Error('Must not read upload queue') } }, version: '1.8.6' })
  const result = publish({ attendanceAllowed: false, localStore: f.service.status() })
  assert.equal(result.localStore.scanner.total, 1); assert.equal(result.localStore.employees.total, 1)
  assert.deepEqual(result.attendance.rows, [])
  assert.ok(!JSON.stringify(result).includes('Synthetic Employee')); assert.ok(!JSON.stringify(result).includes('0007'))
  if (process.platform === 'win32') {
    const quote = value => "'" + value.replaceAll("'", "''") + "'", script = join(f.root, 'view.ps1')
    writeFileSync(script, `. ${quote(resolve(import.meta.dirname, '../scripts/console-view.ps1'))}\n$ErrorActionPreference='Stop'\n$m=Get-Content -Raw -LiteralPath ${quote(join(f.root, 'console-monitors.json'))}|ConvertFrom-Json\n$s=[pscustomobject]@{devices=@()}\nforeach($width in @(80,140)){\n$f=@(Get-ConsoleDashboardFrame $s $m $width 42 'attendance' 0 @() ([DateTimeOffset]::UtcNow) 'equipment')\nif(!($f.Text -match 'Local DB.*TCF: 1.*Employees: 1')){throw 'Missing local database status'}\nif(@($f|Where-Object {$_.Text.Length -ge $width}).Count){throw 'Console line overflow'}\n$f.Text\n}\n`)
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], { windowsHide: true, encoding: 'utf8' })
    writeFileSync(join(f.root, 'verified-console.txt'), output)
    assert.match(output, /Local TCF database/); assert.match(output, /Employee database/)
  }
  await f.close()
})

test('actual worker uses machine credentials without a user login, mirrors history, reads LAN scans and preserves an unacknowledged batch', { timeout: 20000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'tcf-office-worker-')), source = resolve(import.meta.dirname, '..')
  cpSync(join(source, 'src'), join(root, 'src'), { recursive: true }); cpSync(join(source, 'scripts'), join(root, 'scripts'), { recursive: true })
  cpSync(join(source, 'vendor'), join(root, 'vendor'), { recursive: true }); cpSync(join(source, 'package.json'), join(root, 'package.json'))
  writeFileSync(join(root, 'target.json'), JSON.stringify({ environment: 'production', apiUrl: CENTRAL_API }))
  const appdata = join(root, 'roaming'), profile = join(appdata, 'TCF Attendance Collector'); mkdirSync(profile, { recursive: true })
  const queue = new Queue(join(profile, 'attendance.sqlite')); queue.enqueue([{ ...scan, deviceUserId: 'existing-queue' }]); const pending = queue.batch(); queue.close()
  const network = new NetworkQueue(join(profile, 'network.sqlite')); network.close()
  // Replace only fixture transports. The worker, SQLite stores, status publisher
  // and shutdown path are the reviewed source; no office or Production I/O.
  const workerFile = join(root, 'src/console-worker.mjs')
  writeFileSync(workerFile, readFileSync(workerFile, 'utf8').replaceAll('officeStoreEnabled(target,os.hostname())', 'officeStoreEnabled(target,"TCF-ITSERVER")'))
  writeFileSync(join(root, 'src/central.mjs'), `export class Central { constructor(o){Object.assign(this,o);this.token=null;this.attendanceAllowed=false;this.request=async(url,options)=>{if(!url.includes('/data-service/')||options.headers.Authorization)throw Error('User auth must not be used');let data;if(url.endsWith('/employees'))data={rows:${JSON.stringify([employee()])},total:1,receivedAt:new Date().toISOString()};else if(url.includes('/history?'))data=url.endsWith('=0')?{rows:[${JSON.stringify({...scan,id:'1',terminal:'iapf',deviceUserId:'history-only'})}],cursor:'1',complete:true}:{rows:[],cursor:'1',complete:true};else if(url.endsWith('/settings'))data={terminals:[{id:'tcf',ip:'192.168.1.163',port:4370}]};else if(url.endsWith('/collector'))data={protocol:1,terminalId:'tcf',deviceIp:'192.168.1.163',port:4370,maxBatch:500};else return {ok:false,status:503};return {ok:true,status:200,json:async()=>({success:true,data})}}} async capabilities(){const r=await this.call('');this.attendanceAllowed=true;return r} }`)
  writeFileSync(join(root, 'src/network-runner.mjs'), `export class NetworkRunner {constructor(){this.running=false;this.readAt=0;this.uploadAt=0}async start(){this.running=true}async stop(){this.running=false}status(){return {running:this.running,pending:0}}}`)
  writeFileSync(join(root, 'src/network-native.mjs'), 'export const networkCollection=()=>async()=>({});')
  writeFileSync(join(root, 'src/office-internet.mjs'), 'export const internetSampler=()=>async()=>null;')
  writeFileSync(join(root, 'src/network-hpe.mjs'), 'export class LocalHpe {}')
  writeFileSync(join(root, 'src/console-control.mjs'), 'export class ConsoleControl {constructor(){this.busy=false}async tick(){}}')
  writeFileSync(join(root, 'src/iapf-archive-reader.mjs'), "export const validIapfKey=()=>false;export const iapfArchiveAddress=async()=>{throw Error('IAPF must not start')};export const readIapfArchive=iapfArchiveAddress;")
  writeFileSync(join(root, 'src/office-lan.mjs'), `export const officeSource=()=> '192.168.1.40';export const officeAddress=async()=> '192.168.1.40';export const routes=async()=>[];export const currentOfficeNetworks=()=>[{subnet:'192.168.1.0/24',gatewayIp:'192.168.1.1',gatewayMac:'fixture'}];`)
  writeFileSync(join(root, 'src/scanner.mjs'), `export {officeAddress} from './office-lan.mjs';export const snapshot=async()=>${JSON.stringify([scan])};export class LiveScanner {async open(){this.lastProbe=Date.now()}async probe(){}close(){}}`)
  const child = spawn(process.execPath, [workerFile], { windowsHide: true, env: { ...process.env, APPDATA: appdata, TCFDS_GENERATION: randomUUID(), TCFDS_SUPERVISOR_PID: String(process.pid) } })
  let diagnostic = ''; child.stdout.on('data', chunk => { diagnostic += chunk }); child.stderr.on('data', chunk => { diagnostic += chunk })
  const exit = new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject) })
  try {
    const until = Date.now() + 12000; let ready = false
    while (Date.now() < until) {
      try {
        const a = new AttendanceArchive(join(profile, 'attendance-archive.sqlite')), e = new EmployeeStore(join(profile, 'employees.sqlite'))
        ready = a.summary('tcf').lastReadAt && a.historyCursor()==='1' && a.counts().tcf === 2 && a.counts().iapf === 1 && e.status().total === 1; a.close(); e.close()
        if (ready) break
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(ready, diagnostic)
  } finally { child.stdin.end(); assert.equal(await exit, 0, diagnostic) }
  const q = new Queue(join(profile, 'attendance.sqlite')); assert.deepEqual(q.batch(), pending); assert.equal(q.stats().total, 2); q.close()
  const monitor = JSON.parse(readFileSync(join(profile, 'console-monitors.json'), 'utf8'))
  assert.equal(monitor.localStore.scanner.total, 2); assert.equal(monitor.localStore.employees.total, 1)
  assert.equal(monitor.service.state, 'stopped'); assert.equal(monitor.attendance.running, false)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync, copyFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import readline from 'node:readline'
import { Queue } from '../src/queue.mjs'
import { NetworkQueue } from '../src/network-queue.mjs'
import { ConsoleSecrets } from '../src/console-secrets.mjs'
import { consoleEvents } from '../src/console-events.mjs'
import { consoleMonitors } from '../src/console-monitors.mjs'
import { NetworkRunner } from '../src/network-runner.mjs'

const root = resolve(import.meta.dirname, '..')
const fixture = () => mkdtempSync(join(tmpdir(), 'tcf-dashboard-'))
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const quote = text => "'" + text.replaceAll("'", "''") + "'"
const run = (file, args = [], env = process.env) => new Promise((resolve, reject) => {
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { windowsHide: true, env })
  let output = ''; child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b)
  child.on('error', reject); child.on('exit', code => resolve({ code, output }))
})
const waitFor = async (check, limit = 15000) => { const until = Date.now() + limit; while (!check()) { if (Date.now() > until) throw Error('Fixture wait timed out'); await new Promise(r => setTimeout(r, 50)) } }

test('register publishes missing, duplicate-name and bound HPE devices by stable ID without secrets', async () => {
  const dir = fixture(), queue = new NetworkQueue(join(dir, 'network.sqlite')), display = []
  const config = { devices: [
    { id: 1, name: 'Same name', kind: 'PRINTER', ip: '192.0.2.1', enabled: true },
    { id: 2, name: 'Same name', kind: 'PRINTER', ip: '192.0.2.1', enabled: true },
    { id: 3, name: 'AP', kind: 'ACCESS_POINT', ip: '192.0.2.3', enabled: true, hpeSiteId: 'site', hpeRemoteId: 'ap' },
    { id: 4, name: 'Disabled AP', kind: 'ACCESS_POINT', enabled: false, hpeSiteId: 'site', hpeRemoteId: 'disabled' }
  ], internetMeasurement: 'office-lan', password: 'never-export-this', token: 'never-export-token' }
  queue.set('config', config)
  let date = new Date('2026-11-20T03:00:00Z')
  const events = consoleEvents({ root: dir, queue, display: r => display.push(r), now: () => date })
  const registry = () => json(join(dir, 'console-devices.json'))
  assert.deepEqual(registry().devices.map(d => d.id), ['network:1', 'network:2', 'network:3', 'internet'])
  assert.ok(registry().devices.every(d => !d.available && !d.observedAt))
  events.network({ devices: [{ id: 1, state: 'UP', printer: { status: 'READY' } }, { id: 2, state: 'DOWN' }], hpe: { connected: true, devices: [
    { id: 'ap', siteId: 'site', name: 'AP', status: 'online' }, { id: 'disabled', siteId: 'site', status: 'online' }
  ] } }, config)
  assert.equal(registry().devices.length, 4)
  assert.equal(registry().devices.find(d => d.id === 'network:1').state, 'normal')
  assert.equal(registry().devices.find(d => d.id === 'network:2').state, 'alert')
  assert.ok(display.some(r => r.deviceId === 'network:3'))
  assert.ok(!JSON.stringify(registry()).includes('never-export'))
  date = new Date('2026-11-20T03:02:00Z')
  events.network({ devices: [], hpe: { connected: true, error: 'unavailable', devices: [{ id: 'ap', siteId: 'site', status: 'online' }] } }, config)
  assert.equal(registry().devices.find(d => d.id === 'network:3').available, false)
  assert.equal(registry().devices.find(d => d.id === 'network:3').observedAt, '2026-11-20T03:00:00.000Z')
  events.network({ devices: [{ id: 1, state: 'UP' }] }, config)
  assert.equal(registry().devices.find(d => d.id === 'network:1').state, 'watch')
  assert.match(registry().devices.find(d => d.id === 'network:1').detail, /printer status unavailable/)
  events.register({ ...config, devices: config.devices.map(d => d.id === 1 ? { ...d, ip: '192.0.2.99' } : d) })
  assert.equal(registry().devices.find(d => d.id === 'network:1').available, false)
  assert.equal(registry().devices.find(d => d.id === 'network:1').observedAt, null)
  // Configuration is published before a failing measurement, not after success.
  const runner = new NetworkRunner({ queue, events, central: { authenticated: async () => {}, network: async () => ({ ...config, protocol: 1, maxBatch: 10, devices: [...config.devices, { id: 5, enabled: true, kind: 'SERVER' }] }) }, collect: async () => { throw Error('fixture unavailable') } })
  await runner.read()
  assert.ok(registry().devices.some(d => d.id === 'network:5' && !d.available))
  queue.close()
})

test('a viewer snapshot failure does not escape into the collection loop', () => {
  let errors = 0
  const publish = consoleMonitors({ root: fixture(), queue: { dailyScans() { throw Error('fixture read failure') } }, onError: () => errors++ })
  assert.equal(publish({ attendanceAllowed: true }), null)
  assert.equal(errors, 1)
})

test('Bangkok daily attendance preserves IDs and codes, counts bounded results, and hides denied/unknown data', () => {
  const dir = fixture(), queue = new Queue(join(dir, 'attendance.sqlite'))
  queue.enqueue([
    { deviceUserId: '0007', recordTime: '2026-11-19T16:59:59Z', status: 1, punch: 0 },
    { deviceUserId: '0007', recordTime: '2026-11-19T17:00:00Z', status: 9, punch: 8 },
    { deviceUserId: '007', recordTime: '2026-11-20T16:59:59Z' },
    { deviceUserId: 'next', recordTime: '2026-11-20T17:00:00Z' }
  ])
  assert.equal(queue.dailyScans('2026-11-20', 1).total, 2)
  assert.equal(queue.dailyScans('2026-11-20', 1).rows.length, 1)
  let at = new Date('2026-11-20T16:59:59Z')
  const publish = consoleMonitors({ root: dir, queue, now: () => at })
  const a = { ...queue.stats(), running: true, reader: 'Listening', readVerifiedAt: at.getTime(), password: 'never-export' }
  const value = publish({ attendance: a, attendanceAllowed: true })
  assert.equal(publish({ network: { running: true, paused: true }, attendanceAllowed: false }).network.running, false)
  assert.equal(value.attendance.date, '2026-11-20')
  assert.equal(value.attendance.total, 2)
  assert.deepEqual(value.attendance.rows.map(r => r.deviceUserId), ['007', '0007'])
  assert.equal(value.attendance.rows[1].punch, 8)
  assert.equal('name' in value.attendance.rows[0], false)
  assert.equal(JSON.stringify(value).includes('never-export'), false)
  for (const allowed of [false, undefined]) {
    const restricted = publish({ attendance: a, attendanceAllowed: allowed })
    assert.deepEqual(restricted.attendance.rows, [])
    assert.equal(restricted.attendance.total, null)
    assert.equal(readFileSync(join(dir, 'console-monitors.json'), 'utf8').includes('0007'), false)
  }
  at = new Date('2026-11-20T17:00:00Z')
  assert.equal(publish({ attendance: a, attendanceAllowed: true }).attendance.rows[0].deviceUserId, 'next')
  queue.close()
})

test('PowerShell uses two windows, separates groups and attendance, and reports stale data truthfully', { skip: process.platform !== 'win32' }, async () => {
  const dir = fixture(), script = join(dir, 'checks.ps1')
  writeFileSync(script, `. ${quote(join(root, 'scripts/console-view.ps1'))}
$ErrorActionPreference='Stop'
$probeProfile=${quote(dir)}
$probeName=Get-ConsoleMutexName $probeProfile 'equipment'
if(Test-ConsoleViewerOpen $probeProfile 'equipment'){throw 'Absent viewer incorrectly detected.'}
$starting=[Threading.Mutex]::new($false,$probeName)
try {
    if(!(Test-ConsoleViewerOpen $probeProfile 'equipment')){throw 'A viewer starting to claim its slot must be detected without taking its mutex.'}
} finally {$starting.Dispose()}
$now=[DateTimeOffset]::Parse('2026-11-20T03:00:00Z')
$monitor=[pscustomobject]@{updatedAt=$now.ToString('o');service=@{state='running'};network=@{running=$true};attendance=@{permission='allowed';running=$true;date='2026-11-20';total=1;rows=@(@{deviceUserId='0007';recordTime='2026-11-19T17:00:00Z';status=1;punch=0});source='TCF scanner'}}
$overview=@(Get-ConsoleOverviewLines ${quote(dir)} $null $monitor $now)
@{keys=@(Get-ConsoleViewerKeys);groups=@('INTERNET','SERVER','SWITCH','ROUTER','ACCESS_POINT','HPE','FINGER_SCANNER','PRINTER' | ForEach-Object {Get-ConsoleDeviceGroup $_});
ack=(Test-ConsoleEventMatches @{type='CENTRAL_ACK';category='FINGER_SCANNER'} 'overview');
scan=(Test-ConsoleEventMatches @{type='ATTENDANCE_RECEIVED';category='FINGER_SCANNER'} 'attendance');
connection=(Test-ConsoleEventMatches @{type='DEVICE_RECEIVED';category='FINGER_SCANNER';source='scanner-reader'} 'devices');
stale=(Get-ConsoleDeviceState @{observedAt='2026-11-20T02:00:00Z';state='normal';available=$true;staleAfterSeconds=180} $now);
unknown=(Get-ConsoleDeviceState @{state='normal';available=$true} $now);
collection=(Get-ConsoleCollectionState $monitor 'network' $now);
staleCollection=(Get-ConsoleCollectionState $monitor 'network' ($now.AddSeconds(36)));
overview=$overview;attendance=@(Get-ConsoleAttendanceLines $monitor $now)
} | ConvertTo-Json -Depth 8
`)
  const result = await run(script); assert.equal(result.code, 0, result.output)
  const value = JSON.parse(result.output)
  assert.deepEqual(value.keys, ['connectivity','equipment'])
  assert.deepEqual(value.groups, ['infrastructure', 'servers', 'network', 'network', 'network', 'network', 'devices', 'devices'])
  assert.ok(value.ack && value.scan && value.connection)
  assert.equal(value.stale, 'STALE'); assert.equal(value.unknown, 'UNAVAILABLE')
  assert.equal(value.collection, 'RUNNING'); assert.match(value.staleCollection, /UNKNOWN/)
  assert.ok(value.overview.some(line => /Collection: RUNNING/.test(line)))
  assert.ok(value.overview.every(line => !/Window:/.test(line)))
  assert.ok(value.attendance.some(line => line.includes('00:00:00 | Scanner ID: 0007')))
})

test('dashboard frames fit wide, narrow and small viewports; long values paginate and empty groups stay explicit', { skip: process.platform !== 'win32' }, async () => {
  const dir = fixture(), script = join(dir, 'frames.ps1')
  writeFileSync(script, `. ${quote(join(root, 'scripts/console-view.ps1'))}
$ErrorActionPreference='Stop'
$now=[DateTimeOffset]::Parse('2026-11-20T03:00:00Z')
$snapshot=[pscustomobject]@{devices=@(1..40 | ForEach-Object { @{id='network:'+$_;name=('Long device name '+$_+' '+('x'*150));category='SWITCH';ip='192.0.2.1';observedAt=$now.ToString('o');state='normal';available=$true;staleAfterSeconds=180;detail=('Detail '+('y'*150))} })}
$monitor=[pscustomobject]@{updatedAt=$now.ToString('o');service=@{state='running'};network=@{running=$true;pending=0};attendance=@{permission='allowed';running=$true;lastReadAt=$now.ToString('o');date='2026-11-20';total=0;rows=@();source='TCF scanner'}}
$results=@()
foreach($size in @(@(160,45),@(90,45),@(60,20),@(40,14))) {
 $frame=@(Get-ConsoleDashboardFrame $snapshot $monitor $size[0] $size[1] 'all' 0 @('WATCH fixture event') $now)
 $results+=@{width=$size[0];height=$size[1];rows=$frame.Count;maxWidth=($frame | ForEach-Object {$_.text.Length} | Measure-Object -Maximum).Maximum;text=($frame.text -join "\n")}
}
$first=@(Get-ConsoleDashboardFrame $snapshot $monitor 90 30 'network' 0 @() $now)
$next=@(Get-ConsoleDashboardFrame $snapshot $monitor 90 30 'network' 1 @() $now)
$last=@(Get-ConsoleDashboardFrame $snapshot $monitor 90 30 'network' 10000 @() $now)
$empty=@(Get-ConsoleDashboardFrame @{devices=@()} $monitor 120 40 'attendance' 0 @() $now 'equipment')
$denied=@(Get-ConsoleDashboardFrame $snapshot $null 60 20 'attendance' 0 @() $now 'equipment')
$tiny=@(Get-ConsoleDashboardFrame $snapshot $null 20 8 'all' 0 @() $now)
$unicode=Fit-ConsoleText ('Thai '+[string][char]0x0e01+[char]0x0e49+' '+[char]0x4e2d) 20
@{sizes=$results;first=($first.text -join "\n");next=($next.text -join "\n");lastPage=@($last | Where-Object {$null -ne $_.page})[0].page;empty=($empty.text -join "\n");denied=($denied.text -join "\n");tinyRows=$tiny.Count;tinyWidth=($tiny.text | ForEach-Object {$_.Length} | Measure-Object -Maximum).Maximum;tinyText=($tiny.text -join "\n");unicodeWidth=(Get-ConsoleTextUnits $unicode | Measure-Object -Property cells -Sum).Sum} | ConvertTo-Json -Depth 10
`)
  const result = await run(script); assert.equal(result.code, 0, result.output)
  const data = JSON.parse(result.output)
  for (const value of data.sizes) {
    assert.ok(value.rows <= value.height - 1, JSON.stringify(value))
    assert.ok(value.maxWidth <= value.width - 1, JSON.stringify(value))
    for (const title of ['Internet', 'Network Devices']) assert.ok(value.text.includes(title), value.text)
    assert.doesNotMatch(value.text, /Scanner|Printer|Time Attendance/)
    assert.ok(!value.text.includes('Window:'), value.text)
  }
  assert.notEqual(data.first, data.next)
  assert.ok(data.lastPage > 1)
  assert.match(data.empty, /No scans received for this day/)
  assert.match(data.denied, /UNAVAILABLE|UNKNOWN|unavailable/)
  assert.equal(data.unicodeWidth, 20)
  assert.ok(data.tinyRows <= 7 && data.tinyWidth <= 19)
  assert.match(data.tinyText, /Resize/)
})

test('one Run opens two real windows; repeat and close do not multiply or stop the offline worker', { skip: process.platform !== 'win32', timeout: 110000 }, async t => {
  const dir = fixture(), bundle = join(dir, 'bundle'), appdata = join(dir, 'roaming'), profile = join(appdata, 'TCF Attendance Collector Live Local')
  mkdirSync(bundle); mkdirSync(profile, { recursive: true })
  for (const name of ['src', 'vendor', 'scripts']) cpSync(join(root, name), join(bundle, name), { recursive: true })
  for (const name of ['package.json', 'target.json']) copyFileSync(join(root, name), join(bundle, name))
  const secrets = new ConsoleSecrets(profile); secrets.set('login', { username: 'fixture', password: 'synthetic-only' }); secrets.close()
  const queue = new Queue(join(profile, 'attendance.sqlite')); queue.set('provisioned', true); queue.close()
  writeFileSync(join(bundle, 'src/central.mjs'), `export class Central {
constructor(options){Object.assign(this,options);this.attendanceAllowed=true;}
async authenticated(){this.token='fixture';} async refreshAccess(){}
async network(path,body){if(!path)return {protocol:1,maxBatch:10,internetMeasurement:'office-lan',devices:[
{id:1,name:'FIXTURE Server',kind:'SERVER',ip:'192.0.2.1',enabled:true},
{id:2,name:'FIXTURE AP',kind:'ACCESS_POINT',ip:'192.0.2.2',enabled:true},
{id:3,name:'FIXTURE Printer',kind:'PRINTER',ip:'192.0.2.3',enabled:true},
{id:4,name:'FIXTURE Scanner',kind:'FINGER_SCANNER',ip:'192.168.1.163',method:'TCP',port:4370,enabled:true}]};
if(path==='/batches')return {protocol:1,collectorId:body.collectorId,batchId:body.batchId,received:body.snapshots.length};return {};}
async call(path,body){if(path==='/batches')return {protocol:1,terminalId:'tcf',collectorId:body.collectorId,batchId:body.batchId,received:body.records.length,added:body.records.length};return {};}
}`)
  writeFileSync(join(bundle, 'src/office-lan.mjs'), `export const routes=async()=>[];export const officeSource=()=>null;export const currentOfficeNetworks=()=>[{subnet:'192.0.2.0/24'}];export const officeAddress=async()=> '192.0.2.20';`)
  writeFileSync(join(bundle, 'src/network-native.mjs'), `export const networkCollection=()=>async()=>({snapshot:{devices:[{id:1,state:'UP'},{id:3,state:'DOWN'},{id:4,state:'UP'}]}});`)
  writeFileSync(join(bundle, 'src/office-internet.mjs'), `export const internetSampler=()=>async()=>({samples:[{at:new Date().toISOString(),reachable:true,latencyMs:35,downloadMbps:20}]});`)
  writeFileSync(join(bundle, 'src/scanner.mjs'), `export const snapshot=async()=>[{deviceUserId:'0007',recordTime:new Date().toISOString(),status:1,punch:0}];export class LiveScanner {async open(){}async probe(){this.lastProbe=Date.now();}close(){}}`)
  const worker = spawn(process.execPath, [join(bundle, 'src/console-worker.mjs')], { windowsHide: true, env: { ...process.env, APPDATA: appdata, TCFDS_SUPERVISOR_PID: String(process.pid), TCFDS_GENERATION: randomUUID() } })
  let output = ''; worker.stderr.on('data', b => output += b)
  const ended = new Promise(resolve => worker.once('exit', resolve))
  const events = []; readline.createInterface({ input: worker.stdout }).on('line', line => { output += line; const m = JSON.parse(line); if (m.type === 'event') events.push(m.record.type) })
  const children = []
  t.after(async () => { for (const pid of children) { try { process.kill(pid) } catch {} } if (worker.exitCode === null) worker.stdin.end(); await ended })
  await waitFor(() => events.includes('ATTENDANCE_RECEIVED') && events.includes('CENTRAL_ACK'))
  worker.stdin.write('{"action":"status"}\n')
  await waitFor(() => existsSync(join(profile, 'console-monitors.json')) && json(join(profile, 'console-monitors.json')).attendance.total === 1)
  const launcher = join(dir, 'launch.ps1')
  writeFileSync(launcher, `. ${quote(join(bundle, 'scripts/console-view.ps1'))}\n@(Start-ConsoleViewers ${quote(profile)}) | ConvertTo-Json -Compress\n`)
  const first = await run(launcher); assert.equal(first.code, 0, first.output)
  const opened = JSON.parse(first.output); children.push(...opened.map(view=>view.pid))
  assert.deepEqual(opened.map(view=>view.id), ['connectivity','equipment'])
  await new Promise(r => setTimeout(r, 800))
  for (const pid of children) assert.doesNotThrow(() => process.kill(pid, 0))
  const again = await run(launcher); assert.equal(again.code, 0, again.output); assert.equal(again.output.trim(), '')
  process.kill(opened[0].pid)
  await new Promise(r => setTimeout(r, 500))
  assert.equal(worker.exitCode, null, output)
  const reopen = await run(launcher); assert.equal(reopen.code, 0, reopen.output)
  const reopened = JSON.parse(reopen.output); children.push(reopened.pid)
  assert.equal(reopened.id, 'connectivity'); assert.doesNotThrow(()=>process.kill(opened[1].pid,0))
  const evidence = resolve(root, '../output/data-service-two-controls-' + json(join(root,'package.json')).version)
  mkdirSync(evidence, { recursive: true })
  writeFileSync(join(evidence, 'fixture-windows.json'), JSON.stringify({ fixtureOnly: true, profile, opened, viewerProcesses: 2, workerProcesses: 1, repeatedLaunch: 'no additional windows', reopened, workerAliveAfterViewerClose: worker.exitCode === null, transport: 'all external transports replaced in copied fixture' }, null, 2))
  const transcript = join(dir, 'transcript.ps1')
  writeFileSync(transcript, `. ${quote(join(bundle, 'scripts/console-view.ps1'))}
$monitor=Read-ConsoleSnapshot ${quote(profile)} 'console-monitors.json'
$snapshot=Read-ConsoleSnapshot ${quote(profile)}
Get-ConsoleDashboardFrame $snapshot $monitor 160 50 | ForEach-Object {$_.text.TrimEnd()}
'--- Narrow window ---'; Get-ConsoleDashboardFrame $snapshot $monitor 90 45 | ForEach-Object {$_.text.TrimEnd()}
'--- Small window ---'; Get-ConsoleDashboardFrame $snapshot $monitor 60 20 | ForEach-Object {$_.text.TrimEnd()}
'--- Attendance detail ---'; Get-ConsoleDashboardFrame $snapshot $monitor 100 35 'attendance' -ViewerKey equipment | ForEach-Object {$_.text.TrimEnd()}
'--- Server detail ---'; Get-ConsoleDashboardFrame $snapshot $monitor 100 35 'servers' -ViewerKey equipment | ForEach-Object {$_.text.TrimEnd()}
`)
  const rendered = await run(transcript); assert.equal(rendered.code, 0, rendered.output)
  writeFileSync(join(evidence, 'fixture-output.txt'), rendered.output)
  assert.match(rendered.output, /Scanner ID: 0007/)
  assert.match(rendered.output, /Saved on this PC \| TCF: 1 \| IAPF: 0/)
  assert.match(rendered.output, /Collection: RUNNING/)
  assert.doesNotMatch(rendered.output.split('--- Attendance detail ---')[0], /FIXTURE Server/)
  assert.match(rendered.output.split('--- Server detail ---')[1], /FIXTURE Server/)
  worker.stdin.end(); assert.equal(await ended, 0, output)
  assert.equal(json(join(profile, 'console-monitors.json')).service.state, 'stopped')
})

test('package includes the read-only monitor entry and source launchers still use View', () => {
  const pack = readFileSync(join(root, 'scripts/package-console.mjs'), 'utf8')
  for (const name of ['console-monitors.mjs', 'console-monitor-view.ps1', 'console-view.ps1']) assert.ok(pack.includes("'" + name + "'"))
  assert.match(readFileSync(join(root, 'Install Console.ps1'), 'utf8'), /Start Data Service\.ps1.*-View/)
  assert.match(readFileSync(join(root, 'Start Data Service.cmd'), 'utf8'), /-View/)
  for (const name of ['console-view.ps1', 'console-monitor-view.ps1']) {
    assert.doesNotMatch(readFileSync(join(root, 'scripts', name), 'utf8'), /Start-ScheduledTask|console-worker\.mjs|Stop-Process|\.sqlite|secrets\.bin/)
  }
})

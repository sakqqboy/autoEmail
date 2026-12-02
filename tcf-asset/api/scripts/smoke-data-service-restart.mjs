// Windows desktop, API and Data Service supervisor against isolated Local fixtures.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { APP_URL, OWNER_URL, freshDatabase } from '../test/support/db.ts'
import { person, startServer } from '../test/support/server.ts'
import { ConsoleSecrets } from '../../../attendance-collector/src/console-secrets.mjs'
import { NetworkQueue } from '../../../attendance-collector/src/network-queue.mjs'
import { Queue } from '../../../attendance-collector/src/queue.mjs'
import { passwordVerifier, restartKeys } from '../../../attendance-collector/src/restart-password.mjs'

for (const value of [APP_URL(), OWNER_URL()]) {
  const url = new URL(value)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /_test$/)
}
await freshDatabase()
const deviceAttempts = []
const production = process.argv.includes('--production-fixture')
const forbidDevice = async () => { deviceAttempts.push(true); throw new Error('Device I/O is disabled in this fixture') }
const server = await startServer({ NODE_ENV: production ? 'production' : 'test', NETWORK_MONITOR_ENABLED: 'false', WORKFORCE_ENABLED: 'false' }, {
  terminalScannerReader: forbidDevice,
  networkMonitorDependencies: { probe: forbidDevice, routeReady: forbidDevice, printer: forbidDevice, discover: forbidDevice,
    hpeFetch: forbidDevice, connectionResolver: forbidDevice, serverReaderTransport: forbidDevice, officeTelemetryFetch: forbidDevice }
})
const desktopToken = 't-restart-smoke-it', collectorToken = 't-restart-smoke-collector', newToken = 't-restart-smoke-replacement'
server.directory.set([
  person({ tcgUserId: 'u-restart-smoke-it', employeeCode: 'TEST9901', department: 'IT Department' }),
  person({ tcgUserId: 'u-restart-smoke-collector', employeeCode: 'TEST9902', department: 'IT Department' }),
  person({ tcgUserId: 'u-restart-smoke-replacement', employeeCode: 'TEST9903', department: 'IT Department' })
])
const folder = await mkdtemp(join(tmpdir(), 'tcf-restart-local-smoke-'))
const evidence = resolve(process.env.TCF_RESTART_SMOKE_EVIDENCE ?? `../../output/data-service-restart-${production ? 'production-fixture' : 'local'}`)
await mkdir(evidence, { recursive: true })
const restartPosts = []
let lostReceipt = false
const proxy = createServer(async (request, response) => {
  try {
    const parts = []
    for await (const chunk of request) parts.push(chunk)
    const body = Buffer.concat(parts)
    if (request.url === '/api/auth/login' && request.method === 'POST') {
      const input = JSON.parse(body)
      if (input.username === 'TEST9903' && input.password === 'fixture-new-collector-login') {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token: newToken }))
        return
      }
      if (input.username !== 'TEST9901' || input.password !== 'fixture-ui-login') { response.writeHead(401).end('{}'); return }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token: desktopToken, user: {
        id: 'u-restart-smoke-it', eid: 'TEST9901', name: 'IT Local Restart Fixture', role: 'Staff', department: 'IT',
        designation: 'Staff', status: 'Active', email: 'fixture@example.invalid'
      } }))
      return
    }
    if (request.url === '/__fixture/view-only' && request.method === 'POST') {
      await server.db.transaction({ userId: null }, c => c.query("UPDATE department_program_access SET level='view' WHERE department='it' AND module_id='network-monitor'"))
      response.writeHead(200).end('{}')
      return
    }
    if (request.url?.startsWith('/api/v1/')) {
      const restart = request.url === '/api/v1/network-monitor-control/restart' && request.method === 'POST'
      if (restart) {
        const input = JSON.parse(body)
        restartPosts.push({ keys: Object.keys(input).sort(), cipherKeys: Object.keys(input.sealedPassword ?? {}).sort(), containsFixturePassword: /fixture-restart/.test(body.toString()) })
      }
      const headers = Object.fromEntries(Object.entries(request.headers).filter(([key, value]) => typeof value === 'string' && !['host', 'connection', 'content-length'].includes(key)))
      if (production) headers['x-forwarded-proto'] = 'https'
      const upstream = await fetch(server.url + request.url, { method: request.method, headers, ...(body.length ? { body } : {}) })
      if (restart && restartPosts.length === 2 && upstream.ok) {
        await upstream.arrayBuffer()
        lostReceipt = true
        response.destroy()
        return
      }
      const viewer = upstream.headers.get('x-tcf-network-viewer')
      response.writeHead(upstream.status, { 'Content-Type': 'application/json', ...(viewer ? { 'X-TCF-Network-Viewer': viewer } : {}) }).end(Buffer.from(await upstream.arrayBuffer()))
      return
    }
    response.writeHead(404).end('{}')
  } catch { response.writeHead(500).end('{}') }
})
let supervisor, desktop
try {
  await new Promise(done => proxy.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${proxy.address().port}`, api = origin + '/api/v1'
  if (production) {
    const insecure = await server.call('/network-monitor-control', { token: desktopToken })
    assert.equal(insecure.status, 403)
    assert.match(insecure.body.error.message, /requires HTTPS/)
  }
  const collectorApp = join(folder, 'collector'), roaming = join(folder, 'roaming')
  const profile = join(roaming, 'TCF Attendance Collector Live Local')
  await mkdir(join(collectorApp, 'runtime'), { recursive: true })
  await mkdir(profile, { recursive: true })
  const collectorSource = resolve('../../attendance-collector')
  for (const name of ['src', 'scripts', 'vendor', 'Start Data Service.ps1', 'package.json']) {
    await cp(join(collectorSource, name), join(collectorApp, name), { recursive: true })
  }
  await cp(process.execPath, join(collectorApp, 'runtime/node.exe'))
  await writeFile(join(collectorApp, 'target.json'), JSON.stringify({ environment: 'local', apiUrl: api }))
  // Only this isolated copy can redirect collector sign-in. Block collection routing entirely.
  const centralPath = join(collectorApp, 'src/central.mjs')
  await writeFile(centralPath, (await readFile(centralPath, 'utf8')).replace('request=fetch,', `request=(url,init)=>fetch(url===LOGIN_URL?${JSON.stringify(origin+'/api/auth/login')}:url,init),`))
  const lanPath = join(collectorApp, 'src/office-lan.mjs')
  await writeFile(lanPath, (await readFile(lanPath, 'utf8')).replace('export const routes=()=>readRoutes();','export const routes=async()=>[];'))

  const store = new ConsoleSecrets(profile)
  store.setMany({ session: { apiUrl: api, expiresAt: new Date(Date.now() + 600_000).toISOString(), token: collectorToken },
    controlKey: randomBytes(32).toString('base64url'), restartVerifier: await passwordVerifier('fixture-restart-correct'), restartKeys: restartKeys() })
  store.close()
  const scans = new Queue(join(profile, 'attendance.sqlite'))
  scans.enqueue([{ deviceUserId: 'RESTART-FIXTURE', recordTime: new Date().toISOString() }])
  const attendanceBatch = scans.batch(); scans.close()
  const network = new NetworkQueue(join(profile, 'network.sqlite'))
  network.enqueue({ id: crypto.randomUUID(), observedAt: new Date().toISOString(), devices: [] })
  const networkBatch = network.batch(), collectorId = network.get('collectorId'); network.close()

  const env = { ...process.env, APPDATA: roaming, TCF_CONNECT_LOCAL_PROFILE: '1', TCG_WORKSPACE_API_URL: origin,
    TCF_CONNECT_API_URL: api, TCF_RESTART_SMOKE_URL: origin, TCF_RESTART_SMOKE_EVIDENCE: evidence, TCF_RESTART_SMOKE_MODE: production ? 'production' : 'local' }
  delete env.ELECTRON_RUN_AS_NODE
  supervisor = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(collectorApp, 'Start Data Service.ps1'), '-Background'], { env, windowsHide: true, stdio: 'ignore' })
  const readCollector = () => server.db.one('SELECT ready,generation FROM network_collector_control WHERE id=$1', [collectorId])
  const startupLimit = Date.now() + 20_000
  let initial = await readCollector()
  while (!initial?.ready && Date.now() < startupLimit && supervisor.exitCode === null) { await delay(150); initial = await readCollector() }
  assert.equal(initial?.ready, true, 'Isolated Data Service must enroll and report ready')

  desktop = spawn(resolve('../../app/node_modules/electron/dist/electron.exe'), [resolve('../../app/scripts/smoke-data-service-restart.cjs')], { cwd: resolve('../../app'), env, windowsHide: true, stdio: 'inherit' })
  const desktopCode = await new Promise((done, fail) => {
    const deadline = setTimeout(() => { desktop.kill(); fail(new Error('Desktop smoke deadline')) }, 105_000)
    desktop.once('error', fail)
    desktop.once('exit', code => { clearTimeout(deadline); done(code) })
  })
  assert.equal(desktopCode, 0)
  const commands = await server.db.query(`SELECT state,kind,expected_generation AS "oldGeneration",completed_generation AS "newGeneration",
    accepted_at AS "acceptedAt",completed_at AS "completedAt",sealed_password AS "sealedPassword"
    FROM network_collector_commands WHERE collector_id=$1 ORDER BY requested_at`, [collectorId])
  assert.equal(commands.length, 3)
  assert.deepEqual(commands.map(row => [row.kind, row.state]), [['restart','failed'], ['restart','completed'], ['credentials','completed']])
  assert.ok(commands.slice(0, 2).every(row => row.oldGeneration === initial.generation && row.sealedPassword === null))
  assert.equal(commands[0].acceptedAt, null)
  assert.ok(commands[1].acceptedAt && commands[1].completedAt)
  assert.notEqual(commands[1].newGeneration, initial.generation)
  assert.equal(commands[2].oldGeneration, commands[1].newGeneration)
  assert.equal(commands[2].newGeneration, commands[1].newGeneration)
  assert.equal(commands[2].sealedPassword, null)
  assert.equal((await readCollector()).generation, commands[1].newGeneration)
  assert.equal(restartPosts.length, 2)
  assert.equal(lostReceipt, true, 'A lost response after queue commit must be resolved by command ID')
  assert.ok(restartPosts.every(row => !row.containsFixturePassword && row.keys.join(',') === 'collectorId,commandId,expectedGeneration,expiresAt,sealedPassword' && row.cipherKeys.join(',') === 'data,key,nonce,tag'))
  assert.deepEqual(deviceAttempts, [])

  const status = JSON.parse(await readFile(join(profile, 'console-status.json'), 'utf8'))
  const updateId = crypto.randomUUID()
  await writeFile(join(profile, 'console-update-request.json'), JSON.stringify({ operation: 'prepare-update', id: updateId, installRoot: collectorApp, expiresAt: new Date(Date.now() + 30_000).toISOString() }))
  const stopLimit = Date.now() + 12_000
  while (supervisor.exitCode === null && Date.now() < stopLimit) await delay(120)
  assert.equal(supervisor.exitCode, 0, 'Fixture supervisor must stop gracefully')
  const ack = JSON.parse(await readFile(join(profile, 'console-update-ack.json'), 'utf8'))
  assert.equal(ack.id, updateId); assert.equal(ack.stopped, true); assert.equal(ack.generation, status.generation)
  const replaced = new ConsoleSecrets(profile)
  assert.equal(replaced.get('login')?.username, 'TEST9903')
  assert.equal(replaced.get('pendingCredential'), null)
  replaced.close()
  const afterScans = new Queue(join(profile, 'attendance.sqlite')); assert.deepEqual(afterScans.batch(), attendanceBatch); afterScans.close()
  const afterNet = new NetworkQueue(join(profile, 'network.sqlite')); assert.deepEqual(afterNet.batch(), networkBatch); afterNet.close()
  await writeFile(join(evidence, 'e2e.json'), JSON.stringify({ checkedAt: new Date().toISOString(), mode: production ? 'production-fixture' : 'local', commands, restartPosts, lostReceiptRecovered: true, preservedQueues: true, deviceRequests: 0 }, null, 2))
  console.log(`${production ? 'Production-mode' : 'Local'} desktop, API and PowerShell Data Service passed. Wrong password: rejected. Correct password: new ready generation. Both queues preserved.`)
} finally {
  if (desktop?.exitCode === null) desktop.kill()
  if (supervisor?.exitCode === null) {
    // Bound cleanup to this test process and its isolated worker. No installed instance is stopped.
    const profile = join(folder, 'roaming', 'TCF Attendance Collector Live Local')
    await writeFile(join(profile, 'console-update-request.json'), JSON.stringify({ operation: 'prepare-update', id: crypto.randomUUID(), installRoot: join(folder, 'collector'), expiresAt: new Date(Date.now() + 30_000).toISOString() })).catch(() => {})
    const deadline = Date.now() + 8_000
    while (supervisor.exitCode === null && Date.now() < deadline) await delay(120)
    if (supervisor.exitCode === null) supervisor.kill()
  }
  await new Promise(done => proxy.close(done))
  await server.close()
}

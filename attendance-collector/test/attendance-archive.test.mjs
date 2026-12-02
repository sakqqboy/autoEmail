import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AttendanceArchive } from '../src/attendance-archive.mjs'
import { readIapfArchive, parseIapfArchive } from '../src/iapf-archive-reader.mjs'
import { Queue } from '../src/queue.mjs'

const scan = { deviceUserId: '0007', recordTime: '2026-11-20T08:30:00+07:00', status: 1, punch: 0 }
const response = records => JSON.stringify({ ok: true, complete: true, loadResult: 1, endResult: -7, recordsRead: records.length, records })

test('acknowledged TCF rows backfill locally, IAPF stays distinct, and a restart deduplicates repeated scans', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'tcf-archive-fixture-'))
  const queue = new Queue(join(folder, 'attendance.sqlite'))
  queue.enqueue([scan])
  const batch = queue.batch()
  queue.acknowledge({ protocol: 1, terminalId: 'tcf', collectorId: batch.collectorId, batchId: batch.batchId, received: 1, added: 1 })
  const file = join(folder, 'attendance-archive.sqlite')
  let archive = new AttendanceArchive(file)
  archive.save('tcf', queue.archivedScans())
  archive.save('iapf', parseIapfArchive(response([{ ...scan, deviceUserId: '0007  ' }, { ...scan, deviceUserId: ' '.repeat(16) }])))
  archive.close()
  archive = new AttendanceArchive(file)
  assert.equal(archive.save('tcf', [scan]), 0)
  assert.equal(archive.save('iapf', [scan]), 0)
  assert.deepEqual(archive.counts(), { tcf: 1, iapf: 2 })
  assert.deepEqual(archive.db.prepare("SELECT device_user_id FROM records WHERE terminal='iapf' ORDER BY device_user_id").all().map(row => row.device_user_id), ['', '0007'])
  assert.equal(queue.stats().pending, 0)
  assert.equal(queue.stats().total, 1)
  archive.close()
  queue.close()
})

test('IAPF reads only on its own remembered physical LAN and never commits an incomplete response', async () => {
  const signal = new AbortController().signal
  const gateway = { ip: '192.168.10.1', mac: '02-11-22-33-44-66' }
  const interfaces = () => ({ Ethernet: [{ family: 'IPv4', internal: false, address: '192.168.10.20', netmask: '255.255.255.0' }] })
  const readRoutes = async () => [{ DestinationPrefix: '192.168.10.0/24', NextHop: '0.0.0.0', RouteMetric: 1, InterfaceAlias: 'Ethernet', PhysicalAdapter: true, Gateways: [gateway] }]
  let reads = 0
  const options = { signal, commKey: 123, interfaces, readRoutes, reader: async () => { reads++; return response([scan]) } }
  await assert.rejects(readIapfArchive({ ...options, trustedNetworks: [] }), /remembered IAPF office LAN/)
  assert.equal(reads, 0)
  const trustedNetworks = [{ subnet: '192.168.10.0/24', gatewayIp: gateway.ip, gatewayMac: gateway.mac }]
  assert.deepEqual(await readIapfArchive({ ...options, trustedNetworks }), [scan])
  assert.throws(() => parseIapfArchive(JSON.stringify({ ...JSON.parse(response([scan])), complete: false })), /complete/)
  assert.equal(reads, 1)
})

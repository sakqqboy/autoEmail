import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

const itToken = 't-server-reader'
const collectorId = randomUUID()
const noDeviceIo = vi.fn(async () => { throw Error('Unexpected device transport') })
let server: TestServer

beforeAll(async () => {
  await freshDatabase()
  server = await startServer({NODE_ENV:'development'},
    {networkMonitorDependencies:{serverReaderTransport:noDeviceIo}})
  server.directory.set([person({tcgUserId:'u-server-reader',department:'IT Department'}),
    person({tcgUserId:'u-other',department:'Accounting'})])
})

afterAll(async () => { await server?.close() })

it('uses authenticated office batches, keeps the latest server readings, and loads them only in the selected tab', async () => {
  const observedAt = new Date(Date.now() - 1_000).toISOString()
  const reading = {id:'tcf-server',checkedAt:observedAt,hostname:'TCFSERVER',volumes:[{name:'C:',totalBytes:1000,usedBytes:400,freeBytes:600}],vpn:null}
  const vpn = {ready:true,activeConnections:2,protocols:['L2TP/IPsec']}
  const vpnReading = {id:'vpn',checkedAt:observedAt,hostname:'VPNHOST',volumes:[],vpn}
  const batch = (servers:unknown[], at=observedAt) => ({
    protocol:1, collectorId, batchId:randomUUID(), snapshots:[{id:randomUUID(),observedAt:at,devices:[],servers}]
  })
  const upload = (body:unknown, token=itToken) => server.call('/network-monitor/office-collector/batches',{method:'POST',body,token})
  expect((await upload(batch([reading]),'t-other')).status).toBe(403)
  expect((await upload(batch([{...reading,volumes:[]}]))).status).toBe(400)
  expect((await upload(batch([reading,reading]))).status).toBe(400)
  expect((await upload(batch([{...reading,checkedAt:new Date(Date.now()+60_000).toISOString()}]))).status).toBe(400)
  const current = batch([reading,vpnReading])
  const first = await upload(current)
  expect(first.status).toBe(200)
  expect((await upload(current)).body.data).toEqual(first.body.data)
  const old = new Date(Date.now()-120_000).toISOString()
  expect((await upload(batch([{...reading,checkedAt:old,volumes:[{name:'C:',totalBytes:1000,usedBytes:500,freeBytes:500}]}],old))).status).toBe(200)

  const visible = await server.call('/network-monitor/live?section=servers',{token:itToken})
  expect(visible.status).toBe(200)
  expect(visible.body.data).toMatchObject({servers:[
    {id:'tcf-server',checkedAt:observedAt,status:'ready',volumes:reading.volumes,storageTrend:{averageBytesPerDay:null}},
    {id:'tcf-nas',status:'not-configured'},
    {id:'vpn',status:'ready',vpn}
  ]})
  expect((await server.call('/network-monitor/live?section=internet',{token:itToken})).body.data).not.toHaveProperty('servers')
  await server.db.transaction({userId:null},c=>c.query("UPDATE network_office_server_telemetry SET observed_at=now()-interval '2 minutes'"))
  expect((await server.call('/network-monitor/live?section=servers',{token:itToken})).body.data).toMatchObject({
    servers:[{id:'tcf-server',status:'unavailable',volumes:[]},{id:'tcf-nas'},{id:'vpn'}]
  })
  expect(noDeviceIo).not.toHaveBeenCalled()
})

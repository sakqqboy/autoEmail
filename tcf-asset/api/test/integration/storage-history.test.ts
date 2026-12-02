import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDatabase } from '../../src/db/pool.ts'
import { recordStorageReading } from '../../src/modules/network-monitor/storage-history.ts'
import { APP_URL, freshDatabase } from '../support/db.ts'

const db = createDatabase({databaseUrl:APP_URL()})
const start = Date.UTC(2026,10,9,3)
const day = 86_400_000
function read(server:string, days:number, used:number, capacity=1000, mount='C:') {
  return recordStorageReading(db,{id:server,hostname:server,status:'ready',error:null,vpn:null,
    checkedAt:new Date(start + days*day).toISOString(),
    volumes:[{name:mount,totalBytes:capacity,usedBytes:used,freeBytes:capacity-used}]})
}
beforeAll(async()=>{await freshDatabase()})
afterAll(async()=>{await db.close()})

it('records one hourly baseline across retried reads and forecasts from actual elapsed time',async()=>{
  await Promise.all([read('tcf-server',0,100),read('tcf-server',0,100)])
  expect((await read('tcf-server',0.01,105)).averageBytesPerDay).toBeNull()
  expect(await db.one("SELECT count(*)::int AS n FROM network_server_storage_history WHERE server_id='tcf-server'")).toEqual({n:1})
  expect((await read('tcf-server',0.99,150)).averageBytesPerDay).toBeNull()
  expect(await read('tcf-server',2.5,200)).toEqual({
    averageBytesPerDay:40, estimatedFullAt:new Date(start + 22.5*day).toISOString()})
  expect(await read('tcf-server',3,100)).toEqual({averageBytesPerDay:0,estimatedFullAt:null})
  expect(await read('tcf-server',4,80)).toEqual({averageBytesPerDay:-5,estimatedFullAt:null})
  expect((await read('tcf-server',4.01,1000)).estimatedFullAt).toBe(new Date(start + 4.01*day).toISOString())
})

it('keeps separate server baselines and starts again after volume changes and long outages',async()=>{
  expect((await read('tcf-nas',0,200)).averageBytesPerDay).toBeNull()
  expect((await read('tcf-nas',1,210)).averageBytesPerDay).toBe(10)
  expect((await read('tcf-nas',2,1500,2000)).averageBytesPerDay).toBeNull()
  expect((await read('tcf-nas',2.01,220)).averageBytesPerDay).toBeNull()
  expect((await read('tcf-nas',3.01,225)).averageBytesPerDay).toBe(5)
  expect((await read('tcf-nas',4.01,300,1000,'D:')).averageBytesPerDay).toBeNull()
  expect((await read('tcf-nas',40,400,1000,'D:')).averageBytesPerDay).toBeNull()
})

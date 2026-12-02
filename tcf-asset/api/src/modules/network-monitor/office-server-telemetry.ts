import { z } from 'zod'
import type { Client, Database } from '../../db/pool.ts'
import { OFFICE_SERVERS, serverReadingsPayload, type ServerTelemetry } from './server-readings.ts'
import { saveStorageReading } from './storage-history.ts'

export const officeServerReading = serverReadingsPayload.extend({
  id:z.enum(['tcf-server','tcf-nas','vpn']),
  checkedAt:z.iso.datetime({offset:true})
}).strict().refine(reading => {
  if (reading.id === 'vpn' && reading.vpn !== null) return reading.volumes.length === 0
  return reading.vpn === null && reading.volumes.length > 0 &&
    new Set(reading.volumes.map(volume => volume.name)).size === reading.volumes.length &&
    Number.isSafeInteger(reading.volumes.reduce((sum, volume) => sum + volume.totalBytes, 0))
}, 'The reading does not match the server role.')

export async function saveOfficeServerReading(client: Client, input: z.infer<typeof officeServerReading>): Promise<void> {
  const instant = new Date(input.checkedAt)
  const reading: ServerTelemetry = {...input,status:'ready',error:null,checkedAt:instant.toISOString()}
  const updated = await client.query(
    `INSERT INTO network_office_server_telemetry (server_id, observed_at, payload) VALUES ($1,$2,$3)
     ON CONFLICT (server_id) DO UPDATE SET observed_at=EXCLUDED.observed_at, payload=EXCLUDED.payload
     WHERE network_office_server_telemetry.observed_at < EXCLUDED.observed_at RETURNING server_id`,
    [reading.id,instant,JSON.stringify(reading)])
  // Existing trend history is defined for the office server and grouped NAS.
  // .253 can report measured storage without inventing VPN service status.
  if (updated.rowCount && reading.volumes.length && reading.id !== 'vpn') {
    reading.storageTrend = await saveStorageReading(client,reading,'office-collector-v1')
    await client.query('UPDATE network_office_server_telemetry SET payload=$2 WHERE server_id=$1',[reading.id,JSON.stringify(reading)])
  }
}

export async function officeServerReadings(db: Database, enabled: boolean): Promise<ServerTelemetry[]> {
  const snapshots = enabled ? await db.query<{payload:ServerTelemetry; observed_at:Date}>(
    'SELECT payload, observed_at FROM network_office_server_telemetry ORDER BY server_id') : []
  const now = Date.now()
  return OFFICE_SERVERS.map(server => {
    const snapshot = snapshots.find(item => item.payload.id === server.id)
    const empty = {id:server.id,hostname:'',volumes:[],vpn:null,checkedAt:null}
    if (!snapshot) return {...empty,status:'not-configured',error:'Waiting for server readings from the office collector.'}
    const age = now - +snapshot.observed_at
    if (age < -5_000 || age >= 90_000)
      return {...empty,checkedAt:snapshot.observed_at.toISOString(),status:'unavailable',error:'The last server reading is stale.'}
    return snapshot.payload
  })
}

import { createHash } from 'node:crypto'
import type { Client, Database } from '../../db/pool.ts'
import type { ServerTelemetry } from './server-readings.ts'

const DAY = 86_400_000
const HOUR = DAY / 24

export interface StorageTrend {
  averageBytesPerDay: number | null
  estimatedFullAt: string | null
}

interface Sample {
  sampled_at: Date
  used_bytes: string
  volume_layout: string
}

export async function recordStorageReading(db:Database, reading:ServerTelemetry):Promise<StorageTrend> {
  return db.transaction({userId:null,traceId:'network-monitor:storage-history'}, client => saveStorageReading(client,reading))
}

export async function saveStorageReading(client:Client, reading:ServerTelemetry, source?: string):Promise<StorageTrend> {
  const at = new Date(reading.checkedAt!)
  const volumes = [...reading.volumes].sort((a,b) => a.name.localeCompare(b.name,'en'))
  const layout = createHash('sha256').update(JSON.stringify([reading.hostname, volumes.map(v => [v.name,v.totalBytes]), ...(source ? [source] : [])])).digest('hex')
  const used = volumes.reduce((sum,v) => sum + v.usedBytes, 0)
  const free = volumes.reduce((sum,v) => sum + v.freeBytes, 0)
  // Separate workers and retries can report the same server, including through different NAS IPs.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['storage-history/' + reading.id])
  const last = (await client.query<Sample>(`
      SELECT sampled_at, volume_layout FROM network_server_storage_history
      WHERE server_id=$1 AND sampled_at<=$2 ORDER BY sampled_at DESC LIMIT 1`, [reading.id,at])).rows[0]
  if (!last || last.volume_layout !== layout || Math.floor(+last.sampled_at / HOUR) !== Math.floor(+at / HOUR)) {
    await client.query(`
        INSERT INTO network_server_storage_history (server_id,sampled_at,volume_layout,used_bytes)
        VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [reading.id,at,layout,used])
  }
  // A mount change starts a new series, even if the previous layout later returns.
  const baseline = (await client.query<Sample>(`
      SELECT sampled_at,used_bytes FROM network_server_storage_history
      WHERE server_id=$1 AND volume_layout=$3 AND sampled_at BETWEEN $2 AND $4
        AND sampled_at > COALESCE((
          SELECT max(sampled_at) FROM network_server_storage_history
          WHERE server_id=$1 AND volume_layout<>$3 AND sampled_at BETWEEN $2 AND $4
        ), '-infinity'::timestamptz)
      ORDER BY sampled_at LIMIT 1`, [reading.id,new Date(+at - 30 * DAY),layout,at])).rows[0]
  const days = baseline ? (+at - +baseline.sampled_at) / DAY : 0
  const average = baseline && days >= 1 ? (used - Number(baseline.used_bytes)) / days : null
  let fullAt: string | null = null
  if (free === 0) fullAt = at.toISOString()
  else if (average !== null && average > 0) {
    const projected = new Date(+at + free / average * DAY)
    if (projected.getUTCFullYear() <= 9999) fullAt = projected.toISOString()
  }
  return {averageBytesPerDay:average, estimatedFullAt:fullAt}
}

import { z } from 'zod'
import type { Database } from '../../db/pool.ts'
import type { NetworkLiveState } from './network-monitor.types.ts'

const sample = z.object({
  at: z.iso.datetime({offset:true}),
  reachable: z.boolean(),
  latencyMs: z.number().int().min(0).max(10000).nullable(),
  downloadMbps: z.number().min(0).max(100000).nullable()
}).strict().refine(row => row.reachable ? row.latencyMs !== null : row.latencyMs === null && row.downloadMbps === null)

export const officeInternetUpload = z.object({
  ip: z.ipv4().refine(ip => /^192\.168\.1\./.test(ip) && !ip.endsWith('.0') && !ip.endsWith('.255')),
  hostname: z.string().trim().min(1).max(120),
  samples: z.array(sample).min(1).max(100)
}).strict()

export async function storedOfficeInternet(db: Database): Promise<Pick<NetworkLiveState, 'samples'|'internetSource'>> {
  const latest = await db.one<{at: Date; received: Date; hostname: string; ip: string; collector: string}>(`
    SELECT measured_at AS at, received_at AS received, hostname, host(source_ip) AS ip, collector_id AS collector
    FROM network_office_internet_readings ORDER BY measured_at DESC,collector_id LIMIT 1`)
  const rows = latest ? await db.query<{at: Date; reachable: boolean; latencyMs: number|null; downloadMbps: number|null}>(`
    SELECT measured_at AS at, reachable, latency_ms AS "latencyMs", download_mbps AS "downloadMbps"
    FROM network_office_internet_readings WHERE source_ip=$1::inet AND collector_id=$3
      AND measured_at BETWEEN $2::timestamptz - interval '7 minutes' AND $2::timestamptz
      AND measured_at > now() - interval '7 minutes' ORDER BY measured_at`, [latest.ip, latest.at, latest.collector]) : []
  const age = latest ? Date.now() - latest.at.getTime() : Infinity
  return { samples: rows.map(row => ({...row, at:row.at.toISOString()})), internetSource: {
    expectedIp:latest?.ip ?? null, hostname:latest?.hostname ?? null, status:!latest ? 'waiting' : age < 30000 ? 'online' : 'stale',
    lastSeenAt:latest?.received.toISOString() ?? null, lastSampleAt:latest?.at.toISOString() ?? null,
    error:!latest ? 'Waiting for the first Office Collector Internet reading.' : age >= 30000 ? 'Office Collector has no current Internet reading.' : null
  }}
}

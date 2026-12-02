import type { PoolClient } from 'pg'
import type { Database } from '../../db/pool.ts'
import type { HpeDevice, HpeState, OfficeRadioHistory } from './network-monitor.types.ts'

const windowMinutes = 30
type Band = '2.4 GHz' | '5 GHz' | '6 GHz'
interface Reading { device: string; band: Band; busyPercent: number | null }
const bands = new Map<string, Band>([['2.4ghz', '2.4 GHz'], ['5ghz', '5 GHz'], ['6ghz', '6 GHz']])
const deviceKey = (device: HpeDevice): string => `${device.siteId}/${device.id}`

function radioReadings(devices: HpeDevice[]): Reading[] {
  return devices.filter(device => device.kind === 'ACCESS_POINT').flatMap(device =>
    device.radios.flatMap(radio => {
      const band = bands.get(radio.band.toLowerCase().replace(/\s+/g, ''))
      if (!band) return []
      const online = /^(up|online)$/i.test(device.status)
      const busy = radio.utilization
      return [{ device: deviceKey(device), band, busyPercent: online && busy !== null && busy >= 0 && busy <= 100 ? busy : null }]
    })
  )
}

/** The collector may upload a cached HPE snapshot again. Retain its original measurement time. */
export async function recordOfficeRadioHistory(client: PoolClient, collectorId: string, hpe: HpeState): Promise<void> {
  if (!hpe.connected || hpe.error || !hpe.lastSyncAt) return
  const readings = radioReadings(hpe.devices)
  if (!readings.length) return
  await client.query(`INSERT INTO network_office_radio_history (collector_id, measured_at, readings)
    VALUES ($1, $2, $3) ON CONFLICT (collector_id, measured_at) DO NOTHING`,
  [collectorId, hpe.lastSyncAt, JSON.stringify(readings)])
}

export async function readOfficeRadioHistory(db: Database): Promise<OfficeRadioHistory> {
  const end = new Date()
  const start = new Date(end.getTime() - windowMinutes * 60_000)
  const source = await db.one<{collector_id: string; payload: HpeState}>(
    "SELECT collector_id, payload FROM network_office_sources WHERE source = 'hpe'")
  const devices = source?.payload.devices.filter(device => device.kind === 'ACCESS_POINT')
    .sort((a, b) => (a.ip ?? a.name).localeCompare(b.ip ?? b.name, 'en', { numeric: true })) ?? []
  const rows = source ? await db.query<{measured_at: Date; readings: Reading[]}>(`
    SELECT measured_at, readings FROM network_office_radio_history
    WHERE collector_id = $1 AND measured_at BETWEEN $2 AND $3 ORDER BY measured_at`,
  [source.collector_id, start, end]) : []

  const points = new Map<string, Array<{at: string; busyPercent: number | null}>>()
  for (const row of rows) {
    const at = row.measured_at.toISOString()
    for (const reading of row.readings) {
      const key = `${reading.device}/${reading.band}`
      const series = points.get(key) ?? []
      series.push({at, busyPercent: reading.busyPercent})
      points.set(key, series)
    }
  }
  return { from: start.toISOString(), to: end.toISOString(), accessPoints: devices.map(device => {
    const id = deviceKey(device)
    const reported = new Set(radioReadings([device]).map(radio => radio.band))
    const available = [...bands.values()].filter(band => reported.has(band) || points.has(`${id}/${band}`))
    return { id, name: device.name, ip: device.ip, radios: available.map(band => ({
      band, points: points.get(`${id}/${band}`) ?? []
    })) }
  }) }
}

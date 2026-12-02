import { join } from 'node:path'
import { atomicWrite } from './console-secrets.mjs'

const clean = value => value == null ? null : String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 200)
const time = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : null
export const bangkokDate = value => new Date(new Date(value).getTime() + 7 * 3600000).toISOString().slice(0, 10)

// Called by the existing worker status cycle. Viewers never open the queue or
// make requests. Unknown/denied permission never exports individual scans.
export function consoleMonitors({ root, queue, archive, version = null, now = () => new Date(), onError = () => {} }) {
  let cacheKey, cached
  return function publish({ network = {}, attendance = {}, attendanceAllowed, localStore, stopped = false, controlError = null }) {
    try {
    const at = now(), date = bangkokDate(at)
    const permission = attendanceAllowed === true ? 'allowed' : attendanceAllowed === false ? 'denied' : 'unknown'
    let daily = { total: null, rows: [] }
    if (permission === 'allowed') {
      const key = `${date}:${localStore&&archive?archive.counts().tcf:attendance.total}`
      if (key !== cacheKey) { cached = localStore&&archive?archive.dailyScans(date):queue.dailyScans(date); cacheKey = key }
      daily = cached
    } else { cacheKey = null; cached = null }
    const result = {
      version: 1, updatedAt: at.toISOString(), service: { state: stopped ? 'stopped' : 'running', version, notice: clean(controlError) },
      network: { running: network.running === true && network.paused !== true, lastReadAt: time(network.lastReadAt), lastSentAt: time(network.lastSentAt),
        pending: network.pending ?? null, error: clean(network.error), uploadError: clean(network.uploadError) },
      ...(localStore ? { localStore: { running: localStore.running === true, history: localStore.history,
        scanner: { total: localStore.scanner.total, lastReadAt: time(localStore.scanner.lastReadAt),
          earliestScanAt: time(localStore.scanner.earliestScanAt), latestScanAt: time(localStore.scanner.latestScanAt), error: clean(localStore.scanner.error) },
        employees: { total: localStore.employees.total, stored: localStore.employees.stored,
          receivedAt: time(localStore.employees.receivedAt), error: clean(localStore.employees.error) } } } : {}),
      attendance: { permission, running: attendance.running === true, reader: clean(attendance.reader),
        lastReadAt: time(attendance.readVerifiedAt), lastScan: time(attendance.lastScan), lastSentAt: time(attendance.lastSentAt),
        pending: attendance.pending ?? null, error: clean(attendance.readerError), uploadError: clean(attendance.uploadError),
        date, source: 'TCF scanner', total: daily.total,
        archive: permission === 'allowed' && attendance.archive
          ? { tcf: attendance.archive.tcf, iapf: attendance.archive.iapf, iapfState: clean(attendance.iapfArchiveState) }
          : null,
        rows: daily.rows.map(row => ({ id: row.id, deviceUserId: clean(row.deviceUserId), recordTime: time(row.recordTime), status: row.status, punch: row.punch })) }
    }
    atomicWrite(join(root, 'console-monitors.json'), JSON.stringify(result))
    return result
    } catch {
      // A viewer-file failure must not interrupt collection or queue shutdown.
      onError()
      return null
    }
  }
}

import type { DatabaseSync } from 'node:sqlite'
import type { AttendanceScan, TerminalScan, TerminalSettings, TimeAttendancePage, TimeAttendanceQuery } from '../../shared/timeAttendance'
import { attendanceQuery, attendanceToday, DEFAULT_TERMINAL, terminalSettings } from '../../shared/timeAttendance'

export function readTerminalSettings(db: DatabaseSync, userId: string): TerminalSettings {
  const row = db.prepare('SELECT settings_json FROM time_attendance_settings WHERE user_id=?').get(userId) as { settings_json: string } | undefined
  try { return row ? terminalSettings(JSON.parse(row.settings_json)) : { ...DEFAULT_TERMINAL } }
  catch { return { ...DEFAULT_TERMINAL } }
}
export function saveTerminalSettings(db: DatabaseSync, userId: string, settings: TerminalSettings): void {
  db.prepare(`INSERT INTO time_attendance_settings(user_id,settings_json) VALUES (?,?)
    ON CONFLICT(user_id) DO UPDATE SET settings_json=excluded.settings_json`).run(userId, JSON.stringify(terminalSettings(settings)))
}
export function storeTerminalScans(db: DatabaseSync, settings: TerminalSettings, scans: TerminalScan[]): number {
  const insert = db.prepare(`INSERT OR IGNORE INTO time_attendance_scans
    (device_ip,device_port,user_id,device_uid,scanned_at,verify_status,punch)
    VALUES (?,?,?,?,?,?,?)`)
  db.exec('BEGIN IMMEDIATE')
  try {
    let added = 0
    for (const row of scans) {
      added += Number(insert.run(settings.ip, settings.port, row.userId, row.uid, row.scannedAt, row.status, row.punch).changes)
    }
    db.exec('COMMIT')
    return added
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
const personMatch = `(p.device_user_id=time_attendance_scans.user_id OR (p.device_user_id IS NULL AND upper(p.employee_code)=upper(time_attendance_scans.user_id)))`
function selection(input: TimeAttendanceQuery, owner?: string): { where: string; values: (string | number)[] } {
  const q = attendanceQuery(input)
  const parts = ['device_ip=?', 'device_port=?'], values: (string | number)[] = [q.ip, q.port]
  if (q.from) { parts.push('scanned_at>=?'); values.push(q.from + 'T00:00:00') }
  if (q.to) { parts.push('scanned_at<=?'); values.push(q.to + 'T23:59:59') }
  if (q.search) {
    parts.push(`(instr(user_id,?)>0 OR instr(device_uid,?)>0${owner ? ` OR EXISTS(SELECT 1 FROM directory_cached_people p WHERE p.owner_id=? AND ${personMatch} AND instr(lower(p.full_name),lower(?))>0)` : ''})`)
    values.push(q.search, q.search, ...(owner ? [owner, q.search] : []))
  }
  return { where: parts.join(' AND '), values }
}
export function terminalScanRows(db: DatabaseSync, input: TimeAttendanceQuery, all = false, owner?: string): AttendanceScan[] {
  const q = attendanceQuery(input), { where, values } = selection(q, owner)
  const limit = all ? '' : ' LIMIT ? OFFSET ?'
  return db.prepare(`SELECT id,user_id AS userId,device_uid AS uid,scanned_at AS scannedAt,
    verify_status AS status,punch,device_ip AS deviceIp,device_port AS devicePort,
    ${owner ? `(SELECT CASE WHEN count(*)=1 THEN max(p.full_name) ELSE NULL END FROM directory_cached_people p WHERE p.owner_id=? AND ${personMatch})` : 'NULL'} AS employeeName
    FROM time_attendance_scans WHERE ${where} ORDER BY scanned_at DESC,id DESC${limit}`)
    .all(...(owner ? [owner] : []), ...values, ...(all ? [] : [q.limit, q.offset])) as unknown as AttendanceScan[]
}
export function terminalScanPage(db: DatabaseSync, input: TimeAttendanceQuery, now = new Date(), owner?: string): TimeAttendancePage {
  const q = attendanceQuery(input), { where, values } = selection(q, owner)
  const today = attendanceToday(now)
  const total = (db.prepare(`SELECT count(*) AS n FROM time_attendance_scans WHERE ${where}`).get(...values) as { n: number }).n
  const summary = db.prepare(`SELECT count(*) AS total,
    coalesce(sum(substr(scanned_at,1,10)=?),0) AS today,
    count(DISTINCT CASE WHEN substr(scanned_at,1,10)=? THEN user_id END) AS peopleToday
    FROM time_attendance_scans WHERE device_ip=? AND device_port=?`).get(today, today, q.ip, q.port) as { total: number; today: number; peopleToday: number }
  const hours = db.prepare(`SELECT substr(scanned_at,12,2) AS hour,count(*) AS n
    FROM time_attendance_scans WHERE device_ip=? AND device_port=? AND substr(scanned_at,1,10)=?
    GROUP BY hour`).all(q.ip, q.port, today) as { hour: string; n: number }[]
  const hourly = Array.from({ length: 24 }, () => 0)
  for (const row of hours) { const hour = Number(row.hour); if (hour >= 0 && hour < 24) hourly[hour] = row.n }
  return { records: terminalScanRows(db, q, false, owner), total, summary: { ...summary, hourly } }
}

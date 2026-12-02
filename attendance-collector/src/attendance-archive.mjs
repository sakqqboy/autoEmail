import { DatabaseSync } from 'node:sqlite'

export class AttendanceArchive {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS records (
        terminal TEXT NOT NULL CHECK(terminal IN ('tcf','iapf')),
        device_user_id TEXT NOT NULL,
        record_time TEXT NOT NULL,
        status INTEGER NOT NULL,
        punch INTEGER NOT NULL,
        PRIMARY KEY (terminal, device_user_id, record_time, status, punch)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS read_checkpoint(terminal TEXT PRIMARY KEY,last_read_at TEXT NOT NULL,
        downloaded INTEGER NOT NULL,added INTEGER NOT NULL);`)
    this.db.exec(`CREATE TABLE IF NOT EXISTS central_history(id INTEGER PRIMARY KEY CHECK(id=1), cursor TEXT NOT NULL);`)
    if(this.db.prepare('PRAGMA user_version').get().user_version===0){
      this.db.exec('BEGIN IMMEDIATE; UPDATE records SET status=-2147483649 WHERE status=-1; UPDATE records SET punch=-2147483649 WHERE punch=-1; PRAGMA user_version=1; COMMIT;')
    }
    this.insert = this.db.prepare('INSERT OR IGNORE INTO records VALUES (?, ?, ?, ?, ?)')
    this.totals = { tcf: 0, iapf: 0 }
    for (const row of this.db.prepare('SELECT terminal, count(*) AS total FROM records GROUP BY terminal').all()) {
      this.totals[row.terminal] = row.total
    }
  }

  save(terminal, rows, { readAt } = {}) {
    if (!['tcf', 'iapf'].includes(terminal)) throw Error('Unknown scanner archive source.')
    if (readAt !== undefined && !Number.isFinite(Date.parse(readAt))) throw Error('Invalid archive read timestamp.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      let added = 0, downloaded = 0
      for (const { deviceUserId, recordTime, status = null, punch = null } of rows) {
        downloaded++
        const at = Date.parse(recordTime)
        if (typeof deviceUserId !== 'string' || deviceUserId.length > 128 || !Number.isFinite(at) ||
            [status, punch].some(value => value !== null && (!Number.isInteger(value) || value < 0 || value > 255))) {
          throw Error('Invalid attendance archive record.')
        }
        added += Number(this.insert.run(terminal, deviceUserId, new Date(at).toISOString(), status ?? -2147483649, punch ?? -2147483649).changes)
      }
      if (readAt) this.db.prepare(`INSERT INTO read_checkpoint VALUES(?,?,?,?) ON CONFLICT(terminal) DO UPDATE SET
        last_read_at=excluded.last_read_at,downloaded=excluded.downloaded,added=excluded.added`).run(terminal, readAt, downloaded, added)
      this.db.exec('COMMIT')
      this.totals[terminal] += added
      return added
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  counts() { return { ...this.totals } }

  summary(terminal) {
    if (!['tcf', 'iapf'].includes(terminal)) throw Error('Unknown scanner archive source.')
    return { ...this.db.prepare('SELECT count(*) AS total,min(record_time) AS earliestScanAt,max(record_time) AS latestScanAt FROM records WHERE terminal=?').get(terminal),
      ...this.db.prepare('SELECT last_read_at AS lastReadAt,downloaded,added FROM read_checkpoint WHERE terminal=?').get(terminal) }
  }

  historyCursor() { return this.db.prepare('SELECT cursor FROM central_history WHERE id=1').get()?.cursor ?? '0' }
  importHistory(result, expectedCursor) {
    if (!result || !Array.isArray(result.rows) || result.rows.length > 1000 || typeof result.complete !== 'boolean' ||
        !/^\d{1,18}$/.test(result.cursor) || expectedCursor !== this.historyCursor()) throw Error('Invalid history page.')
    let cursor = BigInt(expectedCursor)
    for (const row of result.rows) {
      if (!/^\d{1,18}$/.test(row.id) || BigInt(row.id) <= cursor || !['tcf','iapf'].includes(row.terminal) ||
          typeof row.deviceUserId !== 'string' || row.deviceUserId.length > 128 || !Number.isFinite(Date.parse(row.recordTime)) ||
          [row.status,row.punch].some(v => v !== null && (!Number.isInteger(v) || v < -2147483648 || v > 2147483647))) throw Error('Invalid history record.')
      cursor = BigInt(row.id)
    }
    if (String(cursor) !== result.cursor || (!result.complete && !result.rows.length)) throw Error('History cursor did not advance.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const row of result.rows) this.insert.run(row.terminal,row.deviceUserId,new Date(row.recordTime).toISOString(),row.status ?? -2147483649,row.punch ?? -2147483649)
      this.db.prepare('INSERT INTO central_history VALUES(1,?) ON CONFLICT(id) DO UPDATE SET cursor=excluded.cursor').run(result.cursor)
      this.db.exec('COMMIT')
      for (const terminal of ['tcf','iapf']) this.totals[terminal] = this.summary(terminal).total
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  dailyScans(day, limit=200) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('Invalid attendance date.')
    const start = new Date(day+'T00:00:00+07:00').toISOString(), end = new Date(Date.parse(start)+86400000).toISOString()
    const total = this.db.prepare('SELECT count(*) AS n FROM records WHERE terminal=? AND record_time>=? AND record_time<?').get('tcf',start,end).n
    const rows = this.db.prepare(`SELECT terminal||':'||device_user_id||':'||record_time||':'||status||':'||punch AS id,
      device_user_id AS deviceUserId,record_time AS recordTime,nullif(status,-2147483649) AS status,nullif(punch,-2147483649) AS punch
      FROM records WHERE terminal='tcf' AND record_time>=? AND record_time<? ORDER BY record_time DESC,device_user_id LIMIT ?`).all(start,end,Math.min(500,Math.max(1,limit)))
    return {total,rows}
  }
  close() { this.db.close() }
}

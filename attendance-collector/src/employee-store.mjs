import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { CENTRAL_API } from './target.mjs'

// Mirror the TCF Connect directory, including inactive employees. Missing rows
// are retained as historical records, never inferred to have resigned.
export class EmployeeStore {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY, external_id TEXT NOT NULL UNIQUE, employee_code TEXT,
        device_user_id TEXT, full_name TEXT NOT NULL, is_active INTEGER NOT NULL,
        payload TEXT NOT NULL, present INTEGER NOT NULL, received_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK(id=1),
        source TEXT NOT NULL, received_at TEXT NOT NULL, total INTEGER NOT NULL, sha256 TEXT NOT NULL);`)
  }

  save(rows, expectedTotal, receivedAt = new Date().toISOString()) {
    if (!Array.isArray(rows) || !Number.isInteger(expectedTotal) || expectedTotal < 0 ||
        expectedTotal > 5000 || rows.length !== expectedTotal || !Number.isFinite(Date.parse(receivedAt))) {
      throw Error('The central employee snapshot is incomplete; the previous database was retained.')
    }
    const ids = new Set(), externalIds = new Set()
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || !row.id || typeof row.externalId !== 'string' || !row.externalId ||
          typeof row.fullName !== 'string' || !row.fullName || typeof row.isActive !== 'boolean' ||
          [row.employeeCode, row.deviceUserId].some(v => v != null && typeof v !== 'string') ||
          ids.has(row.id) || externalIds.has(row.externalId)) throw Error('Invalid central employee snapshot; the previous database was retained.')
      ids.add(row.id); externalIds.add(row.externalId)
    }
    const payload = JSON.stringify(rows)
    if (Buffer.byteLength(payload) > 16 * 1024 * 1024) throw Error('The employee snapshot exceeds the local database limit.')
    const insert = this.db.prepare(`INSERT INTO employees VALUES(?,?,?,?,?,?,?,1,?)
      ON CONFLICT(id) DO UPDATE SET external_id=excluded.external_id,employee_code=excluded.employee_code,
      device_user_id=excluded.device_user_id,full_name=excluded.full_name,is_active=excluded.is_active,
      payload=excluded.payload,present=1,received_at=excluded.received_at`)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.exec('UPDATE employees SET present=0')
      for (const row of rows) insert.run(row.id, row.externalId, row.employeeCode ?? null, row.deviceUserId ?? null,
        row.fullName, Number(row.isActive), JSON.stringify(row), receivedAt)
      this.db.prepare(`INSERT INTO snapshot VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        source=excluded.source,received_at=excluded.received_at,total=excluded.total,sha256=excluded.sha256`)
        .run(CENTRAL_API + '/workspace/directory/employees', receivedAt, rows.length, createHash('sha256').update(payload).digest('hex'))
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
    return this.status()
  }

  status() {
    const row = this.db.prepare('SELECT source,received_at AS receivedAt,total,sha256 FROM snapshot WHERE id=1').get()
    return { total: row?.total ?? null, stored: this.db.prepare('SELECT count(*) AS n FROM employees').get().n,
      receivedAt: row?.receivedAt ?? null, source: row?.source ?? null, sha256: row?.sha256 ?? null }
  }
  scannerEmployees(deviceUserId, entityId) {
    if (typeof deviceUserId !== 'string' || typeof entityId !== 'string' || !entityId) throw Error('Exact scanner and company identities are required.')
    return this.db.prepare("SELECT payload FROM employees WHERE present=1 AND device_user_id=? AND json_extract(payload,'$.externalEntityId')=?")
      .all(deviceUserId, entityId).map(row => JSON.parse(row.payload))
  }
  close() { this.db.close() }
}

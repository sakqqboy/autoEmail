import type { DatabaseSync } from 'node:sqlite'
import type { StoredEmployee } from '../../shared/organization'

export function cachedDirectory<T>(
  db: DatabaseSync,
  owner: string,
  resource: string
): T | undefined {
  const row = db
    .prepare(
      'SELECT value_json FROM directory_cache WHERE owner_id=? AND resource=?'
    )
    .get(owner, resource) as { value_json: string } | undefined
  if (!row) return undefined
  try {
    return JSON.parse(row.value_json) as T
  } catch {
    return undefined
  }
}
export function cacheDirectory(
  db: DatabaseSync,
  owner: string,
  resource: string,
  value: unknown
): void {
  if (resource === 'employees' && !Array.isArray(value)) throw new Error('The shared employee directory returned invalid data.')
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      `INSERT INTO directory_cache(owner_id,resource,value_json,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(owner_id,resource) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`
    ).run(owner, resource, JSON.stringify(value))
    if (resource === 'employees') {
      db.prepare('DELETE FROM directory_cached_people WHERE owner_id=?').run(
        owner
      )
      const insert = db.prepare(
        'INSERT INTO directory_cached_people(owner_id,external_id,employee_code,device_user_id,full_name) VALUES(?,?,?,?,?)'
      )
      for (const person of value as StoredEmployee[])
        insert.run(
          owner,
          person.externalId,
          person.employeeCode,
          person.deviceUserId?.trim() || null,
          person.fullName
        )
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

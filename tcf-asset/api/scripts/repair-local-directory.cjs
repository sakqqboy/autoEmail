/**
 * Restore local active flags from the last shared directory snapshot.
 * Dry-run by default. Run with --apply only after closing TCF Connect.
 * The live TCG Workspace response is not consulted: its current two-person
 * answer is the reason this repair is needed.
 */
const { execFileSync } = require('node:child_process')
const { mkdir } = require('node:fs/promises')
const { join, resolve } = require('node:path')
const { DatabaseSync, backup } = require('node:sqlite')
const pg = require('pg')

async function main() {
  const root = process.env.APPDATA
  if (!root || !process.env.DATABASE_URL) throw new Error('APPDATA and DATABASE_URL are required.')
  const dbPath = resolve(root, 'tcf-connect', 'tcf-connect.sqlite3')
  const local = new DatabaseSync(dbPath, { readOnly: true })
  const localRows = local.prepare('SELECT external_id, status, is_active FROM employees').all()
  const central = new pg.Client({ connectionString: process.env.DATABASE_URL })
  let centralRows
  try {
    await central.connect()
    centralRows = (await central.query(
      'SELECT p.external_id, u.is_active FROM workspace_employee_profiles p JOIN users u ON u.id = p.user_id'
    )).rows
  } finally {
    await central.end().catch(() => undefined)
  }
  const byId = new Map(centralRows.map((row) => [row.external_id, row.is_active]))
  if (localRows.length < 20 || localRows.length !== centralRows.length ||
      localRows.some((row) => !byId.has(row.external_id))) {
    local.close()
    throw new Error('Local and shared directories do not contain the same employees; no repair was made.')
  }
  const restore = localRows.filter((row) => byId.get(row.external_id) && !row.is_active && row.status === 'Active')
  const otherMismatch = localRows.filter((row) => byId.get(row.external_id) !== Boolean(row.is_active) && !restore.includes(row))
  console.log(JSON.stringify({ local: localRows.length, shared: centralRows.length,
    restoreActive: restore.length, otherMismatch: otherMismatch.length, applied: false }))
  if (!process.argv.includes('--apply')) {
    local.close()
    return
  }
  if (otherMismatch.length > 0) {
    local.close()
    throw new Error('Unexpected status differences need manual review; no repair was made.')
  }
  const running = execFileSync('tasklist', ['/NH', '/FO', 'CSV', '/FI', 'IMAGENAME eq TCF Connect.exe'], {
    encoding: 'utf8', windowsHide: true
  })
  if (/"TCF Connect\.exe"/i.test(running)) {
    local.close()
    throw new Error('TCF Connect is open. Close it before repairing the local directory.')
  }
  const backups = resolve(root, 'tcf-connect', 'backups')
  await mkdir(backups, { recursive: true })
  const backupPath = join(backups, `directory-before-repair-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite3`)
  await backup(local, backupPath)
  local.close()

  const writable = new DatabaseSync(dbPath)
  writable.exec('BEGIN IMMEDIATE')
  try {
    const update = writable.prepare(
      `UPDATE employees SET is_active = 1, updated_at = ?
       WHERE external_id = ? AND is_active = 0 AND status = 'Active'`
    )
    const now = new Date().toISOString()
    let changed = 0
    for (const row of restore) changed += update.run(now, row.external_id).changes
    if (changed !== restore.length) throw new Error('The local directory changed during repair; rolling back.')
    writable.exec('COMMIT')
    console.log(JSON.stringify({ restored: changed, backup: backupPath, applied: true }))
  } catch (error) {
    writable.exec('ROLLBACK')
    throw error
  } finally {
    writable.close()
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1 })

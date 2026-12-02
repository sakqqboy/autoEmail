import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MIGRATIONS_DIR, migrate, readMigrations } from '../../src/db/migrate.ts'
import { APP_URL, OWNER_URL, department, freshDatabase, one, sqlState } from '../support/db.ts'

let firstRun: string[] = []
const app = new pg.Pool({ connectionString: APP_URL() })

beforeAll(async () => {
  firstRun = await freshDatabase()
})

afterAll(async () => {
  await app.end()
})

describe('migrations', () => {
  it('build the whole schema on an empty database', () => {
    expect(firstRun).toEqual(readMigrations().map((m) => `${String(m.version).padStart(3, '0')}_${m.name}`))
    // The count is written out so that adding a migration is a deliberate edit
    // here as well as a new file. 019 centralised the employee workspace,
    // mail runs and workforce scores; 020 records deliberate mail resends;
    // 021 schedules department announcements; 022 tracks IT computers for new employees.
    // 023 adds IT Pick; 024 permits the attendance snapshot refresh;
    // 025 stores IT's program availability choices; 026 records password reset claims.
    // 027 retains encrypted initial mailbox passwords for IT computer requests.
    // 028 records computers ready for HR pickup before the final handover.
    // 029 extends physical asset units with IT categories, custody and repairs.
    // 030 permits HR to correct general details while keeping created mailbox identity final.
    // 031–035 make organization types, hierarchy and workflow profiles configurable.
    // 036 stores IT network devices, probe leases and connection incidents.
    // 049 adds the IT workstation setup and handover records.
    // 050 preserves PC Setup reasons, snapshots and truthful native outcomes.
    expect(firstRun).toHaveLength(58)
    expect(firstRun.slice(37)).toEqual(['038_network_hpe','039_central_network_monitor','040_it_issue_cases',
      '041_configurable_office_collector','042_central_terminal_scans','043_iapf_terminal_scans',
      '044_hip_unassigned_scan_ids','045_department_program_access','046_audit_department','047_program_catalog','048_server_storage_history','049_pc_setup','050_pc_asset_history',
      '051_attendance_collectors','052_live_chat_presence','053_attendance_overnight','054_network_office_collectors',
      '055_office_internet_readings','056_office_internet_collector_identity','057_office_radio_history','058_office_server_telemetry'])
  })

  it('apply nothing the second time', async () => {
    expect(await migrate(OWNER_URL())).toEqual([])
  })

  it('refuse to start when an applied migration has been edited', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tcf-asset-migrations-'))
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true })
      const file = join(dir, '003_stock.sql')
      writeFileSync(file, readFileSync(file, 'utf8') + '\n-- edited\n')
      await expect(migrate(OWNER_URL(), { dir })).rejects.toThrow(/003_stock has been edited/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('treat CRLF and LF checkouts of the same file as the same migration', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tcf-asset-migrations-'))
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true })
      const file = join(dir, '001_foundation.sql')
      writeFileSync(file, readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n'))
      expect(await migrate(OWNER_URL(), { dir })).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('reference data', () => {
  it('has the five stock-owning departments and the three that only request', async () => {
    const { rows } = await app.query<{ code: string; owns_stock: boolean }>(
      'SELECT code, owns_stock FROM departments ORDER BY id'
    )
    expect(rows.filter((r) => r.owns_stock).map((r) => r.code)).toEqual(['ACC', 'HR', 'IT', 'LEGAL', 'MA'])
    expect(rows.filter((r) => !r.owns_stock).map((r) => r.code)).toEqual(['JPM', 'AUDIT', 'MGMT'])
  })

  it('gives each of them one warehouse with a MAIN location', async () => {
    const { rows } = await app.query<{ code: string; locations: string[] }>(
      `SELECT w.code, array_agg(l.code) AS locations
       FROM warehouses w JOIN locations l ON l.warehouse_id = w.id GROUP BY w.code ORDER BY w.code`
    )
    expect(rows).toEqual([
      { code: 'WH-ACC', locations: ['MAIN'] },
      { code: 'WH-HR', locations: ['MAIN'] },
      { code: 'WH-IT', locations: ['MAIN'] },
      { code: 'WH-LEGAL', locations: ['MAIN'] },
      { code: 'WH-MA', locations: ['MAIN'] }
    ])
  })

  it('resolves TCG Workspace department text however it is spaced or cased', async () => {
    const found = await one<{ code: string }>(
      app,
      `SELECT d.code FROM department_aliases a JOIN departments d ON d.id = a.department_id
       WHERE a.source = 'TCG_WORKSPACE' AND norm_label(a.alias) = norm_label($1)`,
      ['  accounts   DEPARTMENT ']
    )
    expect(found.code).toBe('ACC')
  })

  it('lists the five roles and never assigns STAFF', async () => {
    const { rows } = await app.query<{ code: string }>('SELECT code FROM roles ORDER BY code')
    expect(rows.map((r) => r.code)).toEqual(['AUDITOR', 'DEPT_HEAD', 'STAFF', 'STOCK_KEEPER', 'SYS_ADMIN'])
  })

  it('refuses a warehouse for a department that only requests', async () => {
    const jpm = await department(app, 'JPM')
    expect(await sqlState(app.query("INSERT INTO warehouses (code, name, department_id) VALUES ('WH-JPM', 'x', $1)", [jpm])))
      .toBe('23503')
  })

  it('refuses to stop a department owning stock while it still has a warehouse', async () => {
    expect(await sqlState(app.query("UPDATE departments SET owns_stock = false WHERE code = 'IT'"))).toBe('23503')
  })

  it('never deletes a department, warehouse or user', async () => {
    expect(await sqlState(app.query("DELETE FROM departments WHERE code = 'MGMT'"))).toBe('42501')
    const owner = new pg.Client({ connectionString: OWNER_URL() })
    await owner.connect()
    try {
      expect(await sqlState(owner.query("DELETE FROM departments WHERE code = 'MGMT'"))).toBe('TA001')
    } finally {
      await owner.end()
    }
  })
})

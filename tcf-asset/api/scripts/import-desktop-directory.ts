/**
 * One-way, repeatable bootstrap from the original desktop SQLite cache into
 * the shared PostgreSQL workspace.  It never changes the SQLite file.  After
 * this first copy, TCF Connect synchronizes future directory snapshots through
 * the authenticated API.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'

const source = process.argv[2] || join(process.env.APPDATA ?? '', 'tcf-connect', 'tcf-connect.sqlite3')
const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is not set.')
if (!existsSync(source)) throw new Error(`Desktop directory not found: ${source}`)

const sqlite = new DatabaseSync(source, { readOnly: true })
const postgres = new pg.Client({ connectionString })
await postgres.connect()

try {
  const units = sqlite.prepare(`
    WITH RECURSIVE tree AS (
      SELECT id, code, name, unit_type, parent_id, legal_entity_id, sort_order, 0 AS depth
      FROM organization_units WHERE parent_id IS NULL
      UNION ALL
      SELECT c.id, c.code, c.name, c.unit_type, c.parent_id, c.legal_entity_id, c.sort_order, p.depth + 1
      FROM organization_units c JOIN tree p ON p.id = c.parent_id
    ) SELECT * FROM tree ORDER BY depth, sort_order, name
  `).all() as Record<string, unknown>[]
  const positions = sqlite.prepare(
    'SELECT id, code, name, rank_order, is_management FROM positions ORDER BY rank_order DESC'
  ).all() as Record<string, unknown>[]
  const employees = sqlite.prepare(`
    WITH effective_assignment AS (
      SELECT ea.*, ROW_NUMBER() OVER (
        PARTITION BY employee_id ORDER BY CASE assignment_source WHEN 'MANUAL' THEN 0 ELSE 1 END, updated_at DESC
      ) AS assignment_rank
      FROM employee_assignments ea WHERE assignment_type = 'PRIMARY' AND is_active = 1
    )
    SELECT e.external_id, e.employee_code, e.full_name, e.first_name, e.last_name, e.nickname,
           e.email, e.status, e.employment_status, e.is_active, e.last_synced_at,
           ea.organization_unit_id, ea.position_id, ea.resolution_status, ea.assignment_source,
           ea.external_entity_id, ea.external_department, ea.external_team_id, ea.external_position,
           manager.external_id AS manager_external_id
    FROM employees e
    LEFT JOIN effective_assignment ea ON ea.employee_id = e.id AND ea.assignment_rank = 1
    LEFT JOIN reporting_lines rl ON rl.employee_id = e.id AND rl.relationship_type = 'DIRECT' AND rl.is_active = 1
    LEFT JOIN employees manager ON manager.id = rl.manager_employee_id
    ORDER BY e.full_name
  `).all() as Record<string, unknown>[]

  await postgres.query('BEGIN')
  await postgres.query(
    `SELECT set_config('tcf.user_id', '', true), set_config('tcf.trace_id', 'desktop-bootstrap', true),
            set_config('tcf.ip', '', true), set_config('tcf.client_version', 'migration', true)`
  )
  for (const row of units) {
    await postgres.query(
      `INSERT INTO workspace_organization_units
         (id, code, name, unit_type, parent_id, legal_entity_id, depth, sort_order, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true)
       ON CONFLICT (id) DO UPDATE SET code=excluded.code, name=excluded.name,
         unit_type=excluded.unit_type, parent_id=excluded.parent_id,
         legal_entity_id=excluded.legal_entity_id, depth=excluded.depth,
         sort_order=excluded.sort_order, is_active=true, updated_at=now()`,
      [row.id, row.code, row.name, row.unit_type, row.parent_id, row.legal_entity_id, row.depth, row.sort_order]
    )
  }
  for (const row of positions) {
    await postgres.query(
      `INSERT INTO workspace_positions (id, code, name, rank_order, is_management, is_active)
       VALUES ($1,$2,$3,$4,$5,true)
       ON CONFLICT (id) DO UPDATE SET code=excluded.code, name=excluded.name,
         rank_order=excluded.rank_order, is_management=excluded.is_management,
         is_active=true, updated_at=now()`,
      [row.id, row.code, row.name, row.rank_order, Boolean(row.is_management)]
    )
  }
  let inserted = 0
  for (const row of employees) {
    const user = await postgres.query<{ id: string; inserted: boolean }>(
      `INSERT INTO users (tcg_user_id, employee_code, display_name, tcg_department, tcg_role, is_active,
                          last_seen_in_directory_at)
       VALUES ($1,$2,$3,$4,$5,$6,now())
       ON CONFLICT (tcg_user_id) DO UPDATE SET employee_code=excluded.employee_code,
         display_name=excluded.display_name, tcg_department=excluded.tcg_department,
         tcg_role=excluded.tcg_role, is_active=excluded.is_active,
         last_seen_in_directory_at=now()
       RETURNING id, (xmax = 0) AS inserted`,
      [row.external_id, row.employee_code, row.full_name, row.external_department,
       row.external_position, Boolean(row.is_active)]
    )
    if (user.rows[0]!.inserted) inserted += 1
    await postgres.query(
      `INSERT INTO workspace_employee_profiles
         (user_id, external_id, first_name, last_name, nickname, email, status, employment_status,
          organization_unit_id, position_id, assignment_resolution, assignment_source,
          external_entity_id, external_department, external_team_id, external_position,
          manager_external_id, last_synced_at, source_payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'{}'::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET external_id=excluded.external_id,
         first_name=excluded.first_name, last_name=excluded.last_name, nickname=excluded.nickname,
         email=excluded.email, status=excluded.status, employment_status=excluded.employment_status,
         organization_unit_id=excluded.organization_unit_id, position_id=excluded.position_id,
         assignment_resolution=excluded.assignment_resolution, assignment_source=excluded.assignment_source,
         external_entity_id=excluded.external_entity_id, external_department=excluded.external_department,
         external_team_id=excluded.external_team_id, external_position=excluded.external_position,
         manager_external_id=excluded.manager_external_id, last_synced_at=excluded.last_synced_at,
         updated_at=now()`,
      [user.rows[0]!.id, row.external_id, row.first_name, row.last_name, row.nickname, row.email,
       row.status, row.employment_status, row.organization_unit_id, row.position_id,
       row.resolution_status, row.assignment_source, row.external_entity_id, row.external_department,
       row.external_team_id, row.external_position, row.manager_external_id, row.last_synced_at]
    )
  }
  await postgres.query(
    `INSERT INTO workspace_directory_syncs (requested_by, received, inserted, updated, deactivated)
     VALUES (NULL, $1, $2, $3, 0)`,
    [employees.length, inserted, employees.length - inserted]
  )
  await postgres.query('COMMIT')
  console.log(`Imported ${employees.length} employees, ${units.length} organization units and ${positions.length} positions.`)
} catch (error) {
  await postgres.query('ROLLBACK').catch(() => {})
  throw error
} finally {
  sqlite.close()
  await postgres.end()
}


/** Owner-authorized, Local-only import of an allowlisted read-only TCG snapshot. */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { loadConfig } from '../src/config.ts'
import { createDatabase } from '../src/db/pool.ts'
import * as repository from '../src/modules/workspace/workspace.repository.ts'
import { planImportedUnitReconciliation } from '../src/modules/workspace/organization-import.ts'
import {
  mergeEmployees,
  parseEmployees
} from '../src/modules/workspace/tcg-sync.ts'

const [snapshotPath, policyPath] = process.argv.slice(2)
if (!snapshotPath || !policyPath)
  throw Error(
    'Usage: node --env-file=.env.local scripts/import-tcg-snapshot.ts READ_ONLY_SNAPSHOT POLICY_ANALYSIS'
  )
const config = loadConfig()
if (
  !['127.0.0.1', 'localhost', '[::1]'].includes(
    new URL(config.databaseUrl).hostname
  )
)
  throw Error('This import is restricted to the Local development database.')
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
const policy = JSON.parse(readFileSync(policyPath, 'utf8'))
if (
  snapshot.readOnly !== 'on' ||
  !snapshot.capturedAt ||
  !Array.isArray(snapshot.data?.employees) ||
  !Array.isArray(policy.roleDefinitions)
)
  throw Error(
    'A verified read-only TCG snapshot and source-policy analysis are required.'
  )
const sourceEmployees = parseEmployees(snapshot.data.employees)
const data = snapshot.data as Record<string, Array<Record<string, any>>>
const db = createDatabase(config)
try {
  const actor = await db.one<{ id: number }>(
    `SELECT u.id::int AS id FROM users u JOIN role_assignments ra ON ra.user_id=u.id WHERE ra.role_code='SYS_ADMIN' AND u.employee_code=ANY($1::text[]) AND u.is_active ORDER BY u.id LIMIT 1`,
    [config.bootstrapAdminEids]
  )
  if (!actor)
    throw Error(
      'No configured Local bootstrap administrator exists for the import audit.'
    )
  const result = await db.transaction(
    {
      userId: actor.id,
      traceId: 'tcg-maintenance-directory-import',
      clientVersion: 'Local import'
    },
    async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(9060020)')
      const reader = {
        async query<T>(sql: string, parameters?: unknown[]): Promise<T[]> {
          return (await client.query(sql, parameters)).rows as T[]
        }
      }
      const old = await repository.employees(reader)
      const catalog = await repository.catalog(reader)
      const units = new Map(catalog.units.map((unit) => [unit.id, unit]))
      const root = catalog.units.find(
        (unit) => (unit.kind === 'ROOT' || unit.type === 'GROUP') && !unit.parentId
      ) ?? {
        id: 'organization-root',
        code: 'ORG',
        name: 'Organization',
        type: 'GROUP',
        parentId: null,
        legalEntityId: null,
        depth: 0,
        employeeCount: 0
      }
      units.set(root.id, root)
      const sourceUnitIds = new Set<string>([root.id])
      for (const entity of data.corporate_entities ?? []) {
        sourceUnitIds.add(entity.id)
        units.set(entity.id, {
          id: entity.id,
          code: entity.id,
          name: entity.name,
          type: 'COMPANY',
          parentId: root.id,
          legalEntityId: entity.id,
          depth: root.depth + 1,
          employeeCount: 0
        })
      }
      for (const department of data.departments ?? []) {
        const parent = units.get(department.entity_id) ?? root
        const id = `department:${department.id}`
        sourceUnitIds.add(id)
        units.set(id, {
          id,
          code: department.id,
          name: department.name,
          type: 'DEPARTMENT',
          parentId: parent.id,
          legalEntityId: department.entity_id ?? null,
          depth: parent.depth + 1,
          employeeCount: 0
        })
      }
      for (const team of data.teams ?? []) {
        const parent =
          units.get(`department:${team.department_id}`) ??
          units.get(team.entity_id) ??
          root
        const id = `team:${team.id}`
        sourceUnitIds.add(id)
        units.set(id, {
          id,
          code: team.id,
          name: team.name,
          type: 'TEAM',
          parentId: parent.id,
          legalEntityId: team.entity_id ?? parent.legalEntityId,
          depth: parent.depth + 1,
          employeeCount: 0
        })
      }
      const normalize = (text: string | null | undefined) =>
        (text ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
      for (const employee of sourceEmployees) {
        const name = employee.position?.trim().replace(/\s+/g, ' ')
        if (
          !name ||
          catalog.positions.some(
            (position) => normalize(position.name) === normalize(name)
          )
        )
          continue
        const id = `position:${createHash('sha256').update(normalize(name)).digest('hex').slice(0, 16)}`
        catalog.positions.push({
          id,
          code: id,
          name,
          rankOrder: 0,
          isManagement: false
        })
      }
      catalog.units = [...units.values()]
      const day = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Bangkok'
      }).format(new Date())
      const detailed = sourceEmployees.map((employee) => {
        const memberships = (data.team_members ?? []).filter(
          (row) =>
            row.employee_id === employee.id &&
            row.active &&
            row.is_primary &&
            (!row.effective_from ||
              String(row.effective_from).slice(0, 10) <= day) &&
            (!row.effective_to || String(row.effective_to).slice(0, 10) >= day)
        )
        const matching = memberships.filter(
          (row) =>
            row.team_id === employee.team_id &&
            row.entity_id === employee.entity_id
        )
        const primary =
          memberships.length === 1
            ? memberships[0]
            : matching.length === 1
              ? matching[0]
              : undefined
        return primary
          ? {
              ...employee,
              entity_id: primary.entity_id,
              department_id: primary.department_id,
              team_id: primary.team_id
            }
          : employee
      })
      const employees = mergeEmployees(
        { roster: detailed, details: detailed, detailsUnavailable: false },
        old,
        catalog,
        new Date().toISOString()
      )
      const imported = await repository.writeSnapshot(
        client,
        actor.id,
        { employees, catalog },
        { preserveMissing: true }
      )
      const importedUnits = (await client.query(
        `SELECT ou.id,ou.parent_id AS "parentId",ou.legal_entity_id AS "legalEntityId",ut.kind,ou.is_active AS active,ou.managed_locally AS "managedLocally" FROM workspace_organization_units ou JOIN workspace_unit_types ut ON ut.code=ou.unit_type`
      )).rows
      const references = (await client.query(
        `SELECT p.organization_unit_id AS "unitId",u.is_active AS active,p.assignment_source='MANUAL' AS manual FROM workspace_employee_profiles p JOIN users u ON u.id=p.user_id WHERE p.organization_unit_id IS NOT NULL`
      )).rows
      const boundUnits = (await client.query(
        `SELECT target_id FROM workspace_access_bindings WHERE is_active AND target_type IN ('UNIT','SUBTREE')`
      )).rows
      const reconciliation = planImportedUnitReconciliation(importedUnits,sourceUnitIds,references,
        new Set(boundUnits.map(row => row.target_id)))
      let remappedProfiles = 0
      for (const alias of reconciliation.aliases) {
        const remapped = await client.query(
          'UPDATE workspace_employee_profiles SET organization_unit_id=$2,updated_at=now() WHERE organization_unit_id=$1',
          [alias.from,alias.to]
        )
        remappedProfiles += remapped.rowCount ?? 0
      }
      await client.query(
        'UPDATE workspace_organization_units SET is_active=false,row_version=row_version+1,updated_at=now() WHERE id=ANY($1::text[]) AND is_active',
        [reconciliation.archiveIds]
      )
      for (const role of policy.roleDefinitions)
        await client.query(
          'INSERT INTO workspace_external_roles(code,rank_order,hidden) VALUES($1,$2,$3) ON CONFLICT(code) DO UPDATE SET rank_order=excluded.rank_order,hidden=excluded.hidden',
          [role.key, role.rank, role.hidden]
        )
      await client.query(
        `INSERT INTO workspace_external_snapshot(id,captured_at,source,payload) VALUES(1,$1,$2,$3::jsonb) ON CONFLICT(id) DO UPDATE SET captured_at=excluded.captured_at,source=excluded.source,payload=excluded.payload,imported_at=now()`,
        [
          snapshot.capturedAt,
          snapshot.source,
          JSON.stringify({
            permissions: data.permissions,
            memberships: data.team_members,
            approvers: data.employee_approvers,
            policy
          })
        ]
      )
      return {
        ...imported,
        remappedProfiles,
        archivedSeedUnits: reconciliation.archiveIds.length,
        sourceCapturedAt: snapshot.capturedAt,
        scannerBindings: employees.filter((row) => row.deviceUserId).length,
        sourceRoles: policy.roleDefinitions.length,
        permissions: data.permissions?.length ?? 0,
        retained: old.filter(
          (row) =>
            !employees.some(
              (incoming) => incoming.externalId === row.externalId
            )
        ).length
      }
    }
  )
  console.log(JSON.stringify(result, null, 2))
} finally {
  await db.close()
}

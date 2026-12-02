import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { Router } from 'express'
import { z } from 'zod'
import { isAdmin } from '../../auth/guard.ts'
import { ApiError } from '../../common/errors.ts'
import { requestContext, type RequestContext } from '../../common/context.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database, Client } from '../../db/pool.ts'

const text = z.string().trim().min(1).max(200)
const nullable = text.nullable()
const version = z.number().int().min(0)
const code = z.string().regex(/^[A-Z][A-Z0-9_]{0,49}$/)
const grants = z
  .object({
    manageDirectory: z.boolean().optional(),
    syncDirectory: z.boolean().optional(),
    manageStructure: z.boolean().optional(),
    readTerminalScans: z.boolean().optional(),
    attendanceMail: z.boolean().optional(),
    provisionMail: z.boolean().optional(),
    postAnnouncements: z.boolean().optional()
  })
  .strict()

function canEdit(context: RequestContext): boolean {
  if (context.caller.programAccess) return programAllowed(context.caller, 'employee-directory', true)
  return (
    isAdmin(context.caller) ||
    (context.caller.organizationAccess
      ? context.caller.organizationAccess.grants.manageStructure === true
      : context.caller.department?.portalDepartment === 'hr')
  )
}
async function edit<T>(
  context: RequestContext,
  access: boolean,
  action: (client: Client) => Promise<T>
): Promise<T> {
  if (!access)
    throw ApiError.forbidden(
      'Your access profile does not allow this organization change.'
    )
  return context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(9060020)')
      return action(client)
    }
  )
}
async function checkVersion(
  client: Client,
  table: string,
  key: string,
  id: string,
  expected: number
): Promise<void> {
  // Table/key are internal constants, never request text.
  const current = (
    await client.query<{ version: number }>(
      `SELECT row_version AS version FROM ${table} WHERE ${key}=$1 FOR UPDATE`,
      [id]
    )
  ).rows[0]
  if ((current?.version ?? 0) !== expected)
    throw ApiError.validation(
      'This record changed after you opened it. Reload the organization settings and try again.'
    )
}

export function organizationAdminRoutes(db: Database): Router {
  const routes = Router()
  routes.get('/workspace/organization/config', async (request, response) => {
    const context = requestContext(db, request)
    const admin = isAdmin(context.caller)
    const [types, units, positions, profiles, bindings, imported, sourceRoles] =
      await Promise.all([
        db.query(
          'SELECT code,name,kind,row_version AS "rowVersion" FROM workspace_unit_types ORDER BY name'
        ),
        db.query(
          'SELECT id,code,name,unit_type AS type,parent_id AS "parentId",legal_entity_id AS "legalEntityId",depth,is_active AS active,managed_locally AS "managedLocally",row_version AS "rowVersion" FROM workspace_organization_units ORDER BY is_active DESC,depth,name'
        ),
        db.query(
          'SELECT id,code,name,rank_order AS "rankOrder",is_management AS "isManagement",is_active AS active,row_version AS "rowVersion" FROM workspace_positions ORDER BY rank_order DESC,name'
        ),
        admin
          ? db.query(
              'SELECT id,name,attendance_scope AS "attendanceScope",lower_rank_only AS "lowerRankOnly",grants,is_active AS active,row_version AS "rowVersion" FROM workspace_access_profiles ORDER BY name'
            )
          : [],
        admin
          ? db.query(
              'SELECT id,profile_id AS "profileId",target_type AS "targetType",target_id AS "targetId",is_active AS active,row_version AS "rowVersion" FROM workspace_access_bindings ORDER BY id'
            )
          : [],
        admin
          ? db.one<{ capturedAt: string; payload: any }>(
              'SELECT captured_at AS "capturedAt",payload FROM workspace_external_snapshot WHERE id=1'
            )
          : undefined,
        db.query(
          'SELECT code AS key,rank_order AS rank,hidden FROM workspace_external_roles ORDER BY rank_order,code'
        )
      ])
    sendData(response, {
      types,
      units,
      positions,
      profiles,
      bindings,
      sourceRoles,
      canEdit: canEdit(context),
      canManageAccess: admin,
      source: imported
        ? {
            capturedAt: imported.capturedAt,
            roles: imported.payload.policy?.roleDefinitions ?? [],
            resources: imported.payload.policy?.catalogue?.resources ?? [],
            permissions: imported.payload.permissions ?? [],
            counts: imported.payload.policy?.counts ?? {}
          }
        : null
    })
  })
  routes.put('/workspace/organization/types/:id', async (request, response) => {
    const context = requestContext(db, request)
    const id = parse(code, request.params.id)
    const input = parse(
      z
        .object({
          name: text,
          kind: z.enum(['ROOT', 'ENTITY', 'UNIT', 'TEAM']),
          rowVersion: version
        })
        .strict(),
      request.body
    )
    await edit(context, canEdit(context), async (client) => {
      await checkVersion(
        client,
        'workspace_unit_types',
        'code',
        id,
        input.rowVersion
      )
      const existing = await client.query(
        'SELECT id FROM workspace_organization_units WHERE unit_type=$1 LIMIT 1',
        [id]
      )
      const previous = (
        await client.query<{ kind: string }>(
          'SELECT kind FROM workspace_unit_types WHERE code=$1',
          [id]
        )
      ).rows[0]
      if (existing.rows.length && previous && previous.kind !== input.kind)
        throw ApiError.validation(
          'A unit type already in use must keep its structural kind. Create a new type instead.'
        )
      await client.query(
        `INSERT INTO workspace_unit_types(code,name,kind) VALUES($1,$2,$3) ON CONFLICT(code) DO UPDATE SET name=excluded.name,kind=excluded.kind,row_version=workspace_unit_types.row_version+1`,
        [id, input.name, input.kind]
      )
    })
    sendData(response, null)
  })
  routes.put('/workspace/organization/units/:id', async (request, response) => {
    const context = requestContext(db, request)
    const id = parse(text, request.params.id)
    const input = parse(
      z
        .object({
          code: text,
          name: text,
          type: code,
          parentId: nullable,
          active: z.boolean(),
          rowVersion: version
        })
        .strict(),
      request.body
    )
    await edit(context, canEdit(context), async (client) => {
      await checkVersion(
        client,
        'workspace_organization_units',
        'id',
        id,
        input.rowVersion
      )
      const types = (
        await client.query<{ code: string; kind: string }>(
          'SELECT code,kind FROM workspace_unit_types'
        )
      ).rows
      const type = types.find((type) => type.code === input.type)
      if (!type)
        throw ApiError.validation('Choose an existing organization unit type.')
      if (type.kind === 'ROOT' && input.parentId)
        throw ApiError.validation('A root unit cannot have a parent.')
      const old = (
        await client.query<{
          id: string
          parentId: string | null
          type: string
          active: boolean
          depth: number
          entity: string | null
        }>(
          'SELECT id,parent_id AS "parentId",unit_type AS type,is_active AS active,depth,legal_entity_id AS entity FROM workspace_organization_units'
        )
      ).rows
      const map = new Map(old.map((unit) => [unit.id, unit]))
      if (input.parentId && !map.get(input.parentId)?.active)
        throw ApiError.validation('Choose an active parent unit.')
      const proposed = {
        id,
        parentId: input.parentId,
        type: input.type,
        active: input.active,
        depth: 0,
        entity: null as string | null
      }
      map.set(id, proposed)
      for (const unit of map.values()) {
        const seen = new Set<string>([unit.id])
        let parent = unit.parentId,
          depth = 0
        let entity =
          types.find((type) => type.code === unit.type)?.kind === 'ENTITY'
            ? unit.id
            : null
        while (parent) {
          if (seen.has(parent))
            throw ApiError.validation(
              'This move would create a cycle in the organization tree.'
            )
          seen.add(parent)
          const ancestor = map.get(parent)
          if (!ancestor)
            throw ApiError.validation('A parent unit no longer exists.')
          if (
            !entity &&
            types.find((type) => type.code === ancestor.type)?.kind === 'ENTITY'
          )
            entity = ancestor.id
          parent = ancestor.parentId
          if (++depth > 64)
            throw ApiError.validation(
              'The organization tree can have at most 64 levels.'
            )
        }
        if (seen.has(id)) {
          unit.depth = depth
          unit.entity = entity
        }
        if (!input.active && unit.id !== id && seen.has(id) && unit.active)
          throw ApiError.validation(
            'Move or archive the active child units first.'
          )
      }
      if (
        !input.active &&
        (
          await client.query(
            'SELECT 1 FROM workspace_employee_profiles p JOIN users u ON u.id=p.user_id WHERE p.organization_unit_id=$1 AND u.is_active LIMIT 1',
            [id]
          )
        ).rows.length
      )
        throw ApiError.validation(
          'Move active employees before archiving their unit.'
        )
      await client.query(
        `INSERT INTO workspace_organization_units(id,code,name,unit_type,parent_id,legal_entity_id,depth,is_active,managed_locally) VALUES($1,$2,$3,$4,$5,$6,$7,$8,true) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,unit_type=excluded.unit_type,parent_id=excluded.parent_id,legal_entity_id=excluded.legal_entity_id,depth=excluded.depth,is_active=excluded.is_active,managed_locally=true,row_version=workspace_organization_units.row_version+1,updated_at=now()`,
        [
          id,
          input.code,
          input.name,
          input.type,
          input.parentId,
          proposed.entity,
          proposed.depth,
          input.active
        ]
      )
      for (const unit of map.values()) {
        if (unit.id === id) continue
        const original = old.find((row) => row.id === unit.id)
        // original rows share map values; compare the persisted columns instead.
        if (original)
          await client.query(
            'UPDATE workspace_organization_units SET depth=$2,legal_entity_id=$3,managed_locally=true,row_version=row_version+1,updated_at=now() WHERE id=$1 AND (depth IS DISTINCT FROM $2 OR legal_entity_id IS DISTINCT FROM $3)',
            [unit.id, unit.depth, unit.entity]
          )
      }
    })
    sendData(response, null)
  })
  routes.put(
    '/workspace/organization/positions/:id',
    async (request, response) => {
      const context = requestContext(db, request)
      const id = parse(text, request.params.id)
      const input = parse(
        z
          .object({
            code: text,
            name: text,
            rankOrder: z.number().int().min(-1000000).max(1000000),
            isManagement: z.boolean(),
            active: z.boolean(),
            rowVersion: version
          })
          .strict(),
        request.body
      )
      await edit(context, canEdit(context), async (client) => {
        await checkVersion(
          client,
          'workspace_positions',
          'id',
          id,
          input.rowVersion
        )
        if (
          !input.active &&
          (
            await client.query(
              'SELECT 1 FROM workspace_employee_profiles p JOIN users u ON u.id=p.user_id WHERE p.position_id=$1 AND u.is_active LIMIT 1',
              [id]
            )
          ).rows.length
        )
          throw ApiError.validation(
            'Reassign active employees before archiving this position.'
          )
        await client.query(
          `INSERT INTO workspace_positions(id,code,name,rank_order,is_management,is_active,managed_locally) VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,rank_order=excluded.rank_order,is_management=excluded.is_management,is_active=excluded.is_active,managed_locally=true,row_version=workspace_positions.row_version+1,updated_at=now()`,
          [
            id,
            input.code,
            input.name,
            input.rankOrder,
            input.isManagement,
            input.active
          ]
        )
      })
      sendData(response, null)
    }
  )
  routes.put(
    '/workspace/organization/profiles/:id',
    async (request, response) => {
      const context = requestContext(db, request),
        id = parse(text, request.params.id)
      const input = parse(
        z
          .object({
            name: text,
            attendanceScope: z.enum([
              'SELF',
              'REPORTS',
              'UNIT',
              'SUBTREE',
              'TEAM',
              'ALL'
            ]),
            lowerRankOnly: z.boolean(),
            grants,
            active: z.boolean(),
            rowVersion: version
          })
          .strict(),
        request.body
      )
      await edit(context, isAdmin(context.caller), async (client) => {
        await checkVersion(
          client,
          'workspace_access_profiles',
          'id',
          id,
          input.rowVersion
        )
        await client.query(
          `INSERT INTO workspace_access_profiles(id,name,attendance_scope,lower_rank_only,grants,is_active) VALUES($1,$2,$3,$4,$5::jsonb,$6) ON CONFLICT(id) DO UPDATE SET name=excluded.name,attendance_scope=excluded.attendance_scope,lower_rank_only=excluded.lower_rank_only,grants=excluded.grants,is_active=excluded.is_active,row_version=workspace_access_profiles.row_version+1,updated_at=now()`,
          [
            id,
            input.name,
            input.attendanceScope,
            input.lowerRankOnly,
            JSON.stringify(input.grants),
            input.active
          ]
        )
      })
      sendData(response, null)
    }
  )
  routes.put(
    '/workspace/organization/bindings/:id',
    async (request, response) => {
      const context = requestContext(db, request),
        id = parse(text, request.params.id)
      const input = parse(
        z
          .object({
            profileId: text,
            targetType: z.enum([
              'EVERYONE',
              'EMPLOYEE',
              'SOURCE_ROLE',
              'POSITION',
              'UNIT',
              'SUBTREE',
              'FUNCTION'
            ]),
            targetId: z.string().trim().max(200),
            active: z.boolean(),
            rowVersion: version
          })
          .strict(),
        request.body
      )
      await edit(context, isAdmin(context.caller), async (client) => {
        await checkVersion(
          client,
          'workspace_access_bindings',
          'id',
          id,
          input.rowVersion
        )
        if (input.targetType !== 'EVERYONE' && !input.targetId)
          throw ApiError.validation('Choose a binding target.')
        if (
          input.targetType === 'FUNCTION' &&
          !['accounting', 'audit', 'hr', 'it', 'legal', 'ma'].includes(input.targetId)
        )
          throw ApiError.validation(
            'Choose an existing functional module department.'
          )
        const tables: Record<string, [string, string]> = {
          EMPLOYEE: ['workspace_employee_profiles', 'external_id'],
          SOURCE_ROLE: ['workspace_external_roles', 'code'],
          POSITION: ['workspace_positions', 'id'],
          UNIT: ['workspace_organization_units', 'id'],
          SUBTREE: ['workspace_organization_units', 'id']
        }
        const target = tables[input.targetType]
        if (
          target &&
          !(
            await client.query(
              `SELECT 1 FROM ${target[0]} WHERE ${target[1]}=$1`,
              [input.targetId]
            )
          ).rows.length
        )
          throw ApiError.validation(
            'The selected binding target does not exist.'
          )
        if (
          !(
            await client.query(
              'SELECT 1 FROM workspace_access_profiles WHERE id=$1',
              [input.profileId]
            )
          ).rows.length
        )
          throw ApiError.validation('Choose an existing access profile.')
        await client.query(
          `INSERT INTO workspace_access_bindings(id,profile_id,target_type,target_id,is_active) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET profile_id=excluded.profile_id,target_type=excluded.target_type,target_id=excluded.target_id,is_active=excluded.is_active,row_version=workspace_access_bindings.row_version+1`,
          [
            id,
            input.profileId,
            input.targetType,
            input.targetType === 'EVERYONE' ? '' : input.targetId,
            input.active
          ]
        )
      })
      sendData(response, null)
    }
  )
  return routes
}

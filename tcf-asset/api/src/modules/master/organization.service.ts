/**
 * The rules around departments, warehouses and locations.
 *
 * Three of them are worth stating, because each was a decision:
 *
 *  - **Nothing is deleted.** A department, a warehouse or a location is
 *    deactivated. Their names are on documents that have to keep reading
 *    correctly years later, which a deleted row cannot do. Only an alias — a
 *    mapping, not a record — can be removed.
 *  - **A department that keeps a store cannot say it does not.** The database
 *    refuses it through the foreign key; this refuses it first, with a sentence
 *    naming the store.
 *  - **A warehouse belongs to a department that owns stock.** JP Management,
 *    Financial Audit and Management may only request (decision D4), so giving
 *    them a store is a mistake caught here rather than a half-built store.
 */
import { ApiError } from '../../common/errors.ts'
import { requireAdmin, requireAdminOrAuditor } from '../../auth/guard.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import type { Client } from '../../db/pool.ts'
import * as repository from './organization.repository.ts'
import type { AliasRow, DepartmentRow, LocationRow, WarehouseRow } from './organization.repository.ts'

/** Every write, in one transaction, stamped with who did it for the audit triggers. */
function write<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, work)
}

// ── departments ───────────────────────────────────────────────────────────

export async function listDepartments(context: Context, filter: { isActive?: boolean }): Promise<DepartmentRow[]> {
  return repository.listDepartments(context.db, filter)
}

export async function getDepartment(context: Context, id: number): Promise<DepartmentRow> {
  const department = await repository.findDepartment(context.db, id)
  if (!department) throw ApiError.notFound('There is no department with that id.')
  return department
}

export async function createDepartment(
  context: Context,
  input: { code: string; nameEn: string; nameTh?: string | null; ownsStock: boolean; portalDepartment?: string | null }
): Promise<DepartmentRow> {
  requireAdmin(context.caller, 'add a department')
  const id = await write(context, (client) => repository.insertDepartment(client, input))
  return getDepartment(context, id)
}

export async function updateDepartment(
  context: Context,
  id: number,
  patch: { nameEn?: string; nameTh?: string | null; ownsStock?: boolean; isActive?: boolean }
): Promise<DepartmentRow> {
  requireAdmin(context.caller, 'change a department')
  const department = await getDepartment(context, id)

  if (patch.ownsStock === false && department.ownsStock && (await repository.departmentHasWarehouse(context.db, id))) {
    throw ApiError.conflict(
      `${department.nameEn} keeps a store, so it cannot be marked as a department that only requests. Deactivate the store first.`
    )
  }
  await write(context, (client) => repository.updateDepartmentRow(client, id, patch))
  return getDepartment(context, id)
}

// ── the names TCG Workspace sends ─────────────────────────────────────────

export async function listAliases(context: Context): Promise<AliasRow[]> {
  requireAdminOrAuditor(context.caller, 'see how TCF Workspace department names are mapped')
  return repository.listAliases(context.db)
}

export async function createAlias(context: Context, alias: string, departmentId: number): Promise<AliasRow> {
  requireAdmin(context.caller, 'map a TCF Workspace department name')
  await getDepartment(context, departmentId)
  const id = await write(context, (client) => repository.insertAlias(client, alias, departmentId))
  const created = await repository.findAlias(context.db, id)
  if (!created) throw ApiError.internal('the alias just inserted could not be read back')
  return created
}

export async function deleteAlias(context: Context, id: number): Promise<void> {
  requireAdmin(context.caller, 'remove a department name mapping')
  const removed = await write(context, (client) => repository.deleteAliasRow(client, id))
  if (removed === 0) throw ApiError.notFound('There is no mapping with that id.')
}

// ── warehouses ────────────────────────────────────────────────────────────

export async function listWarehouses(
  context: Context,
  filter: { departmentId?: number; isActive?: boolean }
): Promise<WarehouseRow[]> {
  return repository.listWarehouses(context.db, filter)
}

export async function getWarehouse(context: Context, id: number): Promise<WarehouseRow> {
  const warehouse = await repository.findWarehouse(context.db, id)
  if (!warehouse) throw ApiError.notFound('There is no store with that id.')
  return warehouse
}

export async function createWarehouse(
  context: Context,
  input: { code: string; name: string; departmentId: number }
): Promise<WarehouseRow> {
  requireAdmin(context.caller, 'add a store')
  const department = await getDepartment(context, input.departmentId)
  if (!department.ownsStock) {
    throw ApiError.validation(`${department.nameEn} may only request from other stores, so it cannot keep one.`, [
      { field: 'departmentId', message: 'Choose a department that owns stock.' }
    ])
  }
  // The MAIN location arrives with it, from the trigger in migration 002.
  const id = await write(context, (client) => repository.insertWarehouse(client, input))
  return getWarehouse(context, id)
}

export async function updateWarehouse(
  context: Context,
  id: number,
  patch: { name?: string; isActive?: boolean }
): Promise<WarehouseRow> {
  requireAdmin(context.caller, 'change a store')
  await getWarehouse(context, id)
  await write(context, (client) => repository.updateWarehouseRow(client, id, patch))
  return getWarehouse(context, id)
}

// ── locations ─────────────────────────────────────────────────────────────

export async function listLocations(
  context: Context,
  warehouseId: number,
  filter: { isActive?: boolean }
): Promise<LocationRow[]> {
  await getWarehouse(context, warehouseId)
  return repository.listLocations(context.db, warehouseId, filter)
}

export async function createLocation(
  context: Context,
  warehouseId: number,
  input: { code: string; name: string; sortOrder: number }
): Promise<LocationRow> {
  requireAdmin(context.caller, 'add a place inside a store')
  await getWarehouse(context, warehouseId)
  const id = await write(context, (client) => repository.insertLocation(client, warehouseId, input))
  const created = await repository.findLocation(context.db, id)
  if (!created) throw ApiError.internal('the location just inserted could not be read back')
  return created
}

export async function updateLocation(
  context: Context,
  id: number,
  patch: { name?: string; sortOrder?: number; isActive?: boolean }
): Promise<LocationRow> {
  requireAdmin(context.caller, 'change a place inside a store')
  const location = await repository.findLocation(context.db, id)
  if (!location) throw ApiError.notFound('There is no place with that id.')
  await write(context, (client) => repository.updateLocationRow(client, id, patch))
  const updated = await repository.findLocation(context.db, id)
  if (!updated) throw ApiError.internal('the location just updated could not be read back')
  return updated
}

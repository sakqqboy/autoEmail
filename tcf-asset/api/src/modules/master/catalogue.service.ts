/**
 * The catalogue's rules.
 *
 * What the database already refuses, this does not repeat — it only turns the
 * refusal into a sentence first, so the operator reads "REAM is used by four
 * items" instead of a constraint name. What it does decide:
 *
 *  - **An item is created with its base unit already listed, at factor 1.**
 *    Migration 002 makes that a deferred foreign key, so the item and its unit
 *    go in one transaction or neither does.
 *  - **The base unit and the type are fixed once the item has moved** (BR-10,
 *    BR-12). The trigger enforces it; a patch that tries is refused with the
 *    reason rather than a silent no-op.
 *  - **Nothing in the catalogue is deleted once it is used.** A category with
 *    items and a unit an item is counted in are both `409 CONFLICT`, with
 *    "deactivate it instead" — because a deleted unit would take the meaning
 *    of every quantity ever recorded in it with it.
 *  - **Shareable is off until it is turned on.** Other departments see only
 *    what the owner has opened (`is_shareable`), which is the promise made to
 *    the five owners in decision D4.
 */
import { ApiError } from '../../common/errors.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import { requireAdmin } from '../../auth/guard.ts'
import type { Client } from '../../db/pool.ts'
import * as repository from './catalogue.repository.ts'
import type { CategoryRow, ItemFilter, ItemRow, UnitRow, WarehouseSettingRow } from './catalogue.repository.ts'
import { findWarehouse } from './organization.repository.ts'

function write<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, work)
}

// ── categories ────────────────────────────────────────────────────────────

export async function listCategories(context: Context, filter: { isActive?: boolean }): Promise<CategoryRow[]> {
  return repository.listCategories(context.db, filter)
}

export async function getCategory(context: Context, id: number): Promise<CategoryRow> {
  const category = await repository.findCategory(context.db, id)
  if (!category) throw ApiError.notFound('There is no category with that id.')
  return category
}

export async function createCategory(
  context: Context,
  input: { code: string; name: string; parentId?: number }
): Promise<CategoryRow> {
  requireAdmin(context.caller, 'add a category')
  if (input.parentId !== undefined) await getCategory(context, input.parentId)
  const id = await write(context, (client) => repository.insertCategory(client, input))
  return getCategory(context, id)
}

export async function updateCategory(
  context: Context,
  id: number,
  patch: { name?: string; parentId?: number | null; isActive?: boolean }
): Promise<CategoryRow> {
  requireAdmin(context.caller, 'change a category')
  await getCategory(context, id)
  if (patch.parentId != null) await getCategory(context, patch.parentId)
  await write(context, (client) => repository.updateCategoryRow(client, id, patch))
  return getCategory(context, id)
}

export async function deleteCategory(context: Context, id: number): Promise<void> {
  requireAdmin(context.caller, 'remove a category')
  const category = await getCategory(context, id)
  const used = await repository.categoryIsUsed(context.db, id)
  if (used.items > 0 || used.children > 0) {
    throw ApiError.conflict(
      `${category.name} still holds ${describe(used.items, 'item')} and ${describe(used.children, 'category')}. ` +
        'Move them first, or deactivate this category instead of removing it.'
    )
  }
  await write(context, (client) => repository.deleteCategoryRow(client, id))
}

// ── units ─────────────────────────────────────────────────────────────────

export async function listUnits(context: Context, filter: { isActive?: boolean }): Promise<UnitRow[]> {
  return repository.listUnits(context.db, filter)
}

export async function getUnit(context: Context, id: number): Promise<UnitRow> {
  const unit = await repository.findUnit(context.db, id)
  if (!unit) throw ApiError.notFound('There is no unit with that id.')
  return unit
}

export async function createUnit(context: Context, input: { code: string; name: string }): Promise<UnitRow> {
  requireAdmin(context.caller, 'add a unit')
  const id = await write(context, (client) => repository.insertUnit(client, input))
  return getUnit(context, id)
}

export async function updateUnit(
  context: Context,
  id: number,
  patch: { name?: string; isActive?: boolean }
): Promise<UnitRow> {
  requireAdmin(context.caller, 'change a unit')
  await getUnit(context, id)
  await write(context, (client) => repository.updateUnitRow(client, id, patch))
  return getUnit(context, id)
}

export async function deleteUnit(context: Context, id: number): Promise<void> {
  requireAdmin(context.caller, 'remove a unit')
  const unit = await getUnit(context, id)
  const used = await repository.unitIsUsed(context.db, id)
  if (used > 0) {
    throw ApiError.conflict(
      `${unit.code} is one of the units ${describe(used, 'item')} can be counted in. Deactivate it instead of removing it.`
    )
  }
  await write(context, (client) => repository.deleteUnitRow(client, id))
}

// ── items ─────────────────────────────────────────────────────────────────

export async function listItems(context: Context, filter: ItemFilter): Promise<{ rows: ItemRow[]; total: number }> {
  // Somebody looking at a store that is not their department's sees only what
  // that store shares. The client asks for it; the server insists on it.
  const scoped = { ...filter, shareableOnly: filter.shareableOnly || (await onlySharedVisible(context, filter.warehouseId)) }
  return repository.listItems(context.db, scoped)
}

export async function getItem(context: Context, id: number, warehouseId?: number): Promise<ItemRow> {
  const item = await repository.findItem(context.db, id, warehouseId)
  if (!item) throw ApiError.notFound('There is no item with that id.')
  return item
}

export interface ItemInput {
  code: string
  nameEn?: string
  nameTh?: string
  categoryId: number
  baseUnitId: number
  itemType: 'CONSUMABLE' | 'ASSET'
  isShareable?: boolean
  spec?: string
  remark?: string
  units?: { unitId: number; factorToBase: number }[]
  barcodes?: { barcode: string; unitId: number }[]
}

export async function createItem(context: Context, input: ItemInput): Promise<ItemRow> {
  requireAdmin(context.caller, 'add an item')
  await getCategory(context, input.categoryId)
  await getUnit(context, input.baseUnitId)
  assertWholeUnitsForAssets(input.itemType, input.units)

  const id = await write(context, async (client) => {
    const itemId = await repository.insertItem(client, {
      ...input,
      nameEn: input.nameEn ?? null,
      nameTh: input.nameTh ?? null,
      isShareable: input.isShareable ?? false,
      spec: input.spec ?? null,
      remark: input.remark ?? null
    })
    await repository.replaceUnits(client, itemId, input.baseUnitId, input.units ?? [])
    for (const barcode of input.barcodes ?? []) {
      await repository.insertBarcode(client, itemId, barcode.barcode, barcode.unitId)
    }
    return itemId
  })
  return getItem(context, id)
}

export async function updateItem(
  context: Context,
  id: number,
  patch: {
    nameEn?: string | null
    nameTh?: string | null
    categoryId?: number
    baseUnitId?: number
    itemType?: 'CONSUMABLE' | 'ASSET'
    isShareable?: boolean
    spec?: string | null
    remark?: string | null
    isActive?: boolean
  }
): Promise<ItemRow> {
  requireAdmin(context.caller, 'change an item')
  const item = await getItem(context, id)
  if (patch.categoryId !== undefined) await getCategory(context, patch.categoryId)

  // The trigger in migration 006 refuses these once the item has moved; doing
  // it here as well is what turns "TA002" into a sentence about this item.
  if (patch.baseUnitId !== undefined && patch.baseUnitId !== item.baseUnit.id) {
    await getUnit(context, patch.baseUnitId)
  }
  await write(context, async (client) => {
    await repository.updateItemRow(client, id, patch)
    if (patch.baseUnitId !== undefined && patch.baseUnitId !== item.baseUnit.id) {
      await repository.replaceUnits(client, id, patch.baseUnitId, currentUnits(item, patch.baseUnitId))
    }
  })
  return getItem(context, id)
}

export async function replaceItemUnits(
  context: Context,
  id: number,
  units: { unitId: number; factorToBase: number }[]
): Promise<ItemRow> {
  requireAdmin(context.caller, 'change the units an item is counted in')
  const item = await getItem(context, id)
  assertWholeUnitsForAssets(item.itemType, units)
  for (const unit of units) await getUnit(context, unit.unitId)
  await write(context, (client) => repository.replaceUnits(client, id, item.baseUnit.id, units))
  return getItem(context, id)
}

export async function addBarcode(context: Context, id: number, barcode: string, unitId: number): Promise<ItemRow> {
  requireAdmin(context.caller, 'add a barcode')
  const item = await getItem(context, id)
  if (!item.units.some((listed) => listed.unit.id === unitId)) {
    throw ApiError.validation('A barcode belongs to one of the units this item is counted in.', [
      { field: 'unitId', message: `${item.code} is counted in: ${item.units.map((listed) => listed.unit.code).join(', ')}.` }
    ])
  }
  await write(context, (client) => repository.insertBarcode(client, id, barcode, unitId))
  return getItem(context, id)
}

export async function removeBarcode(context: Context, id: number, barcode: string): Promise<void> {
  requireAdmin(context.caller, 'remove a barcode')
  await getItem(context, id)
  const removed = await write(context, (client) => repository.deleteBarcode(client, id, barcode))
  if (removed === 0) throw ApiError.notFound('That barcode is not on this item.')
}

/** What a scanner just read: the item, and how many base units one scan means. */
export async function lookupBarcode(
  context: Context,
  barcode: string,
  warehouseId?: number
): Promise<{ item: ItemRow; unitId: number; factorToBase: number }> {
  const found = await repository.findItemIdByBarcode(context.db, barcode.trim())
  if (!found) throw ApiError.notFound('Nothing in the catalogue carries that barcode.')
  const item = await getItem(context, found.itemId, warehouseId)
  const unit = item.units.find((listed) => listed.unit.id === found.unitId)
  return { item, unitId: found.unitId, factorToBase: unit?.factorToBase ?? 1 }
}

// ── what a store keeps of an item ─────────────────────────────────────────

export async function listWarehouseSettings(context: Context, itemId: number): Promise<WarehouseSettingRow[]> {
  await getItem(context, itemId)
  return repository.listWarehouseSettings(context.db, itemId)
}

export async function putWarehouseSetting(
  context: Context,
  itemId: number,
  warehouseId: number,
  input: { reorderPoint: number; maxQty?: number | null; defaultLocationId?: number | null }
): Promise<WarehouseSettingRow> {
  requireAdmin(context.caller, 'set what a store keeps of an item')
  await getItem(context, itemId)
  if (!(await findWarehouse(context.db, warehouseId))) throw ApiError.notFound('There is no store with that id.')
  await write(context, (client) => repository.upsertWarehouseSetting(client, itemId, warehouseId, input))
  const saved = await repository.findWarehouseSetting(context.db, itemId, warehouseId)
  if (!saved) throw ApiError.internal('the warehouse setting just saved could not be read back')
  return saved
}

// ── helpers ───────────────────────────────────────────────────────────────

/**
 * True when the caller is looking at a store their department does not own and
 * holds no role over it — then only what that store shares is theirs to see.
 */
async function onlySharedVisible(context: Context, warehouseId: number | undefined): Promise<boolean> {
  if (warehouseId === undefined) return false
  const { caller } = context
  if (caller.can.administer || caller.can.audit) return false
  if (caller.can.keeperOfWarehouseIds.includes(warehouseId)) return false
  const warehouse = await findWarehouse(context.db, warehouseId)
  if (!warehouse) throw ApiError.notFound('There is no store with that id.')
  if (caller.department && warehouse.department.id === caller.department.id) return false
  return !caller.can.headOfDepartmentIds.includes(warehouse.department.id)
}

/** BR-12: a tracked asset moves in whole pieces, so every conversion is whole. */
function assertWholeUnitsForAssets(
  itemType: 'CONSUMABLE' | 'ASSET',
  units: { unitId: number; factorToBase: number }[] | undefined
): void {
  if (itemType !== 'ASSET') return
  const fractional = (units ?? []).filter((unit) => !Number.isInteger(unit.factorToBase))
  if (fractional.length) {
    throw ApiError.validation('A tracked asset is counted in whole pieces, so every unit holds a whole number of them.', [
      { field: 'units', message: `These do not: ${fractional.map((unit) => unit.factorToBase).join(', ')}.` }
    ])
  }
}

function currentUnits(item: ItemRow, baseUnitId: number): { unitId: number; factorToBase: number }[] {
  return item.units
    .filter((listed) => listed.unit.id !== baseUnitId)
    .map((listed) => ({ unitId: listed.unit.id, factorToBase: listed.factorToBase }))
}

function describe(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`
}

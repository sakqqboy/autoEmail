import { readableProgramWarehouses } from '../app-control/program-access.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import { isAdmin, isAuditor } from '../../auth/guard.ts'
import * as repository from './report.repository.ts'
import { exportReport, type ReportFormat, type ReportTable } from './report.export.ts'

export type ReportName = 'stock-card' | 'movement' | 'balance' | 'low-stock' | 'count-accuracy' | 'cross-department'

const ITEM_COLUMNS = [
  { key: 'item.code', label: 'Item code' },
  { key: 'item.nameEn', label: 'Item' },
  { key: 'item.nameTh', label: 'Thai name' },
  { key: 'item.baseUnit.code', label: 'Unit' }
]

export const columns: Record<ReportName, { key: string; label: string }[]> = {
  'stock-card': [
    { key: 'postingDate', label: 'Posting date' }, { key: 'document.docNo', label: 'Document' },
    { key: 'movementType', label: 'Movement' }, { key: 'location.code', label: 'Location' },
    { key: 'qtyChange', label: 'Change' }, { key: 'balanceAfter', label: 'Location balance' },
    { key: 'createdBy.displayName', label: 'Recorded by' }
  ],
  movement: [
    { key: 'postingDate', label: 'Posting date' }, ...ITEM_COLUMNS,
    { key: 'document.docNo', label: 'Document' }, { key: 'movementType', label: 'Movement' },
    { key: 'location.code', label: 'Location' }, { key: 'qtyChange', label: 'Change' },
    { key: 'balanceAfter', label: 'Location balance' }
  ],
  balance: [...ITEM_COLUMNS, { key: 'location.code', label: 'Location' }, { key: 'qty', label: 'Balance' }, { key: 'reorderPoint', label: 'Reorder point' }],
  'low-stock': [
    { key: 'warehouse.code', label: 'Store' }, ...ITEM_COLUMNS,
    { key: 'qty', label: 'On hand' }, { key: 'reorderPoint', label: 'Reorder point' }
  ],
  'count-accuracy': [
    { key: 'session.docNo', label: 'Count' }, { key: 'warehouse.code', label: 'Store' },
    { key: 'period', label: 'Period' }, { key: 'linesTotal', label: 'Lines' },
    { key: 'linesMatched', label: 'Matched' }, { key: 'accuracyRate', label: 'Accuracy %' },
    { key: 'closedAt', label: 'Closed at' }
  ],
  'cross-department': [
    { key: 'requisition.docNo', label: 'Requisition' }, { key: 'status', label: 'Status' },
    { key: 'requesterDepartment.code', label: 'Requester department' }, { key: 'ownerDepartment.code', label: 'Owner department' },
    ...ITEM_COLUMNS, { key: 'qtyRequested', label: 'Requested' }, { key: 'qtyApproved', label: 'Approved' },
    { key: 'qtyIssued', label: 'Issued' }, { key: 'approvedBy.displayName', label: 'Approved by' },
    { key: 'approvedAt', label: 'Approved at' }
  ]
}

async function readableWarehouseIds(context: Context): Promise<number[] | null> {
  if (isAdmin(context.caller) || isAuditor(context.caller)) return readableProgramWarehouses(context.db,context.caller,null)
  const departments = context.caller.can.headOfDepartmentIds
  const kept = context.caller.can.keeperOfWarehouseIds
  const rows = departments.length
    ? await context.db.query<{ id: number }>('SELECT id::int AS id FROM warehouses WHERE department_id = ANY ($1)', [departments])
    : []
  return readableProgramWarehouses(context.db,context.caller,[...new Set([...kept, ...rows.map((row) => row.id)])])
}

async function requireWarehouse(context: Context, warehouseId: number): Promise<void> {
  const allowed = await readableWarehouseIds(context)
  if (allowed === null || allowed.includes(warehouseId)) return
  throw ApiError.forbidden('Only this store’s keeper, department head, an administrator or an auditor can read its reports.')
}

export function requireReportRole(context: Context): void {
  const caller = context.caller
  if (isAdmin(caller) || isAuditor(caller) || caller.can.headOfDepartmentIds.length || caller.can.keeperOfWarehouseIds.length) return
  throw ApiError.forbidden('Reports are available to store keepers, department heads, administrators and auditors.')
}

export async function stockCard(context: Context, input: { itemId: number; warehouseId: number; from?: string; to?: string }) {
  await requireWarehouse(context, input.warehouseId)
  const result = await repository.stockCard(context.db, input.itemId, input.warehouseId, input)
  if (!result) throw ApiError.notFound('There is no item or store with those ids.')
  return result
}

export async function movement(context: Context, input: repository.MovementFilter) {
  await requireWarehouse(context, input.warehouseId)
  return repository.movement(context.db, input)
}

export async function balance(context: Context, warehouseId: number, asOf: string) {
  await requireWarehouse(context, warehouseId)
  return repository.balance(context.db, warehouseId, asOf)
}

export async function lowStock(context: Context, warehouseId?: number) {
  requireReportRole(context)
  if (warehouseId !== undefined) await requireWarehouse(context, warehouseId)
  const visible = warehouseId !== undefined ? [warehouseId] : await readableWarehouseIds(context)
  return repository.lowStock(context.db, visible)
}

export async function countAccuracy(context: Context, warehouseId?: number, year?: number) {
  requireReportRole(context)
  if (warehouseId !== undefined) await requireWarehouse(context, warehouseId)
  const visible = warehouseId !== undefined ? [warehouseId] : await readableWarehouseIds(context)
  return repository.countAccuracy(context.db, visible, year)
}

export async function crossDepartment(context: Context, input: repository.DateRange & { departmentId?: number }) {
  const caller = context.caller
  if (isAdmin(caller) || isAuditor(caller)) return repository.crossDepartment(context.db, null, input)
  if (!caller.can.headOfDepartmentIds.length) {
    throw ApiError.forbidden('Only department heads, administrators and auditors can read the cross-department report.')
  }
  if (input.departmentId !== undefined && !caller.can.headOfDepartmentIds.includes(input.departmentId)) {
    throw ApiError.forbidden('You can filter this report only to a department you head.')
  }
  return repository.crossDepartment(context.db, caller.can.headOfDepartmentIds, input)
}

export function table(name: ReportName, title: string, rows: Record<string, unknown>[]): ReportTable {
  return { title, columns: columns[name], rows }
}

export async function file(context: Context, name: ReportName, format: ReportFormat, report: ReportTable): Promise<Buffer> {
  const buffer = await exportReport(report, format)
  await recordExport(context, name, format, report.rows.length)
  return buffer
}

export async function recordExport(context: Context, name: ReportName, format: ReportFormat | 'pdf', rows: number): Promise<void> {
  requireReportRole(context)
  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    await client.query("SELECT record_audit('reports', $1::text, 'EXPORT', jsonb_build_object('format', $2::text, 'rows', $3::int))", [name, format, rows])
  })
}

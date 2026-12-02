/**
 * Requisitions, their lines, and the decisions taken on them.
 *
 * A requisition moves nothing. It is a request, a record of who agreed to it,
 * and a running total of what has been handed over against it — the stock
 * itself moves through an ISSUE document, which is the stock module's job.
 *
 * Two columns are written by the database and never by a caller:
 * `is_cross_department`, which it works out from the warehouse's owner, and
 * `requester_department_id`, which it refuses to accept as anything but the
 * requester's own (migration 006).
 */
import type { Client, Database } from '../../db/pool.ts'
import { likePattern, orderBy } from '../../common/list.ts'

export type RequisitionStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'APPROVED_BY_REQUESTER_DEPT'
  | 'APPROVED'
  | 'PARTIALLY_ISSUED'
  | 'ISSUED'
  | 'RECEIVED'
  | 'REJECTED'
  | 'CANCELLED'

export interface RequisitionFacts {
  id: number
  docNo: string
  status: RequisitionStatus
  requesterId: number
  requesterDepartmentId: number
  sourceWarehouseId: number
  ownerDepartmentId: number
  isCrossDepartment: boolean
  rowVersion: number
  approvedSteps: number[]
  issuedAnything: boolean
}

export interface LineFacts {
  id: number
  lineNo: number
  itemId: number
  itemType: 'CONSUMABLE' | 'ASSET'
  unitId: number
  factorToBase: number
  qtyRequested: number
  qtyApproved: number | null
  qtyIssued: number
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

const USER_JSON = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'displayName', ${alias}.display_name, 'employeeCode', ${alias}.employee_code)`

export async function facts(db: Database, id: number): Promise<RequisitionFacts | undefined> {
  return db.one<RequisitionFacts>(
    `SELECT r.id::int AS "id", r.doc_no AS "docNo", r.status, r.requester_id::int AS "requesterId",
            r.requester_department_id::int AS "requesterDepartmentId",
            r.source_warehouse_id::int AS "sourceWarehouseId", w.department_id::int AS "ownerDepartmentId",
            r.is_cross_department AS "isCrossDepartment", r.row_version AS "rowVersion",
            coalesce((SELECT array_agg(a.step_no::int ORDER BY a.step_no) FROM requisition_approvals a
                      WHERE a.requisition_id = r.id AND a.action = 'APPROVE'), '{}') AS "approvedSteps",
            EXISTS (SELECT 1 FROM requisition_lines l WHERE l.requisition_id = r.id AND l.qty_issued > 0) AS "issuedAnything"
     FROM requisitions r JOIN warehouses w ON w.id = r.source_warehouse_id
     WHERE r.id = $1`,
    [id]
  )
}

export async function lines(db: Database | Client, requisitionId: number): Promise<LineFacts[]> {
  const sql = `
    SELECT l.id::int AS "id", l.line_no AS "lineNo", l.item_id::int AS "itemId", i.item_type AS "itemType",
           l.unit_id::int AS "unitId", l.factor_to_base::float8 AS "factorToBase",
           l.qty_requested::float8 AS "qtyRequested", l.qty_approved::float8 AS "qtyApproved",
           l.qty_issued::float8 AS "qtyIssued"
    FROM requisition_lines l JOIN items i ON i.id = l.item_id
    WHERE l.requisition_id = $1 ORDER BY l.line_no`
  if ('transaction' in db) return db.query<LineFacts>(sql, [requisitionId])
  return (await db.query<LineFacts>(sql, [requisitionId])).rows
}

/**
 * The whole requisition as the contract shapes it.
 *
 * `available` — what is on the shelf right now — is on every line, because the
 * keeper and the approver both need it and neither should have to open another
 * screen to find out. It is a balance, not a reservation: approving does not
 * hold stock back (decision in ARCHITECTURE §6).
 */
export async function findOne(db: Database, id: number): Promise<Record<string, unknown> | undefined> {
  return db.one(
    `SELECT r.id::int AS "id", r.doc_no AS "docNo", r.status, r.is_cross_department AS "isCrossDepartment",
            r.need_by_date::text AS "needByDate", r.purpose, r.row_version AS "rowVersion",
            ${UTC('r.created_at')} AS "createdAt", ${UTC('r.submitted_at')} AS "submittedAt",
            ${UTC('r.approved_at')} AS "approvedAt", ${UTC('r.rejected_at')} AS "rejectedAt",
            ${UTC('r.short_closed_at')} AS "shortClosedAt", ${UTC('r.received_at')} AS "receivedAt",
            ${UTC('r.cancelled_at')} AS "cancelledAt",
            r.rejection_reason AS "rejectionReason", r.short_close_reason AS "shortCloseReason",
            r.cancel_reason AS "cancelReason",
            (SELECT count(*)::int FROM requisition_lines l WHERE l.requisition_id = r.id) AS "lineCount",
            ${USER_JSON('ru')} AS "requester",
            CASE WHEN xu.id IS NULL THEN NULL ELSE ${USER_JSON('xu')} END AS "rejectedBy",
            CASE WHEN su.id IS NULL THEN NULL ELSE ${USER_JSON('su')} END AS "shortClosedBy",
            jsonb_build_object('id', rd.id::int, 'code', rd.code, 'nameEn', rd.name_en) AS "requesterDepartment",
            jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) AS "sourceWarehouse",
            coalesce((
              SELECT jsonb_agg(jsonb_build_object(
                'id', l.id::int, 'lineNo', l.line_no,
                'item', jsonb_build_object('id', i.id::int, 'code', i.code, 'nameEn', i.name_en, 'nameTh', i.name_th,
                          'itemType', i.item_type,
                          'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name)),
                'unit', jsonb_build_object('id', u.id::int, 'code', u.code, 'name', u.name),
                'factorToBase', l.factor_to_base::float8,
                'qtyRequested', l.qty_requested::float8,
                'qtyApproved', l.qty_approved::float8,
                'qtyIssued', l.qty_issued::float8,
                'qtyOutstanding', (coalesce(l.qty_approved, 0) - l.qty_issued)::float8,
                'available', round(coalesce((SELECT sum(b.qty) FROM stock_balances b
                              WHERE b.item_id = l.item_id AND b.warehouse_id = r.source_warehouse_id), 0)
                            / l.factor_to_base, 3)::float8,
                'remark', l.remark) ORDER BY l.line_no)
              FROM requisition_lines l
              JOIN items i ON i.id = l.item_id
              JOIN units bu ON bu.id = i.base_unit_id
              JOIN units u ON u.id = l.unit_id
              WHERE l.requisition_id = r.id), '[]'::jsonb) AS "lines",
            coalesce((
              SELECT jsonb_agg(jsonb_build_object(
                'id', a.id::int, 'stepNo', a.step_no, 'step', a.step,
                'approver', ${USER_JSON('au')}, 'actedAsRole', a.acted_as_role,
                'action', a.action, 'comment', a.comment, 'actedAt', ${UTC('a.acted_at')}) ORDER BY a.step_no)
              FROM requisition_approvals a JOIN users au ON au.id = a.approver_id
              WHERE a.requisition_id = r.id), '[]'::jsonb) AS "approvals",
            coalesce((
              SELECT jsonb_agg(jsonb_build_object('id', d.id::int, 'docNo', d.doc_no, 'docType', d.doc_type) ORDER BY d.id)
              FROM stock_documents d WHERE d.requisition_id = r.id), '[]'::jsonb) AS "issues"
     FROM requisitions r
     JOIN users ru ON ru.id = r.requester_id
     JOIN departments rd ON rd.id = r.requester_department_id
     JOIN warehouses w ON w.id = r.source_warehouse_id
     LEFT JOIN users xu ON xu.id = r.rejected_by
     LEFT JOIN users su ON su.id = r.short_closed_by
     WHERE r.id = $1`,
    [id]
  )
}

export interface ListFilter {
  scope: 'mine' | 'to-approve' | 'to-issue' | 'all'
  status?: RequisitionStatus
  warehouseId?: number
  departmentId?: number
  from?: string
  to?: string
  page: number
  pageSize: number
  sort?: string
}

export interface ListScope {
  userId: number
  departmentId: number | null
  headOfDepartmentIds: number[]
  keeperOfWarehouseIds: number[]
  seesEverything: boolean
}

const SORT = { createdAt: 'r.created_at', needByDate: 'r.need_by_date', docNo: 'r.doc_no' }

export async function list(
  db: Database,
  filter: ListFilter,
  scope: ListScope
): Promise<{ rows: unknown[]; total: number }> {
  /*
   * One WHERE for every scope, so "which of these may I see" is decided in one
   * place. `to-approve` is the interesting one: it is whichever step is
   * outstanding *and* is mine to take — the requester's own head while it is
   * SUBMITTED, the owner's head after that.
   */
  const where = `
    WHERE ($2::text IS NULL OR r.status = $2)
      AND ($3::bigint IS NULL OR r.source_warehouse_id = $3)
      AND ($4::bigint IS NULL OR r.requester_department_id = $4)
      AND ($5::date IS NULL OR r.created_at::date >= $5)
      AND ($6::date IS NULL OR r.created_at::date <= $6)
      AND CASE $7::text
        WHEN 'mine' THEN r.requester_id = $1
        WHEN 'to-issue' THEN r.status IN ('APPROVED', 'PARTIALLY_ISSUED')
             AND ($10::boolean IS TRUE OR r.source_warehouse_id = ANY ($9::bigint[]))
        WHEN 'to-approve' THEN
          (r.status = 'SUBMITTED' AND (
             ($10::boolean IS TRUE)
             OR r.requester_department_id = ANY ($8::bigint[])
             OR w.department_id = ANY ($8::bigint[])))
          OR (r.status = 'APPROVED_BY_REQUESTER_DEPT' AND (
             ($10::boolean IS TRUE) OR w.department_id = ANY ($8::bigint[])))
        ELSE
          $10::boolean IS TRUE
          OR r.requester_id = $1
          OR r.requester_department_id = ANY ($8::bigint[])
          OR w.department_id = ANY ($8::bigint[])
          OR r.source_warehouse_id = ANY ($9::bigint[])
      END
  `
  const params = [
    scope.userId,
    filter.status ?? null,
    filter.warehouseId ?? null,
    filter.departmentId ?? null,
    filter.from ?? null,
    filter.to ?? null,
    filter.scope,
    scope.headOfDepartmentIds,
    scope.keeperOfWarehouseIds,
    scope.seesEverything
  ]
  const total = await db.one<{ count: string }>(
    `SELECT count(*) FROM requisitions r JOIN warehouses w ON w.id = r.source_warehouse_id ${where}`,
    params
  )
  const rows = await db.query(
    `SELECT r.id::int AS "id", r.doc_no AS "docNo", r.status, r.is_cross_department AS "isCrossDepartment",
            r.need_by_date::text AS "needByDate", r.purpose, r.row_version AS "rowVersion",
            ${UTC('r.created_at')} AS "createdAt",
            (SELECT count(*)::int FROM requisition_lines l WHERE l.requisition_id = r.id) AS "lineCount",
            ${USER_JSON('ru')} AS "requester",
            jsonb_build_object('id', rd.id::int, 'code', rd.code, 'nameEn', rd.name_en) AS "requesterDepartment",
            jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) AS "sourceWarehouse"
     FROM requisitions r
     JOIN users ru ON ru.id = r.requester_id
     JOIN departments rd ON rd.id = r.requester_department_id
     JOIN warehouses w ON w.id = r.source_warehouse_id
     ${where}
     ORDER BY ${orderBy(filter.sort, SORT, 'r.created_at DESC')}
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

// ── writing ───────────────────────────────────────────────────────────────

export async function insert(
  client: Client,
  input: { requesterId: number; requesterDepartmentId: number; sourceWarehouseId: number; needByDate?: string | null; purpose: string }
): Promise<{ id: number; docNo: string }> {
  const { rows } = await client.query<{ id: number; docNo: string }>(
    `INSERT INTO requisitions (doc_no, requester_id, requester_department_id, source_warehouse_id,
                               is_cross_department, need_by_date, purpose)
     VALUES ('pending', $1, $2, $3, false, $4, $5)
     RETURNING id::int AS "id", doc_no AS "docNo"`,
    [input.requesterId, input.requesterDepartmentId, input.sourceWarehouseId, input.needByDate ?? null, input.purpose]
  )
  return rows[0]!
}

export interface LineInsert {
  itemId: number
  unitId: number
  factorToBase: number
  qtyRequested: number
  remark?: string | null
}

export async function replaceLines(client: Client, requisitionId: number, rows: LineInsert[]): Promise<void> {
  await client.query('DELETE FROM requisition_lines WHERE requisition_id = $1', [requisitionId])
  for (const [index, line] of rows.entries()) {
    await client.query(
      `INSERT INTO requisition_lines (requisition_id, line_no, item_id, unit_id, factor_to_base, qty_requested, remark)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [requisitionId, index + 1, line.itemId, line.unitId, line.factorToBase, line.qtyRequested, line.remark ?? null]
    )
  }
}

export async function update(
  client: Client,
  id: number,
  rowVersion: number,
  set: string,
  params: unknown[]
): Promise<boolean> {
  const { rowCount } = await client.query(`UPDATE requisitions SET ${set} WHERE id = $1 AND row_version = $2`, [
    id,
    rowVersion,
    ...params
  ])
  return rowCount === 1
}

export async function setApprovedQuantities(
  client: Client,
  requisitionId: number,
  quantities: { lineId: number; qtyApproved: number }[]
): Promise<void> {
  for (const line of quantities) {
    await client.query('UPDATE requisition_lines SET qty_approved = $3 WHERE id = $2 AND requisition_id = $1', [
      requisitionId,
      line.lineId,
      line.qtyApproved
    ])
  }
}

export async function addIssued(client: Client, lineId: number, qty: number): Promise<void> {
  await client.query('UPDATE requisition_lines SET qty_issued = qty_issued + $2 WHERE id = $1', [lineId, qty])
}

export async function recordDecision(
  client: Client,
  input: {
    requisitionId: number
    stepNo: 1 | 2
    approverId: number
    actedAsRole: string
    action: 'APPROVE' | 'REJECT'
    comment?: string | null
  }
): Promise<void> {
  await client.query(
    `INSERT INTO requisition_approvals (requisition_id, step_no, step, approver_id, acted_as_role, action, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.requisitionId,
      input.stepNo,
      input.stepNo === 1 ? 'REQUESTER_DEPARTMENT' : 'OWNER_DEPARTMENT',
      input.approverId,
      input.actedAsRole,
      input.action,
      input.comment ?? null
    ]
  )
}

// ── what a store offers, and what is waiting for whom ─────────────────────

export interface CatalogFilter {
  warehouseId: number
  q?: string
  categoryId?: number
  shareableOnly: boolean
  page: number
  pageSize: number
}

export async function catalog(db: Database, filter: CatalogFilter): Promise<{ rows: unknown[]; total: number }> {
  const where = `
    FROM items i
    JOIN item_categories c ON c.id = i.category_id
    JOIN units bu ON bu.id = i.base_unit_id
    JOIN warehouses w ON w.id = $1
    WHERE i.is_active
      AND ($4::boolean IS NOT TRUE OR i.is_shareable)
      AND ($2::text IS NULL OR i.code ILIKE $2 OR i.name_en ILIKE $2 OR i.name_th ILIKE $2)
      AND ($3::bigint IS NULL OR i.category_id = $3)
      AND (EXISTS (SELECT 1 FROM stock_balances b WHERE b.item_id = i.id AND b.warehouse_id = $1 AND b.qty > 0)
           OR EXISTS (SELECT 1 FROM item_warehouse_settings s WHERE s.item_id = i.id AND s.warehouse_id = $1))
  `
  const params = [filter.warehouseId, filter.q ? likePattern(filter.q) : null, filter.categoryId ?? null, filter.shareableOnly]
  const total = await db.one<{ count: string }>(`SELECT count(*) ${where}`, params)
  const rows = await db.query(
    `SELECT jsonb_build_object('id', i.id::int, 'code', i.code, 'nameEn', i.name_en, 'nameTh', i.name_th,
              'itemType', i.item_type,
              'baseUnit', jsonb_build_object('id', bu.id::int, 'code', bu.code, 'name', bu.name)) AS "item",
            jsonb_build_object('id', c.id::int, 'code', c.code, 'name', c.name,
              'parentId', c.parent_id::int, 'isActive', c.is_active) AS "category",
            jsonb_build_object('id', w.id::int, 'code', w.code, 'name', w.name, 'departmentId', w.department_id::int) AS "warehouse",
            coalesce((SELECT sum(b.qty) FROM stock_balances b
                      WHERE b.item_id = i.id AND b.warehouse_id = $1), 0)::float8 AS "available",
            coalesce((SELECT jsonb_agg(jsonb_build_object(
                        'unit', jsonb_build_object('id', u.id::int, 'code', u.code, 'name', u.name),
                        'factorToBase', iu.factor_to_base::float8) ORDER BY iu.factor_to_base)
                      FROM item_units iu JOIN units u ON u.id = iu.unit_id
                      WHERE iu.item_id = i.id), '[]'::jsonb) AS "units"
     ${where}
     ORDER BY i.code
     LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`,
    params
  )
  return { rows, total: Number(total?.count ?? 0) }
}

/** The three numbers on the dashboard that come from requisitions. */
export async function dashboardCounts(
  db: Database,
  scope: ListScope & { warehouseId: number | null }
): Promise<{ mineOpen: number; toApprove: number; toIssue: number }> {
  const row = await db.one<{ mineOpen: string; toApprove: string; toIssue: string }>(
    `SELECT
       (SELECT count(*) FROM requisitions r
         WHERE r.requester_id = $1
           AND r.status NOT IN ('RECEIVED', 'REJECTED', 'CANCELLED')) AS "mineOpen",
       (SELECT count(*) FROM requisitions r JOIN warehouses w ON w.id = r.source_warehouse_id
         WHERE (r.status = 'SUBMITTED' AND (r.requester_department_id = ANY ($2::bigint[]) OR w.department_id = ANY ($2::bigint[])))
            OR (r.status = 'APPROVED_BY_REQUESTER_DEPT' AND w.department_id = ANY ($2::bigint[]))) AS "toApprove",
       (SELECT count(*) FROM requisitions r
         WHERE r.status IN ('APPROVED', 'PARTIALLY_ISSUED')
           AND ($3::bigint IS NULL OR r.source_warehouse_id = $3)
           AND ($5::boolean IS TRUE OR r.source_warehouse_id = ANY ($4::bigint[]))) AS "toIssue"`,
    [scope.userId, scope.headOfDepartmentIds, scope.warehouseId, scope.keeperOfWarehouseIds, scope.seesEverything]
  )
  return {
    mineOpen: Number(row?.mineOpen ?? 0),
    toApprove: Number(row?.toApprove ?? 0),
    toIssue: Number(row?.toIssue ?? 0)
  }
}

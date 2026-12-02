/**
 * Asking another department for stock, and the decisions that get it handed
 * over.
 *
 * ── The path a requisition walks ──────────────────────────────────────────
 *
 *   DRAFT → SUBMITTED → [the asker's own head] → [the owner's head] → APPROVED
 *         → PARTIALLY_ISSUED → ISSUED → RECEIVED
 *
 * Only the two ends are fixed. Which approvals happen in the middle is a
 * setting, and the settings are the customer's decisions (spec 8.2, 8.3 and
 * ARCHITECTURE §5.5):
 *
 *  - **The owning department always decides** (BR-07). Nobody hands stock out
 *    of a store without its own department agreeing, and the database will not
 *    let the status reach APPROVED without that decision on record.
 *  - **The asker's own head is optional** and off by default. Turning it on
 *    adds a first step for requests that cross departments.
 *  - **A request inside one's own department** may be decided by whoever keeps
 *    the store rather than by the head (`requisition.internalRequiresApproval`
 *    off). There the owner and the asker are the same department, and the
 *    keeper is the person who would hand it over anyway. Somebody still
 *    decides, and it is still on record: the database refuses an approval by
 *    the person who raised the request, whatever the setting says.
 *
 * ── Two rules that are not the database's ─────────────────────────────────
 *
 *  - **Nobody approves their own request.** Not even an administrator.
 *  - **Approving reserves nothing.** `available` on every line is the balance
 *    right now; two approved requisitions can still race for the last box, and
 *    the one that is issued second is refused by the ledger. That is
 *    deliberate: a reservation nobody honours is worse than none.
 */
import { ApiError } from '../../common/errors.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import { isAdmin, isAuditor } from '../../auth/guard.ts'
import type { Client } from '../../db/pool.ts'
import { findWarehouse } from '../master/organization.repository.ts'
import { getSettings } from '../admin/people.service.ts'
import { issueForRequisition } from '../stock/stock.service.ts'
import * as repository from './requisition.repository.ts'
import type { LineFacts, RequisitionFacts } from './requisition.repository.ts'

function write<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, work)
}

function scopeOf(context: Context): repository.ListScope {
  const { caller } = context
  return {
    userId: caller.user.id,
    departmentId: caller.department?.id ?? null,
    headOfDepartmentIds: caller.can.headOfDepartmentIds,
    keeperOfWarehouseIds: caller.can.keeperOfWarehouseIds,
    seesEverything: isAdmin(caller) || isAuditor(caller)
  }
}

// ── reading ───────────────────────────────────────────────────────────────

export async function listRequisitions(
  context: Context,
  filter: repository.ListFilter
): Promise<{ rows: unknown[]; total: number }> {
  if (filter.scope === 'all' && !scopeOf(context).seesEverything && context.caller.can.headOfDepartmentIds.length === 0) {
    throw ApiError.forbidden('Only an administrator, an auditor or a department head can see every requisition.')
  }
  return repository.list(context.db, filter, scopeOf(context))
}

export async function getRequisition(context: Context, id: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  await requireInvolved(context, facts)
  const requisition = await repository.findOne(context.db, id)
  if (!requisition) throw ApiError.notFound('There is no requisition with that id.')
  return { ...requisition, waitingFor: await waitingFor(context, facts) }
}

export async function browseCatalog(
  context: Context,
  filter: { warehouseId: number; q?: string; categoryId?: number; page: number; pageSize: number }
): Promise<{ rows: unknown[]; total: number }> {
  const warehouse = await findWarehouse(context.db, filter.warehouseId)
  if (!warehouse) throw ApiError.notFound('There is no store with that id.')
  // One's own store shows everything in it; another department's shows only
  // what its owner has opened to other departments.
  const own = context.caller.department?.id === warehouse.department.id
  return repository.catalog(context.db, { ...filter, shareableOnly: !own })
}

// ── writing a draft ───────────────────────────────────────────────────────

export interface LineInput {
  itemId: number
  unitId?: number
  qtyRequested: number
  remark?: string
}

export async function createRequisition(
  context: Context,
  input: { sourceWarehouseId: number; needByDate?: string; purpose: string; lines: LineInput[] }
): Promise<Record<string, unknown>> {
  const { caller } = context
  if (!caller.department) {
    throw ApiError.forbidden(
      'TCF Workspace does not place you in a department yet, so a request cannot say who it is for. Ask an administrator to set it.'
    )
  }
  if (isAuditor(caller) && !isAdmin(caller)) {
    throw ApiError.forbidden('An auditor reads the stores; they do not request from them.')
  }
  const warehouse = await findWarehouse(context.db, input.sourceWarehouseId)
  if (!warehouse) {
    throw ApiError.validation('There is no store with that id.', [{ field: 'sourceWarehouseId', message: 'Choose one that exists.' }])
  }

  const lines = await resolveLines(context, input.sourceWarehouseId, input.lines, warehouse.department.id !== caller.department.id)
  const id = await write(context, async (client) => {
    const created = await repository.insert(client, {
      requesterId: caller.user.id,
      requesterDepartmentId: caller.department!.id,
      sourceWarehouseId: input.sourceWarehouseId,
      needByDate: input.needByDate ?? null,
      purpose: input.purpose
    })
    await repository.replaceLines(client, created.id, lines)
    return created.id
  })
  return getRequisition(context, id)
}

export async function updateRequisition(
  context: Context,
  id: number,
  rowVersion: number,
  patch: { needByDate?: string | null; purpose?: string; lines?: LineInput[] }
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  if (facts.status !== 'DRAFT') throw ApiError.conflict(`${facts.docNo} has been sent already, so it can no longer be edited.`)
  if (facts.requesterId !== context.caller.user.id && !isAdmin(context.caller)) {
    throw ApiError.forbidden('Only the person who raised a request can edit it.')
  }

  const warehouse = await findWarehouse(context.db, facts.sourceWarehouseId)
  const lines = patch.lines
    ? await resolveLines(context, facts.sourceWarehouseId, patch.lines, warehouse?.department.id !== facts.requesterDepartmentId)
    : null

  await write(context, async (client) => {
    const changed = await repository.update(
      client,
      id,
      rowVersion,
      `need_by_date = CASE WHEN $3 THEN $4::date ELSE need_by_date END,
       purpose = coalesce($5, purpose)`,
      ['needByDate' in patch, patch.needByDate ?? null, patch.purpose ?? null]
    )
    if (!changed) throw staleVersion()
    if (lines) await repository.replaceLines(client, id, lines)
  })
  return getRequisition(context, id)
}

// ── the decisions ─────────────────────────────────────────────────────────

export async function submitRequisition(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  if (facts.requesterId !== context.caller.user.id && !isAdmin(context.caller)) {
    throw ApiError.forbidden('Only the person who raised a request can send it.')
  }
  if (facts.status !== 'DRAFT') throw ApiError.conflict(`${facts.docNo} has been sent already.`)

  const lines = await repository.lines(context.db, id)
  if (lines.length === 0) throw ApiError.validation('A request with no lines asks for nothing. Add what you need first.')

  await write(context, async (client) => {
    if (!(await repository.update(client, id, rowVersion, `status = 'SUBMITTED', submitted_at = now()`, []))) {
      throw staleVersion()
    }
  })
  return getRequisition(context, id)
}

export async function approveRequisition(
  context: Context,
  id: number,
  rowVersion: number,
  input: { lines?: { lineId: number; qtyApproved: number }[]; comment?: string }
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  const step = await nextStep(context, facts)
  if (!step) throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)}, so there is nothing to approve.`)
  await requireDecider(context, facts, step)

  const lines = await repository.lines(context.db, id)
  const approved = quantitiesFor(lines, input.lines)
  if (step === 2 && approved.every((line) => line.qtyApproved === 0)) {
    throw ApiError.validation('An approval has to approve something. Reject it instead, with a reason.')
  }

  await write(context, async (client) => {
    await repository.recordDecision(client, {
      requisitionId: id,
      stepNo: step,
      approverId: context.caller.user.id,
      actedAsRole: isAdmin(context.caller) ? 'SYS_ADMIN' : 'DEPT_HEAD',
      action: 'APPROVE',
      comment: input.comment ?? null
    })
    if (step === 2) await repository.setApprovedQuantities(client, id, approved)

    const status = step === 1 ? 'APPROVED_BY_REQUESTER_DEPT' : 'APPROVED'
    const changed = await repository.update(
      client,
      id,
      rowVersion,
      step === 1 ? `status = 'APPROVED_BY_REQUESTER_DEPT'` : `status = 'APPROVED', approved_at = now()`,
      []
    )
    if (!changed) throw staleVersion()
    void status
  })
  return getRequisition(context, id)
}

export async function rejectRequisition(
  context: Context,
  id: number,
  rowVersion: number,
  reason: string
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  const step = await nextStep(context, facts)

  if (step) {
    await requireDecider(context, facts, step)
  } else if (facts.status === 'APPROVED' && !facts.issuedAnything) {
    // The keeper looks in the cupboard and it is not there. Spec 8.3 lets them
    // refuse rather than leave the request waiting forever.
    requireKeeperOfSource(context, facts, 'refuse this request')
  } else {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)}, so it cannot be refused now.`)
  }

  await write(context, async (client) => {
    if (step) {
      await repository.recordDecision(client, {
        requisitionId: id,
        stepNo: step,
        approverId: context.caller.user.id,
        actedAsRole: isAdmin(context.caller) ? 'SYS_ADMIN' : 'DEPT_HEAD',
        action: 'REJECT',
        comment: reason
      })
    }
    const changed = await repository.update(
      client,
      id,
      rowVersion,
      `status = 'REJECTED', rejected_by = $3, rejected_at = now(), rejection_reason = $4`,
      [context.caller.user.id, reason]
    )
    if (!changed) throw staleVersion()
  })
  return getRequisition(context, id)
}

export async function cancelRequisition(
  context: Context,
  id: number,
  rowVersion: number,
  reason: string
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  if (facts.requesterId !== context.caller.user.id && !isAdmin(context.caller)) {
    throw ApiError.forbidden('Only the person who raised a request can cancel it.')
  }
  if (facts.issuedAnything) {
    throw ApiError.conflict('Part of this request has already been handed over, so it cannot be cancelled. Return what you have instead.')
  }
  if (['RECEIVED', 'REJECTED', 'CANCELLED'].includes(facts.status)) {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)} already.`)
  }

  await write(context, async (client) => {
    if (
      !(await repository.update(
        client,
        id,
        rowVersion,
        `status = 'CANCELLED', cancelled_at = now(), cancel_reason = $3`,
        [reason]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getRequisition(context, id)
}

// ── handing it over ───────────────────────────────────────────────────────

export async function issueRequisition(
  context: Context,
  id: number,
  input: { rowVersion: number; postingDate?: string; lines: { lineId: number; qtyIssued: number; locationId?: number; assetUnitIds?: number[] }[] }
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireKeeperOfSource(context, facts, 'hand this over')
  if (facts.status !== 'APPROVED' && facts.status !== 'PARTIALLY_ISSUED') {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)}, so nothing can be handed over against it.`)
  }

  const lines = await repository.lines(context.db, id)
  const handing = input.lines.map((asked) => {
    const line = lines.find((one) => one.id === asked.lineId)
    if (!line) {
      throw ApiError.validation('That line is not part of this request.', [
        { field: 'lines', message: `Line ${asked.lineId} is not one of its lines.` }
      ])
    }
    const outstanding = (line.qtyApproved ?? 0) - line.qtyIssued
    if (asked.qtyIssued > outstanding + 1e-9) {
      throw ApiError.validation(`Line ${line.lineNo} has ${outstanding} left to hand over, not ${asked.qtyIssued}.`, [
        { field: 'lines', message: 'Hand over at most what is still outstanding.' }
      ])
    }
    return { line, asked }
  })

  // One ISSUE document for the lot, written and posted by the stock module —
  // the only place that moves stock.
  const issued = await issueForRequisition(context, {
    warehouseId: facts.sourceWarehouseId,
    requisitionId: id,
    counterpartyDepartmentId: facts.requesterDepartmentId,
    remark: `Against ${facts.docNo}`,
    ...(input.postingDate ? { postingDate: input.postingDate } : {}),
    lines: handing.map(({ line, asked }) => ({
      itemId: line.itemId,
      unitId: line.unitId,
      qty: asked.qtyIssued,
      requisitionLineId: line.id,
      ...(asked.locationId ? { locationId: asked.locationId } : {}),
      ...(asked.assetUnitIds ? { assetUnitIds: asked.assetUnitIds } : {})
    }))
  })

  await write(context, async (client) => {
    for (const { line, asked } of handing) await repository.addIssued(client, line.id, asked.qtyIssued)
    const after = await repository.lines(client, id)
    const everythingOut = after.every((line) => line.qtyIssued >= (line.qtyApproved ?? 0) - 1e-9)
    const fresh = await repository.facts(context.db, id)
    if (
      !(await repository.update(
        client,
        id,
        fresh?.rowVersion ?? input.rowVersion,
        `status = $3`,
        [everythingOut ? 'ISSUED' : 'PARTIALLY_ISSUED']
      ))
    ) {
      throw staleVersion()
    }
  })
  void issued
  return getRequisition(context, id)
}

export async function closeShort(
  context: Context,
  id: number,
  rowVersion: number,
  reason: string
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireKeeperOfSource(context, facts, 'close this request short')
  if (facts.status !== 'PARTIALLY_ISSUED') {
    throw ApiError.conflict('Only a part-filled request is closed short.')
  }
  await write(context, async (client) => {
    if (
      !(await repository.update(
        client,
        id,
        rowVersion,
        `status = 'ISSUED', short_closed_by = $3, short_closed_at = now(), short_close_reason = $4`,
        [context.caller.user.id, reason]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getRequisition(context, id)
}

export async function confirmReceipt(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  if (facts.requesterId !== context.caller.user.id && !isAdmin(context.caller)) {
    throw ApiError.forbidden('Only the person who asked for it confirms they have it.')
  }
  if (facts.status !== 'ISSUED') {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)}, so there is nothing to confirm yet.`)
  }
  await write(context, async (client) => {
    if (!(await repository.update(client, id, rowVersion, `status = 'RECEIVED', received_at = now()`, []))) {
      throw staleVersion()
    }
  })
  return getRequisition(context, id)
}

// ── the rules behind all of that ──────────────────────────────────────────

/** Which approval step is outstanding, or null when none is. */
async function nextStep(context: Context, facts: RequisitionFacts): Promise<1 | 2 | null> {
  if (facts.status === 'APPROVED_BY_REQUESTER_DEPT') return 2
  if (facts.status !== 'SUBMITTED') return null
  const settings = await getSettings(context)
  const wantsFirstStep = facts.isCrossDepartment && settings.requisition.requesterDepartmentApproval
  return wantsFirstStep && !facts.approvedSteps.includes(1) ? 1 : 2
}

/** Whose move it is, for the step tracker on the screen. */
async function waitingFor(context: Context, facts: RequisitionFacts): Promise<string | null> {
  switch (facts.status) {
    case 'DRAFT':
      return 'REQUESTER'
    case 'SUBMITTED':
    case 'APPROVED_BY_REQUESTER_DEPT': {
      const step = await nextStep(context, facts)
      return step === 1 ? 'REQUESTER_DEPARTMENT_HEAD' : 'OWNER_DEPARTMENT_HEAD'
    }
    case 'APPROVED':
    case 'PARTIALLY_ISSUED':
      return 'STOCK_KEEPER'
    case 'ISSUED':
      return 'REQUESTER'
    default:
      return null
  }
}

async function requireDecider(context: Context, facts: RequisitionFacts, step: 1 | 2): Promise<void> {
  const { caller } = context
  /*
   * The database says this too (migration 006), and it says it for everybody
   * including an administrator. Saying it here first turns it into a sentence
   * the person can act on.
   */
  if (facts.requesterId === caller.user.id) {
    throw ApiError.forbidden('The person who raised a request does not decide on it. Ask the head who does.')
  }
  const department = step === 1 ? facts.requesterDepartmentId : facts.ownerDepartmentId
  if (isAdmin(caller) || caller.can.headOfDepartmentIds.includes(department)) return

  // A request inside one's own department, where the setting says the head
  // need not be involved: whoever keeps the store decides instead.
  if (step === 2 && !facts.isCrossDepartment) {
    const settings = await getSettings(context)
    if (!settings.requisition.internalRequiresApproval && caller.can.keeperOfWarehouseIds.includes(facts.sourceWarehouseId)) {
      return
    }
  }
  throw ApiError.forbidden(
    step === 1
      ? "This step is the asking department's head."
      : "This step is the owning department's head — the store belongs to them."
  )
}

function requireKeeperOfSource(context: Context, facts: RequisitionFacts, what: string): void {
  const { caller } = context
  if (isAdmin(caller) || caller.can.keeperOfWarehouseIds.includes(facts.sourceWarehouseId)) return
  throw ApiError.forbidden(`Only the store's keeper or an administrator can ${what}.`)
}

/** The requester, the heads and keepers involved, an administrator or an auditor. */
async function requireInvolved(context: Context, facts: RequisitionFacts): Promise<void> {
  const { caller } = context
  if (isAdmin(caller) || isAuditor(caller)) return
  if (facts.requesterId === caller.user.id) return
  if (caller.can.keeperOfWarehouseIds.includes(facts.sourceWarehouseId)) return
  if (caller.can.headOfDepartmentIds.includes(facts.requesterDepartmentId)) return
  if (caller.can.headOfDepartmentIds.includes(facts.ownerDepartmentId)) return
  if (caller.department?.id === facts.requesterDepartmentId) return
  throw ApiError.forbidden('That request is not yours to see.')
}

/** What the approver allowed, defaulting to everything asked for. */
function quantitiesFor(
  lines: LineFacts[],
  given: { lineId: number; qtyApproved: number }[] | undefined
): { lineId: number; qtyApproved: number }[] {
  return lines.map((line) => {
    const said = given?.find((one) => one.lineId === line.id)
    const qty = said ? said.qtyApproved : line.qtyRequested
    if (qty > line.qtyRequested + 1e-9) {
      throw ApiError.validation(`Line ${line.lineNo} cannot be approved for more than was asked for.`, [
        { field: 'lines', message: `Asked for ${line.qtyRequested}.` }
      ])
    }
    return { lineId: line.id, qtyApproved: qty }
  })
}

async function resolveLines(
  context: Context,
  warehouseId: number,
  lines: LineInput[],
  otherDepartment: boolean
): Promise<repository.LineInsert[]> {
  if (lines.length === 0) throw ApiError.validation('A request needs at least one line.')
  const resolved: repository.LineInsert[] = []

  for (const [index, line] of lines.entries()) {
    const field = (name: string): string => `lines[${index}].${name}`
    const item = await context.db.one<{ id: number; code: string; isActive: boolean; isShareable: boolean; baseUnitId: number }>(
      `SELECT id::int AS "id", code, is_active AS "isActive", is_shareable AS "isShareable", base_unit_id::int AS "baseUnitId"
       FROM items WHERE id = $1`,
      [line.itemId]
    )
    if (!item) throw ApiError.validation('There is no item with that id.', [{ field: field('itemId'), message: 'Choose one from the catalogue.' }])
    if (!item.isActive) throw ApiError.validation(`${item.code} is no longer in use.`, [{ field: field('itemId'), message: 'Choose an item that is in use.' }])
    if (otherDepartment && !item.isShareable) {
      throw ApiError.validation(`${item.code} is not shared with other departments.`, [
        { field: field('itemId'), message: 'Ask that department directly, or choose something they share.' }
      ])
    }

    const unitId = line.unitId ?? item.baseUnitId
    const conversion = await context.db.one<{ factorToBase: number }>(
      'SELECT factor_to_base::float8 AS "factorToBase" FROM item_units WHERE item_id = $1 AND unit_id = $2',
      [item.id, unitId]
    )
    if (!conversion) {
      throw ApiError.validation(`${item.code} is not counted in that unit.`, [{ field: field('unitId'), message: "Choose one of the item's units." }])
    }

    resolved.push({
      itemId: item.id,
      unitId,
      factorToBase: conversion.factorToBase,
      qtyRequested: line.qtyRequested,
      remark: line.remark ?? null
    })
  }
  void warehouseId
  return resolved
}

async function mustFind(context: Context, id: number): Promise<RequisitionFacts> {
  const facts = await repository.facts(context.db, id)
  if (!facts) throw ApiError.notFound('There is no request with that id.')
  return facts
}

function spell(status: string): string {
  return status.toLowerCase().replaceAll('_', ' ')
}

function staleVersion(): ApiError {
  return ApiError.conflict('Somebody changed this request first. Open it again to see where it stands.')
}

/** The dashboard's three requisition figures, for whoever is asking. */
export async function dashboardCounts(
  context: Context,
  warehouseId: number | null
): Promise<{ mineOpen: number; toApprove: number; toIssue: number }> {
  return repository.dashboardCounts(context.db, { ...scopeOf(context), warehouseId })
}

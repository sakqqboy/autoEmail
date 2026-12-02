import { readableProgramWarehouses } from '../app-control/program-access.ts'
/**
 * What may be written on a stock document, who may write it, and what happens
 * when it is posted.
 *
 * The division of labour with the database is deliberate and worth stating
 * once:
 *
 *   **The database refuses.** Negative stock, a frozen store, a closed month, a
 *   line posted twice, a status jumping a step, a reversal that does not mirror
 *   its original — every one of those is a trigger in migration 006, and would
 *   still refuse if this file had a bug in it.
 *
 *   **This file explains.** It checks the same things first, in the caller's
 *   terms, so the operator reads "there are 4 left, you asked for 10" rather
 *   than a SQLSTATE. Where the two disagree the database wins, and its refusal
 *   comes back through `fromDatabaseError` as the contract's error code.
 *
 * Two rules here are the customer's, not the database's:
 *
 *  - **An adjustment is never approved by whoever raised it** (BR-08). The
 *    database enforces it with a CHECK; this gives the sentence.
 *  - **Nothing is retried automatically.** A posting that fails leaves the
 *    document exactly as it was, and posting again is a deliberate act with a
 *    new idempotency key.
 */
import { createHash } from 'node:crypto'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import { isAdmin, isAuditor, keepsWarehouse } from '../../auth/guard.ts'
import type { Client } from '../../db/pool.ts'
import { findWarehouse } from '../master/organization.repository.ts'
import * as repository from './stock.repository.ts'
import type { DocType, DocumentFacts, LineRow, MovementType } from './stock.repository.ts'

function write<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, work)
}

// ── who may touch what ────────────────────────────────────────────────────

/** Keeping the store, or administering the system. Nothing else writes stock. */
function requireKeeper(context: Context, warehouseId: number, what: string): void {
  if (isAdmin(context.caller) || keepsWarehouse(context.caller, warehouseId)) return
  throw ApiError.forbidden(`Only this store's keeper or an administrator can ${what}.`)
}

/**
 * Reading a store: its own department, anyone with a role over it, an
 * administrator or an auditor. Everyone else is told it is not theirs rather
 * than shown it.
 */
async function requireReader(context: Context, warehouseId: number): Promise<void> {
  const { caller } = context
  if (isAdmin(caller) || isAuditor(caller) || keepsWarehouse(caller, warehouseId)) return
  const warehouse = await findWarehouse(context.db, warehouseId)
  if (!warehouse) throw ApiError.notFound('There is no store with that id.')
  if (caller.department?.id === warehouse.department.id) return
  if (caller.can.headOfDepartmentIds.includes(warehouse.department.id)) return
  throw ApiError.forbidden('That store belongs to another department. You can see what it shares on the Request screen.')
}

/** The stores this person may see documents for; null means "all of them". */
function visibleWarehouses(context: Context): Promise<number[] | null> {
  return readableProgramWarehouses(context.db, context.caller, null)
}

// ── reading ───────────────────────────────────────────────────────────────

export async function listDocuments(
  context: Context,
  filter: repository.DocumentFilter
): Promise<{ rows: unknown[]; total: number }> {
  if (filter.warehouseId !== undefined) await requireReader(context, filter.warehouseId)
  else if (!isAdmin(context.caller) && !isAuditor(context.caller)) {
    throw ApiError.validation('Name the store whose documents you want to see.', [
      { field: 'warehouseId', message: 'Required unless you are an administrator or an auditor.' }
    ])
  }
  return repository.listDocuments(context.db, filter, await visibleWarehouses(context))
}

export async function getDocument(context: Context, id: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  // The receiving store's people see an incoming transfer too — they are the
  // ones who have to confirm it.
  try {
    await requireReader(context, facts.warehouseId)
  } catch (error) {
    if (facts.toWarehouseId === null) throw error
    await requireReader(context, facts.toWarehouseId)
  }
  const document = await repository.findDocument(context.db, id)
  if (!document) throw ApiError.notFound('There is no document with that id.')
  return document
}

export async function listBalances(
  context: Context,
  filter: repository.BalanceFilter
): Promise<{ rows: unknown[]; total: number }> {
  await requireReader(context, filter.warehouseId)
  return repository.listBalances(context.db, filter)
}

export async function listLedger(
  context: Context,
  filter: repository.LedgerFilter
): Promise<{ rows: unknown[]; total: number }> {
  await requireReader(context, filter.warehouseId)
  return repository.listLedger(context.db, filter)
}

export async function itemStock(context: Context, itemId: number, warehouseId: number): Promise<unknown[]> {
  await requireReader(context, warehouseId)
  return repository.itemStock(context.db, itemId, warehouseId)
}

/**
 * The stock half of the dashboard. The requisition half is added by the
 * dashboard module, which is the only place that knows about both.
 *
 * A department with no store of its own gets nulls rather than zeros: it has
 * no shelf to report on, and a row of zeros would read as an empty store
 * rather than as no store.
 */
export interface StoreFigures {
  warehouse: { id: number; code: string; name: string; departmentId: number } | null
  stock: { itemCount: number; lowStockCount: number; outOfStockCount: number } | null
  currentCount: null
  incomingTransfers: number
}

export async function storeFigures(context: Context, warehouseId: number | undefined): Promise<StoreFigures> {
  const chosen = warehouseId ?? (await ownWarehouse(context))
  if (chosen === null) {
    return { warehouse: null, stock: null, currentCount: null, incomingTransfers: 0 }
  }
  await requireReader(context, chosen)
  const warehouse = await findWarehouse(context.db, chosen)
  if (!warehouse) throw ApiError.notFound('There is no store with that id.')
  const counts = await repository.dashboardCounts(context.db, chosen)
  return {
    warehouse: { id: warehouse.id, code: warehouse.code, name: warehouse.name, departmentId: warehouse.department.id },
    stock: { itemCount: counts.itemCount, lowStockCount: counts.lowStockCount, outOfStockCount: counts.outOfStockCount },
    currentCount: null,
    incomingTransfers: counts.incomingTransfers
  }
}

async function ownWarehouse(context: Context): Promise<number | null> {
  if (!context.caller.department) return null
  const rows = await context.db.query<{ id: number }>(
    'SELECT id::int AS "id" FROM warehouses WHERE department_id = $1 AND is_active ORDER BY code LIMIT 1',
    [context.caller.department.id]
  )
  return rows[0]?.id ?? null
}

/**
 * Who the stock is going to or coming from, when the caller does not say.
 *
 * An issue is to the store's own department unless it names another — the
 * cross-department case goes through a requisition (Phase 8). A transfer
 * records the receiving department, which is what makes the cross-department
 * report add up.
 */
function counterpartyDefault(input: DocumentInput, ownDepartmentId: number): number | null {
  if (input.docType === 'ISSUE') return ownDepartmentId
  return null
}

// ── writing a draft ───────────────────────────────────────────────────────

export interface LineInput {
  itemId: number
  unitId?: number
  qty: number
  locationId?: number
  adjustSign?: -1 | 1
  unitCost?: number
  refLineId?: number
  assetUnitIds?: number[]
  remark?: string
}

export interface DocumentInput {
  docType: DocType
  warehouseId: number
  toWarehouseId?: number
  refDocumentId?: number
  reasonCode?: string
  counterpartyDepartmentId?: number
  remark?: string
  lines: LineInput[]
}

export async function createDocument(context: Context, input: DocumentInput): Promise<Record<string, unknown>> {
  requireKeeper(context, input.warehouseId, 'write a stock document for it')
  const warehouse = await findWarehouse(context.db, input.warehouseId)
  if (!warehouse) throw ApiError.validation('There is no store with that id.', [{ field: 'warehouseId', message: 'Choose one that exists.' }])

  await assertTypeShape(context, input)
  const lines = await resolveLines(context, input, input.lines)

  /*
   * One short transaction, and that is on purpose: the document number comes
   * from `next_doc_no()`, whose upsert holds a row lock until commit. Doing
   * the slow work — reading items, units, locations, pieces — before this
   * means two people saving at the same moment queue for milliseconds rather
   * than for as long as the whole request takes.
   */
  const id = await write(context, async (client) => {
    const created = await repository.insertDocument(client, {
      docType: input.docType,
      warehouseId: input.warehouseId,
      toWarehouseId: input.toWarehouseId ?? null,
      refDocumentId: input.refDocumentId ?? null,
      counterpartyDepartmentId: input.counterpartyDepartmentId ?? counterpartyDefault(input, warehouse.department.id),
      reasonCode: input.reasonCode ?? null,
      remark: input.remark ?? null,
      createdBy: context.caller.user.id
    })
    await repository.replaceLines(
      client,
      { id: created.id, docType: input.docType, warehouseId: input.warehouseId, toWarehouseId: input.toWarehouseId ?? null },
      lines
    )
    return created.id
  })
  return getDocument(context, id)
}

export async function updateDocument(
  context: Context,
  id: number,
  rowVersion: number,
  patch: { reasonCode?: string; counterpartyDepartmentId?: number; remark?: string | null; lines?: LineInput[] }
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireDraft(facts, 'edited')
  requireAuthorOrKeeper(context, facts, 'edit this document')

  const lines = patch.lines
    ? await resolveLines(
        context,
        {
          docType: facts.docType,
          warehouseId: facts.warehouseId,
          toWarehouseId: facts.toWarehouseId ?? undefined,
          refDocumentId: facts.refDocumentId ?? undefined
        },
        patch.lines
      )
    : null

  await write(context, async (client) => {
    const changed = await repository.updateDocument(
      client,
      id,
      rowVersion,
      `reason_code = coalesce($3, reason_code),
       counterparty_department_id = coalesce($4, counterparty_department_id),
       remark = CASE WHEN $5 THEN $6 ELSE remark END`,
      [patch.reasonCode ?? null, patch.counterpartyDepartmentId ?? null, 'remark' in patch, patch.remark ?? null]
    )
    if (!changed) throw staleVersion()
    if (lines) {
      await repository.replaceLines(
        client,
        { id, docType: facts.docType, warehouseId: facts.warehouseId, toWarehouseId: facts.toWarehouseId },
        lines
      )
    }
  })
  return getDocument(context, id)
}

// ── the steps ─────────────────────────────────────────────────────────────

export async function submitDocument(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  if (facts.docType !== 'ADJUST' && facts.docType !== 'SCRAP') {
    throw ApiError.validation('Only an adjustment or a write-off is sent for approval; everything else is posted directly.')
  }
  requireDraft(facts, 'sent for approval')
  requireKeeper(context, facts.warehouseId, 'send this for approval')

  await write(context, async (client) => {
    if (!(await repository.updateDocument(client, id, rowVersion, `status = 'WAITING_APPROVAL', submitted_at = now()`, []))) {
      throw staleVersion()
    }
  })
  return getDocument(context, id)
}

export async function approveDocument(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireStatus(facts, ['WAITING_APPROVAL'], 'approved')
  requireApprover(context, facts)

  await write(context, async (client) => {
    if (
      !(await repository.updateDocument(
        client,
        id,
        rowVersion,
        `status = 'APPROVED', approved_by = $3, approved_at = now()`,
        [context.caller.user.id]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getDocument(context, id)
}

export async function rejectDocument(
  context: Context,
  id: number,
  rowVersion: number,
  reason: string
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireStatus(facts, ['WAITING_APPROVAL'], 'sent back')
  requireApprover(context, facts)

  await write(context, async (client) => {
    // Back to its author as a draft, with the reason kept on the document so
    // they can read why without having to ask.
    if (
      !(await repository.updateDocument(
        client,
        id,
        rowVersion,
        `status = 'DRAFT', submitted_at = NULL, remark = concat_ws(E'\\n', remark, $3)`,
        [`Sent back: ${reason}`]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getDocument(context, id)
}

export async function cancelDocument(
  context: Context,
  id: number,
  rowVersion: number,
  reason: string
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireStatus(facts, ['DRAFT', 'WAITING_APPROVAL', 'APPROVED'], 'cancelled')
  requireAuthorOrKeeper(context, facts, 'cancel this document')

  await write(context, async (client) => {
    if (
      !(await repository.updateDocument(
        client,
        id,
        rowVersion,
        `status = 'CANCELLED', cancelled_by = $3, cancelled_at = now(), cancel_reason = $4`,
        [context.caller.user.id, reason]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getDocument(context, id)
}

export interface PostInput {
  rowVersion: number
  postingDate?: string
  newAssetUnits?: { lineId: number; units: { assetTag: string; serialNo?: string; remark?: string }[] }[]
}

/**
 * The irreversible step: the stock moves.
 *
 * Everything before this is bookkeeping. This writes the ledger, and a ledger
 * row is never edited or deleted — a mistake is undone by reversing the
 * document, which writes mirror rows rather than erasing these.
 */
export async function postDocument(context: Context, id: number, input: PostInput): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireKeeper(context, facts.warehouseId, 'post this document')

  const from = facts.docType === 'ADJUST' || facts.docType === 'SCRAP' ? ['APPROVED'] : ['DRAFT']
  requireStatus(facts, from as repository.DocStatus[], 'posted')

  const lines = await repository.documentLines(context.db, id)
  if (lines.length === 0) throw ApiError.validation('A document with no lines moves nothing. Add at least one line.')
  await assertPiecesNamed(context, facts, lines, input.newAssetUnits ?? [])

  const dispatchOnly = facts.docType === 'TRANSFER' && facts.reversalOfId === null
  await write(context, async (client) => {
    /*
     * The new pieces are tagged first, while the document is still a draft or
     * an approved adjustment. Migration 010 lets a line's pieces be named
     * until it moves stock and not a moment later, so naming them after the
     * status changed is refused with TA002 — which is what happened the first
     * time this was written the other way round.
     */
    for (const group of input.newAssetUnits ?? []) {
      const line = lines.find((one) => one.id === group.lineId)
      if (!line) continue
      const created: number[] = []
      for (const unit of group.units) {
        created.push(await repository.createAssetUnit(client, line.itemId, facts.warehouseId, line.locationId, unit))
      }
      await repository.attachAssetUnits(client, line.id, created)
      line.assetUnitIds = [...line.assetUnitIds, ...created]
    }

    const status = dispatchOnly ? 'IN_TRANSIT' : 'POSTED'
    const changed = await repository.updateDocument(
      client,
      id,
      input.rowVersion,
      `status = $3, posting_date = coalesce($4::date, bangkok_today()), posted_by = $5, posted_at = now()`,
      [status, input.postingDate ?? null, context.caller.user.id]
    )
    if (!changed) throw staleVersion()

    await writeLedger(client, context, facts, lines, { arriving: false, postingDate: input.postingDate ?? null })
    await moveAssets(client, context, facts, lines, dispatchOnly ? 'dispatch' : 'post')
  })
  return getDocument(context, id)
}

export async function confirmReceipt(
  context: Context,
  id: number,
  input: { rowVersion: number; postingDate?: string; lines?: { lineId: number; toLocationId: number }[] }
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  if (facts.docType !== 'TRANSFER' || facts.toWarehouseId === null) {
    throw ApiError.validation('Only a transfer is received; everything else lands where it was posted.')
  }
  requireKeeper(context, facts.toWarehouseId, 'receive this transfer')
  requireStatus(facts, ['IN_TRANSIT'], 'received')

  const lines = await repository.documentLines(context.db, id)
  const chosen = new Map((input.lines ?? []).map((line) => [line.lineId, line.toLocationId]))
  for (const line of lines) {
    const target =
      chosen.get(line.id) ?? (await repository.defaultLocation(context.db, line.itemId, facts.toWarehouseId))
    if (!target) throw ApiError.validation('That store has nowhere to put this. Add a place to it first.')
    line.toLocationId = target
  }

  await write(context, async (client) => {
    for (const line of lines) {
      await client.query('UPDATE stock_document_lines SET to_location_id = $2 WHERE id = $1', [line.id, line.toLocationId])
    }
    const changed = await repository.updateDocument(
      client,
      id,
      input.rowVersion,
      `status = 'POSTED', received_by = $3, received_at = now()`,
      [context.caller.user.id]
    )
    if (!changed) throw staleVersion()
    await writeLedger(client, context, facts, lines, { arriving: true, postingDate: input.postingDate ?? null })
    await moveAssets(client, context, facts, lines, 'receive')
  })
  return getDocument(context, id)
}

export async function reverseDocument(context: Context, id: number, reason: string): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireKeeper(context, facts.warehouseId, 'reverse this document')
  if (facts.status !== 'POSTED') {
    throw ApiError.conflict('Only a posted document is reversed. A draft is cancelled instead.')
  }
  if (facts.reversalOfId !== null) throw ApiError.conflict('This document is itself a reversal; it cannot be reversed again.')
  if (facts.reversedById !== null) throw ApiError.conflict(`${facts.docNo} has already been reversed.`)

  const lines = await repository.documentLines(context.db, id)
  const draft = await write(context, async (client) => {
    const created = await repository.insertDocument(client, {
      docType: facts.docType,
      warehouseId: facts.warehouseId,
      toWarehouseId: facts.toWarehouseId,
      refDocumentId: facts.refDocumentId,
      reversalOfId: facts.id,
      reasonCode: facts.docType === 'ADJUST' || facts.docType === 'SCRAP' ? 'DATA_ERROR' : null,
      remark: `Reversal of ${facts.docNo}: ${reason}`,
      createdBy: context.caller.user.id
    })
    await repository.replaceLines(
      client,
      { id: created.id, docType: facts.docType, warehouseId: facts.warehouseId, toWarehouseId: facts.toWarehouseId },
      lines.map((line) => ({
        itemId: line.itemId,
        unitId: line.unitId,
        qty: line.qty,
        factorToBase: line.factorToBase,
        locationId: line.locationId,
        adjustSign: line.adjustSign,
        refLineId: line.refLineId,
        assetUnitIds: line.assetUnitIds
      }))
    )
    return created.id
  })
  return getDocument(context, draft)
}

/**
 * Handing stock over against a requisition.
 *
 * The requisition module calls this rather than writing a document of its own:
 * **there is one place that moves stock**, the same way TCF Connect has one
 * send loop. It writes the ISSUE, names the requisition on it, and posts it in
 * a single transaction — a document that exists but was never posted would
 * leave the requisition saying stock had gone out when it had not.
 */
export async function issueForRequisition(
  context: Context,
  input: {
    warehouseId: number
    requisitionId: number
    counterpartyDepartmentId: number
    remark: string
    postingDate?: string
    lines: (LineInput & { requisitionLineId: number })[]
  }
): Promise<{ id: number; docNo: string }> {
  requireKeeper(context, input.warehouseId, 'hand stock over from it')
  const resolved = await resolveLines(context, { docType: 'ISSUE', warehouseId: input.warehouseId }, input.lines)
  const withRequisition = resolved.map((line, index) => ({
    ...line,
    requisitionLineId: input.lines[index]!.requisitionLineId
  }))

  return write(context, async (client) => {
    const created = await repository.insertDocument(client, {
      docType: 'ISSUE',
      warehouseId: input.warehouseId,
      counterpartyDepartmentId: input.counterpartyDepartmentId,
      requisitionId: input.requisitionId,
      remark: input.remark,
      createdBy: context.caller.user.id
    })
    await repository.replaceLines(
      client,
      { id: created.id, docType: 'ISSUE', warehouseId: input.warehouseId, toWarehouseId: null },
      withRequisition
    )
    const lines = await repository.documentLines(client, created.id)
    /*
     * The facts are built here rather than read back: the document was written
     * a moment ago on *this* connection and has not been committed, so a read
     * through the pool would not see it. (It did not, the first time.)
     */
    const facts: DocumentFacts = {
      id: created.id,
      docNo: created.docNo,
      docType: 'ISSUE',
      status: 'DRAFT',
      warehouseId: input.warehouseId,
      toWarehouseId: null,
      departmentId: input.counterpartyDepartmentId,
      toDepartmentId: input.counterpartyDepartmentId,
      createdBy: context.caller.user.id,
      approvedBy: null,
      refDocumentId: null,
      reversalOfId: null,
      reversedById: null,
      postingDate: input.postingDate ?? null,
      rowVersion: 1
    }

    await repository.updateDocument(
      client,
      created.id,
      1,
      `status = 'POSTED', posting_date = coalesce($3::date, bangkok_today()), posted_by = $4, posted_at = now()`,
      [input.postingDate ?? null, context.caller.user.id]
    )
    await writeLedger(client, context, facts, lines, { arriving: false, postingDate: input.postingDate ?? null })
    await moveAssets(client, context, facts, lines, 'post')
    return created
  })
}

/**
 * The adjustment a count leaves behind.
 *
 * Written, approved and posted in one go, because by the time the count has
 * been approved the decision has already been taken — the head approved the
 * differences themselves, line by line, with a reason on each. A draft nobody
 * would look at again would only be a way for the count to end with the
 * shelves and the system still disagreeing.
 *
 * The count's own approver signs it, and the person who opened the count is
 * recorded as its author: an adjustment is never approved by whoever raised it
 * (BR-08), and the database checks that on this document too.
 */
export async function postCountAdjustment(
  context: Context,
  client: Client,
  input: {
    warehouseId: number
    countSessionId: number
    createdBy: number
    remark: string
    lines: {
      itemId: number
      locationId: number
      qty: number
      adjustSign: -1 | 1
      assetUnitIds?: number[]
      newAssetUnits?: { assetTag: string; serialNo?: string }[]
    }[]
  }
): Promise<{ id: number; docNo: string }> {
  const created = await repository.insertDocument(client, {
    docType: 'ADJUST',
    warehouseId: input.warehouseId,
    countSessionId: input.countSessionId,
    reasonCode: 'COUNT_VARIANCE',
    remark: input.remark,
    createdBy: input.createdBy
  })
  await repository.replaceLines(
    client,
    { id: created.id, docType: 'ADJUST', warehouseId: input.warehouseId, toWarehouseId: null },
    await Promise.all(
      input.lines.map(async (line) => ({
        itemId: line.itemId,
        unitId: await baseUnitOf(client, line.itemId),
        qty: line.qty,
        factorToBase: 1,
        locationId: line.locationId,
        adjustSign: line.adjustSign,
        assetUnitIds: line.assetUnitIds ?? []
      }))
    )
  )

  const lines = await repository.documentLines(client, created.id)
  // Pieces found in a count are tagged now, while the document is still a
  // draft — migration 010 freezes them the moment it moves stock.
  for (const [index, line] of lines.entries()) {
    const wanted = input.lines[index]?.newAssetUnits ?? []
    if (wanted.length === 0) continue
    const madeIds: number[] = []
    for (const unit of wanted) {
      madeIds.push(await repository.createAssetUnit(client, line.itemId, input.warehouseId, line.locationId, unit))
    }
    await repository.attachAssetUnits(client, line.id, madeIds)
    line.assetUnitIds = [...line.assetUnitIds, ...madeIds]
  }

  const facts: DocumentFacts = {
    id: created.id,
    docNo: created.docNo,
    docType: 'ADJUST',
    status: 'APPROVED',
    warehouseId: input.warehouseId,
    toWarehouseId: null,
    departmentId: 0,
    toDepartmentId: null,
    createdBy: input.createdBy,
    approvedBy: context.caller.user.id,
    refDocumentId: null,
    reversalOfId: null,
    reversedById: null,
    postingDate: null,
    rowVersion: 3
  }

  // An adjustment must still follow the database's ordinary state machine.
  // The count already carries the approval decision, so these three steps are
  // kept inside the count's one transaction rather than exposed as three
  // separate user actions.
  if (!(await repository.updateDocument(client, created.id, 1, `status = 'WAITING_APPROVAL', submitted_at = now()`, []))) {
    throw staleVersion()
  }
  if (
    !(await repository.updateDocument(
      client,
      created.id,
      2,
      `status = 'APPROVED', approved_by = $3, approved_at = now()`,
      [context.caller.user.id]
    ))
  ) {
    throw staleVersion()
  }
  if (
    !(await repository.updateDocument(
      client,
      created.id,
      3,
      `status = 'POSTED', posting_date = bangkok_today(), posted_by = $3, posted_at = now()`,
      [context.caller.user.id]
    ))
  ) {
    throw staleVersion()
  }
  await writeLedger(client, context, facts, lines, { arriving: false, postingDate: null })
  await moveAssets(client, context, facts, lines, 'post')
  return created
}

async function baseUnitOf(client: Client, itemId: number): Promise<number> {
  const result = await client.query<{ id: number }>('SELECT base_unit_id::int AS "id" FROM items WHERE id = $1', [itemId])
  const row = result.rows[0]
  if (!row) throw ApiError.internal(`item ${itemId} has no base unit`)
  return row.id
}

// ── the ledger ────────────────────────────────────────────────────────────

const INBOUND = new Set<MovementType>(['RECEIPT', 'TRANSFER_IN', 'RETURN', 'ADJUST_IN'])

/** IT register movements use the same ledger and database guards as stock documents.
 * Caller supplies its locked physical unit inside the surrounding transaction. */
export async function postItAssetMovement(context: Context, client: Client, input: {
  assetId: number; itemId: number; warehouseId: number; locationId: number; unitId: number;
  docType: 'RECEIVE' | 'ISSUE' | 'RETURN'; date: string; departmentId: number;
  refDocumentId?: number; refLineId?: number; remark: string
}): Promise<{ documentId: number; lineId: number }> {
  if (!isAdmin(context.caller) && context.caller.department?.portalDepartment !== 'it') throw ApiError.forbidden('Only IT can manage IT assets.')
  const store = await client.query(`SELECT w.department_id::int AS id FROM warehouses w JOIN departments d ON d.id=w.department_id WHERE w.id=$1 AND w.is_active AND d.code='IT'`, [input.warehouseId])
  if (!store.rows[0]) throw ApiError.forbidden('Choose an active IT warehouse.')
  const created = await repository.insertDocument(client, { docType: input.docType, warehouseId: input.warehouseId,
    refDocumentId: input.refDocumentId, counterpartyDepartmentId: input.departmentId, remark: input.remark, createdBy: context.caller.user.id })
  const ids = await repository.replaceLines(client, { id: created.id, docType: input.docType, warehouseId: input.warehouseId, toWarehouseId: null },
    [{ itemId: input.itemId, unitId: input.unitId, qty: 1, factorToBase: 1, locationId: input.locationId, refLineId: input.refLineId, assetUnitIds: [input.assetId] }])
  const facts: DocumentFacts = { id: created.id, docNo: created.docNo, docType: input.docType, status: 'DRAFT', warehouseId: input.warehouseId,
    toWarehouseId: null, departmentId: store.rows[0].id, toDepartmentId: input.departmentId, createdBy: context.caller.user.id,
    approvedBy: null, refDocumentId: input.refDocumentId ?? null, reversalOfId: null, reversedById: null, postingDate: input.date, rowVersion: 1 }
  const lines = await repository.documentLines(client, created.id)
  await repository.updateDocument(client, created.id, 1, `status='POSTED',posting_date=$3,posted_by=$4,posted_at=now()`, [input.date,context.caller.user.id])
  await writeLedger(client, context, facts, lines, { arriving: false, postingDate: input.date })
  await moveAssets(client, context, facts, lines, 'post')
  return { documentId: created.id, lineId: ids[0]! }
}

function movementFor(docType: DocType, line: LineRow, arriving: boolean): MovementType {
  switch (docType) {
    case 'RECEIVE':
      return 'RECEIPT'
    case 'ISSUE':
      return 'ISSUE'
    case 'RETURN':
      return 'RETURN'
    case 'SCRAP':
      return 'SCRAP'
    case 'ADJUST':
      return line.adjustSign === 1 ? 'ADJUST_IN' : 'ADJUST_OUT'
    case 'TRANSFER':
      return arriving ? 'TRANSFER_IN' : 'TRANSFER_OUT'
  }
}

async function writeLedger(
  client: Client,
  context: Context,
  facts: DocumentFacts,
  lines: LineRow[],
  options: { arriving: boolean; postingDate: string | null }
): Promise<void> {
  const reversal = facts.reversalOfId !== null
  const originals = reversal ? await repository.ledgerOfDocument(client, facts.reversalOfId!) : []

  // A reversal of a transfer undoes both halves at once: the stock never left,
  // so there is nothing to receive afterwards.
  const legs = facts.docType === 'TRANSFER' && reversal ? [false, true] : [options.arriving]

  for (const arriving of legs) {
    for (const line of lines) {
      const movement = movementFor(facts.docType, line, arriving)
      const direction = INBOUND.has(movement) ? 1 : -1
      const sign = direction * (reversal ? -1 : 1)
      const into = movement === 'TRANSFER_IN'
      const original = reversal
        ? originals.find((row) => row.lineNo === line.lineNo && row.movementType === movement)
        : undefined
      if (reversal && !original) {
        throw ApiError.internal(`no ledger row to reverse for line ${line.lineNo} (${movement})`)
      }
      await repository.insertLedger(client, {
        // The receiving half carries its own date; everything else takes the
        // document's, which the database has just written.
        postingDate: into && !reversal ? options.postingDate : facts.postingDate ?? options.postingDate,
        itemId: line.itemId,
        warehouseId: into ? facts.toWarehouseId! : facts.warehouseId,
        locationId: into ? line.toLocationId! : line.locationId,
        qtyChange: sign * line.qtyBase,
        movementType: movement,
        documentId: facts.id,
        documentLineId: line.id,
        counterpartyDepartmentId: null,
        unitCost: null,
        createdBy: context.caller.user.id,
        reversalOfId: original?.id ?? null
      })
    }
  }
}

/**
 * Where each tracked piece is now.
 *
 * The ledger counts; `asset_units` says which laptop. They are written
 * together so a piece is never in stock in one and issued in the other.
 */
async function moveAssets(
  client: Client,
  context: Context,
  facts: DocumentFacts,
  lines: LineRow[],
  step: 'post' | 'dispatch' | 'receive'
): Promise<void> {
  const reversal = facts.reversalOfId !== null
  for (const line of lines) {
    if (line.itemType !== 'ASSET' || line.assetUnitIds.length === 0) continue
    const pieces = line.assetUnitIds

    if (step === 'receive') {
      await repository.moveAssetUnits(client, pieces, {
        status: 'IN_STOCK',
        warehouseId: facts.toWarehouseId,
        locationId: line.toLocationId
      })
      continue
    }
    if (step === 'dispatch') {
      await repository.moveAssetUnits(client, pieces, { status: 'IN_TRANSIT', warehouseId: facts.warehouseId, locationId: null })
      continue
    }

    switch (facts.docType) {
      case 'RECEIVE':
      case 'RETURN':
        await repository.moveAssetUnits(client, pieces, {
          status: reversal ? 'DISPOSED' : 'IN_STOCK',
          warehouseId: facts.warehouseId,
          locationId: reversal ? null : line.locationId
        })
        break
      case 'ISSUE':
        await repository.moveAssetUnits(client, pieces, {
          status: reversal ? 'IN_STOCK' : 'ISSUED',
          warehouseId: facts.warehouseId,
          locationId: reversal ? line.locationId : null,
          holderDepartmentId: reversal ? null : facts.toDepartmentId ?? facts.departmentId
        })
        break
      case 'SCRAP':
        await repository.moveAssetUnits(client, pieces, {
          status: reversal ? 'IN_STOCK' : 'DISPOSED',
          warehouseId: facts.warehouseId,
          locationId: reversal ? line.locationId : null
        })
        break
      case 'ADJUST':
        await repository.moveAssetUnits(client, pieces, {
          status: (line.adjustSign === 1) !== reversal ? 'IN_STOCK' : 'DISPOSED',
          warehouseId: facts.warehouseId,
          locationId: (line.adjustSign === 1) !== reversal ? line.locationId : null
        })
        break
      case 'TRANSFER':
        // Only reached when a transfer is reversed: the pieces never left.
        await repository.moveAssetUnits(client, pieces, {
          status: 'IN_STOCK',
          warehouseId: facts.warehouseId,
          locationId: line.locationId
        })
        break
    }
  }
}

// ── what the caller sent, checked ─────────────────────────────────────────

async function assertTypeShape(context: Context, input: DocumentInput): Promise<void> {
  const { docType } = input
  if (docType === 'TRANSFER') {
    if (input.toWarehouseId === undefined) {
      throw ApiError.validation('A transfer needs the store it is going to.', [{ field: 'toWarehouseId', message: 'Name the receiving store.' }])
    }
    if (input.toWarehouseId === input.warehouseId) {
      throw ApiError.validation('A transfer goes to a different store.', [{ field: 'toWarehouseId', message: 'This is the same store.' }])
    }
    if (!(await findWarehouse(context.db, input.toWarehouseId))) {
      throw ApiError.validation('There is no store with that id.', [{ field: 'toWarehouseId', message: 'Choose one that exists.' }])
    }
  } else if (input.toWarehouseId !== undefined) {
    throw ApiError.validation('Only a transfer names a second store.', [{ field: 'toWarehouseId', message: `A ${docType} moves within one store.` }])
  }

  if (docType === 'RETURN') {
    if (input.refDocumentId === undefined) {
      throw ApiError.validation('A return names the issue it gives back.', [{ field: 'refDocumentId', message: 'Name the posted issue.' }])
    }
    const issue = await repository.documentFacts(context.db, input.refDocumentId)
    if (!issue || issue.docType !== 'ISSUE' || issue.status !== 'POSTED' || issue.warehouseId !== input.warehouseId) {
      throw ApiError.validation('A return refers to a posted issue from this same store.', [
        { field: 'refDocumentId', message: 'That document is not one.' }
      ])
    }
  }

  if ((docType === 'ADJUST' || docType === 'SCRAP') && !input.reasonCode) {
    throw ApiError.validation('An adjustment or a write-off has to say why.', [{ field: 'reasonCode', message: 'Choose a reason.' }])
  }
  if (docType !== 'ADJUST' && docType !== 'SCRAP' && input.reasonCode) {
    throw ApiError.validation('Only an adjustment or a write-off carries a reason code.', [{ field: 'reasonCode', message: 'Leave it out.' }])
  }
  if (input.reasonCode === 'OTHER' && !input.remark?.trim()) {
    throw ApiError.validation('"Other" has to be explained in the remark.', [{ field: 'remark', message: 'Say what happened.' }])
  }
}

/**
 * Every line, with the item's unit conversion and its place resolved — and
 * every reason it cannot be written, in the caller's own terms.
 */
async function resolveLines(
  context: Context,
  document: { docType: DocType; warehouseId: number; toWarehouseId?: number; refDocumentId?: number },
  lines: LineInput[]
): Promise<repository.LineInsert[]> {
  if (lines.length === 0) throw ApiError.validation('A stock document needs at least one line.')
  const resolved: repository.LineInsert[] = []

  for (const [index, line] of lines.entries()) {
    const field = (name: string): string => `lines[${index}].${name}`
    const item = await context.db.one<{
      id: number
      itemType: 'CONSUMABLE' | 'ASSET'
      isActive: boolean
      baseUnitId: number
      code: string
    }>(
      `SELECT id::int AS "id", item_type AS "itemType", is_active AS "isActive",
              base_unit_id::int AS "baseUnitId", code
       FROM items WHERE id = $1`,
      [line.itemId]
    )
    if (!item) throw ApiError.validation('There is no item with that id.', [{ field: field('itemId'), message: 'Choose one from the catalogue.' }])
    if (!item.isActive) throw ApiError.validation(`${item.code} is no longer in use.`, [{ field: field('itemId'), message: 'Choose an item that is in use.' }])

    const unitId = line.unitId ?? item.baseUnitId
    const conversion = await context.db.one<{ factorToBase: number }>(
      'SELECT factor_to_base::float8 AS "factorToBase" FROM item_units WHERE item_id = $1 AND unit_id = $2',
      [item.id, unitId]
    )
    if (!conversion) {
      throw ApiError.validation(`${item.code} is not counted in that unit.`, [{ field: field('unitId'), message: 'Choose one of the item\'s units.' }])
    }

    const qtyBase = Number((line.qty * conversion.factorToBase).toFixed(3))
    if (item.itemType === 'ASSET' && !Number.isInteger(qtyBase)) {
      throw ApiError.validation('A tracked asset moves in whole pieces.', [{ field: field('qty'), message: `${line.qty} comes to ${qtyBase} pieces.` }])
    }

    if (document.docType === 'ADJUST' && line.adjustSign === undefined) {
      throw ApiError.validation('An adjustment line says whether the stock was found or is missing.', [
        { field: field('adjustSign'), message: '+1 found, -1 missing.' }
      ])
    }
    if (document.docType !== 'ADJUST' && line.adjustSign !== undefined) {
      throw ApiError.validation('Only an adjustment line carries a direction.', [{ field: field('adjustSign'), message: 'Leave it out.' }])
    }

    if (document.docType === 'RETURN') {
      if (line.refLineId === undefined) {
        throw ApiError.validation('A return line names the issue line it gives back.', [{ field: field('refLineId'), message: 'Name the issued line.' }])
      }
      const issued = await context.db.one<{ qtyBase: number; itemId: number }>(
        'SELECT qty_base::float8 AS "qtyBase", item_id::int AS "itemId" FROM stock_document_lines WHERE id = $1 AND document_id = $2',
        [line.refLineId, document.refDocumentId]
      )
      if (!issued || issued.itemId !== item.id) {
        throw ApiError.validation('That line is not part of the issue being returned.', [{ field: field('refLineId'), message: 'Choose one of its lines.' }])
      }
      const already = await repository.returnedSoFar(context.db, line.refLineId)
      if (already + qtyBase > issued.qtyBase) {
        throw ApiError.validation(`More is being returned than was issued of ${item.code}.`, [
          { field: field('qty'), message: `Issued ${issued.qtyBase}, already returned ${already}.` }
        ])
      }
    }

    const locationId = line.locationId ?? (await repository.defaultLocation(context.db, item.id, document.warehouseId))
    if (!locationId) {
      throw ApiError.validation('This store has nowhere to put that. Add a place to it first.', [
        { field: field('locationId'), message: 'No place could be chosen.' }
      ])
    }

    await assertPiecesBelong(context, document, item, line, index, qtyBase)

    resolved.push({
      itemId: item.id,
      unitId,
      qty: line.qty,
      factorToBase: conversion.factorToBase,
      locationId,
      adjustSign: line.adjustSign ?? null,
      unitCost: line.unitCost ?? null,
      refLineId: line.refLineId ?? null,
      remark: line.remark ?? null,
      assetUnitIds: line.assetUnitIds ?? []
    })
  }
  return resolved
}

/** The pieces a line names have to be that item's, and in the right place. */
async function assertPiecesBelong(
  context: Context,
  document: { docType: DocType; warehouseId: number },
  item: { id: number; itemType: string; code: string },
  line: LineInput,
  index: number,
  qtyBase: number
): Promise<void> {
  const ids = line.assetUnitIds ?? []
  if (ids.length === 0) return
  if (item.itemType !== 'ASSET') {
    throw ApiError.validation(`${item.code} is not tracked piece by piece.`, [
      { field: `lines[${index}].assetUnitIds`, message: 'Only a tracked asset names its pieces.' }
    ])
  }
  const pieces = await repository.assetUnitFacts(context.db, ids)
  if (pieces.length !== ids.length) {
    throw ApiError.validation('One of those pieces is not in the register.', [
      { field: `lines[${index}].assetUnitIds`, message: 'Choose pieces that exist.' }
    ])
  }
  for (const piece of pieces) {
    if (piece.itemId !== item.id) {
      throw ApiError.validation(`${piece.assetTag} is not a piece of ${item.code}.`, [
        { field: `lines[${index}].assetUnitIds`, message: 'Every piece belongs to the line\'s item.' }
      ])
    }
    const outbound = ['ISSUE', 'SCRAP', 'TRANSFER'].includes(document.docType) || (document.docType === 'ADJUST' && line.adjustSign === -1)
    if (outbound && (piece.status !== 'IN_STOCK' || piece.warehouseId !== document.warehouseId)) {
      throw ApiError.validation(`${piece.assetTag} is not in this store.`, [
        { field: `lines[${index}].assetUnitIds`, message: `It is ${piece.status.toLowerCase().replace('_', ' ')}.` }
      ])
    }
  }
  if (ids.length > qtyBase) {
    throw ApiError.validation('More pieces are named than the line moves.', [
      { field: `lines[${index}].assetUnitIds`, message: `${ids.length} pieces for ${qtyBase}.` }
    ])
  }
}

/** By posting time, a tracked line names exactly as many pieces as it moves. */
async function assertPiecesNamed(
  context: Context,
  facts: DocumentFacts,
  lines: LineRow[],
  newUnits: { lineId: number; units: unknown[] }[]
): Promise<void> {
  for (const line of lines) {
    if (line.itemType !== 'ASSET') continue
    const adding = newUnits.find((group) => group.lineId === line.id)?.units.length ?? 0
    const named = line.assetUnitIds.length + adding
    if (named !== line.qtyBase) {
      const item = await context.db.one<{ code: string }>('SELECT code FROM items WHERE id = $1', [line.itemId])
      throw ApiError.validation(`Line ${line.lineNo} moves ${line.qtyBase} of ${item?.code ?? 'a tracked asset'}, but names ${named}.`, [
        { field: `lines[${line.lineNo}].assetUnits`, message: 'Name one piece per unit before posting.' }
      ])
    }
  }
  void facts
}

// ── small shared checks ───────────────────────────────────────────────────

async function mustFind(context: Context, id: number): Promise<DocumentFacts> {
  const facts = await repository.documentFacts(context.db, id)
  if (!facts) throw ApiError.notFound('There is no document with that id.')
  return facts
}

function requireDraft(facts: DocumentFacts, what: string): void {
  requireStatus(facts, ['DRAFT'], what)
}

function requireStatus(facts: DocumentFacts, allowed: repository.DocStatus[], what: string): void {
  if (!allowed.includes(facts.status)) {
    throw ApiError.conflict(`${facts.docNo} is ${facts.status.toLowerCase().replace('_', ' ')}, so it cannot be ${what}.`)
  }
}

function requireAuthorOrKeeper(context: Context, facts: DocumentFacts, what: string): void {
  if (facts.createdBy === context.caller.user.id) return
  requireKeeper(context, facts.warehouseId, what)
}

/** BR-08: never the person who raised it. */
function requireApprover(context: Context, facts: DocumentFacts): void {
  const { caller } = context
  const heads = caller.can.headOfDepartmentIds.includes(facts.departmentId)
  if (!heads && !isAdmin(caller)) {
    throw ApiError.forbidden("Only this department's head or an administrator can decide on an adjustment.")
  }
  if (facts.createdBy === caller.user.id) {
    throw ApiError.forbidden('The person who raised an adjustment cannot approve it. Ask another head, or an administrator.')
  }
}

function staleVersion(): ApiError {
  return ApiError.conflict('Somebody changed this document first. Open it again to see where it stands.')
}

// ── repeating a stock-moving call ─────────────────────────────────────────

/**
 * `Idempotency-Key` on the four actions that move stock (API.md §4).
 *
 * The first call records the key with a hash of what was sent. A repeat of the
 * same key and the same body gets the first answer back rather than moving the
 * stock twice; the same key with a different body is a mistake and is refused.
 * A repeat while the first is still running is a `409`, not a second attempt.
 */
export async function withIdempotency<T>(
  context: Context,
  key: string,
  request: { method: string; path: string; body: unknown },
  work: () => Promise<T>
): Promise<T> {
  const hash = createHash('sha256').update(JSON.stringify(request.body ?? null)).digest('hex')
  const userId = context.caller.user.id

  const claimed = await context.db.query<{ claimed: boolean }>(
    `INSERT INTO idempotency_keys (user_id, key, method, path, request_hash)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, key) DO NOTHING
     RETURNING true AS "claimed"`,
    [userId, key, request.method, request.path, hash]
  )

  if (claimed.length === 0) {
    const existing = await context.db.one<{
      requestHash: string
      responseStatus: number | null
      responseBody: unknown
    }>(
      `SELECT request_hash AS "requestHash", response_status AS "responseStatus", response_body AS "responseBody"
       FROM idempotency_keys WHERE user_id = $1 AND key = $2`,
      [userId, key]
    )
    if (existing && existing.requestHash !== hash) {
      throw ApiError.validation('That Idempotency-Key was used for a different request. Use a new key for a new action.')
    }
    if (!existing?.responseStatus) {
      throw ApiError.conflict('The same action is still being carried out. Wait for it to finish rather than sending it again.')
    }
    return existing.responseBody as T
  }

  try {
    const result = await work()
    await context.db.query(
      `UPDATE idempotency_keys SET response_status = 200, response_body = $3::jsonb, completed_at = now()
       WHERE user_id = $1 AND key = $2`,
      [userId, key, JSON.stringify(result)]
    )
    return result
  } catch (error) {
    // A failed attempt keeps nothing: the operator fixes what was wrong and
    // sends it again, with the same key or a new one.
    await context.db
      .query('DELETE FROM idempotency_keys WHERE user_id = $1 AND key = $2 AND completed_at IS NULL', [userId, key])
      .catch(() => {})
    throw error
  }
}

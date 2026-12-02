import { readableProgramWarehouses } from '../app-control/program-access.ts'
/**
 * The monthly count, from opening the sheet to locking the month.
 *
 *   OPEN → COUNTING → REVIEW → ADJUSTED → CLOSED
 *
 * What each step is for, and the rule inside it:
 *
 *  - **OPEN** takes the snapshot and lists the sheet. Under FREEZE the store
 *    stops moving the moment this commits — the ledger's own trigger refuses
 *    every movement while a FREEZE count is OPEN, COUNTING or in REVIEW. Under
 *    SNAPSHOT the store keeps working and what moves afterwards is added to
 *    each line's expected figure at review.
 *  - **COUNTING** is where figures are entered, by as many people at once as
 *    there are shelves. Nothing is overwritten: every figure is a new entry,
 *    and a correction is another entry rather than an edit.
 *  - **REVIEW** is where differences are explained or counted again.
 *  - **ADJUSTED** is the head's decision. It writes one adjustment for every
 *    difference, posts it, and the freeze lifts.
 *  - **CLOSED** locks the month, and every month before it, for that store.
 *    There is no reopening from the application — the spec asked for exactly
 *    that, and the database has no route back either.
 *
 * Two rules worth stating because they are the reason this exists:
 *
 *  - **A counted figure is never typed over.** The paper counts this replaces
 *    lost their differences that way (spec §2).
 *  - **Whoever opened the count does not approve it** (BR-08). The database
 *    refuses it on both the session and the adjustment it writes.
 */
import { ApiError } from '../../common/errors.ts'
import type { RequestContext as Context } from '../../common/context.ts'
import { isAdmin, isAuditor } from '../../auth/guard.ts'
import type { Client } from '../../db/pool.ts'
import { findWarehouse } from '../master/organization.repository.ts'
import { getSettings } from '../admin/people.service.ts'
import { postCountAdjustment } from '../stock/stock.service.ts'
import * as repository from './count.repository.ts'
import type { LineFacts, SessionFacts } from './count.repository.ts'

function write<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return context.db.transaction({ ...context.audit, userId: context.caller.user.id }, work)
}

// ── who may do what ───────────────────────────────────────────────────────

function keepsStore(context: Context, warehouseId: number): boolean {
  return isAdmin(context.caller) || context.caller.can.keeperOfWarehouseIds.includes(warehouseId)
}

function headsStore(context: Context, departmentId: number): boolean {
  return isAdmin(context.caller) || context.caller.can.headOfDepartmentIds.includes(departmentId)
}

function requireCounter(context: Context, facts: SessionFacts, what: string): void {
  if (keepsStore(context, facts.warehouseId) || headsStore(context, facts.departmentId)) return
  throw ApiError.forbidden(`Only this store's keeper or its department head can ${what}.`)
}

function requireHead(context: Context, facts: SessionFacts, what: string): void {
  if (headsStore(context, facts.departmentId)) return
  throw ApiError.forbidden(`Only the department head or an administrator can ${what}.`)
}

async function requireReader(context: Context, facts: SessionFacts): Promise<void> {
  const { caller } = context
  if (isAdmin(caller) || isAuditor(caller)) return
  if (keepsStore(context, facts.warehouseId) || headsStore(context, facts.departmentId)) return
  const warehouse = await findWarehouse(context.db, facts.warehouseId)
  if (warehouse && caller.department?.id === warehouse.department.id) return
  throw ApiError.forbidden('That count belongs to another department.')
}

/**
 * Whether this person may see the system's own figures.
 *
 * In a blind count the people counting do not, while they are counting — that
 * is what makes it blind. A head, an administrator and an auditor always do:
 * somebody has to be able to see whether the count is going wrong.
 */
function showsFigures(context: Context, facts: SessionFacts): boolean {
  if (!facts.isBlind || facts.status !== 'COUNTING') return true
  return isAdmin(context.caller) || isAuditor(context.caller) || headsStore(context, facts.departmentId)
}

// ── reading ───────────────────────────────────────────────────────────────

export async function listCounts(
  context: Context,
  filter: repository.ListFilter
): Promise<{ rows: unknown[]; total: number }> {
  const everything = isAdmin(context.caller) || isAuditor(context.caller)
  let visibleWarehouseIds: number[] | null = null
  if (!everything) {
    const departmentWarehouses = context.caller.department
      ? await context.db.query<{ id: number }>('SELECT id::int AS "id" FROM warehouses WHERE department_id = $1', [context.caller.department.id])
      : []
    visibleWarehouseIds = [...new Set([
      ...context.caller.can.keeperOfWarehouseIds,
      ...departmentWarehouses.map((warehouse) => warehouse.id)
    ])]
  }
  return repository.list(context.db, filter, await readableProgramWarehouses(context.db, context.caller, visibleWarehouseIds))
}

export async function getCount(context: Context, id: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  await requireReader(context, facts)
  const session = await repository.findOne(context.db, id, showsFigures(context, facts))
  if (!session) throw ApiError.notFound('There is no count with that id.')
  return session
}

export async function listLines(
  context: Context,
  id: number,
  filter: repository.LineFilter
): Promise<{ rows: unknown[]; total: number }> {
  const facts = await mustFind(context, id)
  await requireReader(context, facts)
  return repository.lines(context.db, id, filter, showsFigures(context, facts))
}

export async function varianceReport(context: Context, id: number): Promise<unknown[]> {
  const facts = await mustFind(context, id)
  await requireReader(context, facts)
  if (!showsFigures(context, facts)) {
    throw ApiError.forbidden('This count is blind and still being counted, so the differences are not shown yet.')
  }
  return repository.varianceReport(context.db, id)
}

// ── the steps ─────────────────────────────────────────────────────────────

export async function openCount(
  context: Context,
  input: {
    warehouseId: number
    periodYear: number
    periodMonth: number
    mode?: repository.CountMode
    isBlind?: boolean
    locationIds?: number[]
    includeZeroBalances?: boolean
  }
): Promise<Record<string, unknown>> {
  const warehouse = await findWarehouse(context.db, input.warehouseId)
  if (!warehouse) {
    throw ApiError.validation('There is no store with that id.', [{ field: 'warehouseId', message: 'Choose one that exists.' }])
  }
  if (!keepsStore(context, input.warehouseId) && !headsStore(context, warehouse.department.id)) {
    throw ApiError.forbidden("Only this store's keeper, its department head or an administrator can open a count.")
  }

  const settings = await getSettings(context)
  const mode = input.mode ?? settings.count.defaultMode
  const isBlind = input.isBlind ?? settings.count.blindByDefault

  const id = await write(context, async (client) => {
    const created = await repository.insertSession(client, {
      warehouseId: input.warehouseId,
      periodYear: input.periodYear,
      periodMonth: input.periodMonth,
      mode,
      isBlind,
      openedBy: context.caller.user.id
    })
    const listed = await repository.listSheet(client, created.id, input.warehouseId, {
      ...(input.locationIds ? { locationIds: input.locationIds } : {}),
      includeZeroBalances: input.includeZeroBalances ?? true
    })
    if (listed === 0) {
      throw ApiError.validation(
        'There is nothing to count in that store: no stock and nothing the store keeps settings for.'
      )
    }
    return created.id
  })
  return getCount(context, id)
}

export async function startCount(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireCounter(context, facts, 'start this count')
  requireStatus(facts, ['OPEN'], 'started')
  await write(context, async (client) => {
    if (!(await repository.updateSession(client, id, rowVersion, `status = 'COUNTING', started_at = now()`, []))) {
      throw staleVersion()
    }
  })
  return getCount(context, id)
}

export async function recordLines(
  context: Context,
  id: number,
  lines: { lineId: number; countedQty?: number; reasonCode?: string | null; note?: string | null }[]
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireCounter(context, facts, 'enter figures for this count')
  if (facts.status !== 'COUNTING' && facts.status !== 'REVIEW') {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)}, so no figures can be entered.`)
  }
  if (facts.status === 'REVIEW' && lines.some((line) => line.countedQty !== undefined)) {
    throw ApiError.conflict('This count is being reviewed. Send the lines back for a recount to change a figure.')
  }

  const known = new Set((await repository.lineFacts(context.db, id)).map((line) => line.id))
  for (const line of lines) {
    if (!known.has(line.lineId)) {
      throw ApiError.validation('That line is not part of this count.', [
        { field: 'lines', message: `Line ${line.lineId} belongs to another count.` }
      ])
    }
  }

  /*
   * The whole batch or none of it: several people count different shelves at
   * the same time, and a half-saved sheet is worse than one nobody saved.
   */
  await write(context, async (client) => {
    for (const line of lines) {
      if (line.countedQty !== undefined) {
        await repository.recordEntry(client, line.lineId, line.countedQty, context.caller.user.id, line.note ?? null)
      }
      if (line.reasonCode !== undefined || line.note !== undefined) {
        await repository.setReason(client, line.lineId, line.reasonCode ?? null, line.note)
      }
    }
  })
  return getCount(context, id)
}

export async function submitCount(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireCounter(context, facts, 'send this count for review')
  requireStatus(facts, ['COUNTING'], 'sent for review')

  const lines = await repository.lineFacts(context.db, id)
  const uncounted = lines.filter((line) => line.countedQty === null).length
  if (uncounted > 0) {
    throw ApiError.validation(`${uncounted} of ${lines.length} lines have not been counted yet.`, [
      { field: 'lines', message: 'Every line needs a figure before the count can be reviewed.' }
    ])
  }

  await write(context, async (client) => {
    // SNAPSHOT counts add whatever moved since the snapshot; FREEZE counts
    // write zeros, because nothing could have.
    if (facts.mode === 'SNAPSHOT') await repository.fillMovements(client, id)
    if (
      !(await repository.updateSession(
        client,
        id,
        rowVersion,
        `status = 'REVIEW', submitted_by = $3, submitted_at = now()`,
        [context.caller.user.id]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getCount(context, id)
}

export async function requestRecount(
  context: Context,
  id: number,
  rowVersion: number,
  lineIds: number[]
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireCounter(context, facts, 'ask for a recount')
  requireStatus(facts, ['REVIEW'], 'sent back for a recount')

  await write(context, async (client) => {
    const flagged = await repository.flagRecount(client, id, lineIds)
    if (flagged === 0) throw ApiError.validation('None of those lines belong to this count.')
    if (!(await repository.updateSession(client, id, rowVersion, `status = 'COUNTING'`, []))) throw staleVersion()
  })
  return getCount(context, id)
}

export async function approveCount(
  context: Context,
  id: number,
  input: {
    rowVersion: number
    comment?: string
    assets?: { lineId: number; newAssetUnits?: { assetTag: string; serialNo?: string }[]; missingAssetUnitIds?: number[] }[]
  }
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireHead(context, facts, 'approve a count')
  requireStatus(facts, ['REVIEW'], 'approved')
  if (facts.openedBy === context.caller.user.id) {
    throw ApiError.forbidden('The person who opened a count does not approve it. Ask the department head, or an administrator.')
  }

  const lines = await repository.lineFacts(context.db, id)
  const differences = lines.filter((line) => (line.varianceQty ?? 0) !== 0)
  const unexplained = differences.filter((line) => !line.reasonCode)
  if (unexplained.length) {
    throw new ApiError(
      'COUNT_VARIANCE_UNRESOLVED',
      `${unexplained.length} of the ${differences.length} differences have no reason yet. Every one needs one before the count can be approved.`
    )
  }
  assertAssetsNamed(differences, input.assets ?? [])

  /*
   * The order matters. Setting the status to ADJUSTED lifts the freeze, and
   * the adjustment cannot post while the store is still frozen — the ledger's
   * trigger refuses it. Both happen in the same request, so a failure leaves
   * the count in REVIEW with nothing posted.
   */
  await write(context, async (client) => {
    if (
      !(await repository.updateSession(
        client,
        id,
        input.rowVersion,
        `status = 'ADJUSTED', approved_by = $3, approved_at = now()`,
        [context.caller.user.id]
      ))
    ) {
      throw staleVersion()
    }

    if (differences.length > 0) {
      const adjustment = await postCountAdjustment(context, client, {
        warehouseId: facts.warehouseId,
        countSessionId: id,
        createdBy: facts.openedBy,
        remark: `Count ${facts.docNo}${input.comment ? `: ${input.comment}` : ''}`,
        lines: differences.map((line) => {
          const named = input.assets?.find((one) => one.lineId === line.id)
          const variance = line.varianceQty ?? 0
          return {
            itemId: line.itemId,
            locationId: line.locationId,
            qty: Math.abs(variance),
            adjustSign: variance > 0 ? (1 as const) : (-1 as const),
            ...(variance > 0 && named?.newAssetUnits ? { newAssetUnits: named.newAssetUnits } : {}),
            ...(variance < 0 && named?.missingAssetUnitIds ? { assetUnitIds: named.missingAssetUnitIds } : {})
          }
        })
      })
      await client.query('UPDATE count_sessions SET adjustment_document_id = $2 WHERE id = $1', [id, adjustment.id])
    }
  })
  return getCount(context, id)
}

export async function closeCount(context: Context, id: number, rowVersion: number): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireHead(context, facts, 'close a count')
  requireStatus(facts, ['ADJUSTED'], 'closed')

  await write(context, async (client) => {
    if (
      !(await repository.updateSession(
        client,
        id,
        rowVersion,
        `status = 'CLOSED', closed_by = $3, closed_at = now()`,
        [context.caller.user.id]
      ))
    ) {
      throw staleVersion()
    }
  })
  return getCount(context, id)
}

export async function cancelCount(
  context: Context,
  id: number,
  rowVersion: number,
  reason: string
): Promise<Record<string, unknown>> {
  const facts = await mustFind(context, id)
  requireCounter(context, facts, 'cancel this count')
  if (facts.status === 'CLOSED' || facts.status === 'CANCELLED') {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)} already.`)
  }
  await write(context, async (client) => {
    if (
      !(await repository.updateSession(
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
  return getCount(context, id)
}

// ── shared checks ─────────────────────────────────────────────────────────

/** A tracked asset's difference is named piece by piece, or it is not a count. */
function assertAssetsNamed(
  differences: LineFacts[],
  named: { lineId: number; newAssetUnits?: unknown[]; missingAssetUnitIds?: unknown[] }[]
): void {
  for (const line of differences) {
    if (line.itemType !== 'ASSET') continue
    const variance = line.varianceQty ?? 0
    const said = named.find((one) => one.lineId === line.id)
    const count = variance > 0 ? (said?.newAssetUnits?.length ?? 0) : (said?.missingAssetUnitIds?.length ?? 0)
    if (count !== Math.abs(variance)) {
      throw ApiError.validation(
        `A tracked asset's difference is named piece by piece: line ${line.id} is out by ${Math.abs(variance)}, and ${count} pieces are named.`,
        [{ field: 'assets', message: variance > 0 ? 'Give a tag to each piece found.' : 'Name each piece that is missing.' }]
      )
    }
  }
}

async function mustFind(context: Context, id: number): Promise<SessionFacts> {
  const facts = await repository.facts(context.db, id)
  if (!facts) throw ApiError.notFound('There is no count with that id.')
  return facts
}

function requireStatus(facts: SessionFacts, allowed: repository.CountStatus[], what: string): void {
  if (!allowed.includes(facts.status)) {
    throw ApiError.conflict(`${facts.docNo} is ${spell(facts.status)}, so it cannot be ${what}.`)
  }
}

function spell(status: string): string {
  return status.toLowerCase()
}

function staleVersion(): ApiError {
  return ApiError.conflict('Somebody changed this count first. Open it again to see where it stands.')
}

/** The count a store is in the middle of, for the dashboard. */
export async function currentCount(context: Context, warehouseId: number): Promise<unknown | null> {
  const row = await context.db.one<{ id: number; docNo: string; status: string; period: string }>(
    `SELECT id::int AS "id", doc_no AS "docNo", status,
            period_year || '-' || lpad(period_month::text, 2, '0') AS period
     FROM count_sessions
     WHERE warehouse_id = $1 AND status IN ('OPEN', 'COUNTING', 'REVIEW', 'ADJUSTED')
     ORDER BY snapshot_at DESC LIMIT 1`,
    [warehouseId]
  )
  return row ?? null
}

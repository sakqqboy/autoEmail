import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext } from '../../common/context.ts'
import type { SecretVault } from '../../common/secret-vault.ts'
import type { Client, Database } from '../../db/pool.ts'
import { isAdmin } from '../../auth/guard.ts'
import { RANKS, rankOf } from '../../auth/rank.ts'

export interface ComputerAvailability {
  onHand: number
  reserved: number
  available: number
}

export interface ComputerRequest {
  id: number
  emailAddress: string
  initialPassword: string | null
  employeeName: string
  phone: string
  department: string
  birthDate: string
  status: 'REQUESTED' | 'READY' | 'FULFILLED' | 'UNABLE' | 'CANCELLED'
  requestedAt: string
  pickedBy: { id: number; displayName: string } | null
  pickedAt: string | null
  readyAt: string | null
  handledAt: string | null
  failureReason: string | null
  canPick: boolean
  canResolve: boolean
}

/** Only the details needed to prepare a signature; never include the mailbox password. */
export interface CompletedComputerHandover {
  id: number
  employeeName: string
  emailAddress: string
  mobile: string
  department: string
  handledAt: string
}

export async function listCompletedHandovers(context: RequestContext): Promise<CompletedComputerHandover[]> {
  if (!context.caller.programAccess || !['new-employee-computers','email-signature'].some(id => programAllowed(context.caller,id))) requireIt(context)
  return context.db.query<CompletedComputerHandover>(
    `SELECT id::int, employee_name AS "employeeName", email_address AS "emailAddress",
            phone AS mobile, department,
            to_char(handled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "handledAt"
     FROM it_computer_requests WHERE status = 'FULFILLED'
     ORDER BY handled_at DESC, id DESC LIMIT 100`
  )
}

function requireIt(context: RequestContext): void {
  if (context.caller.programAccess) return requireProgram(context.caller, 'new-employee-computers', false)
  if (isAdmin(context.caller) || context.caller.department?.portalDepartment === 'it') return
  throw ApiError.forbidden('Only IT can manage computer stock and requests.')
}

function requireItEmployee(context: RequestContext): void {
  if (context.caller.programAccess) return requireProgram(context.caller, 'new-employee-computers', true)
  if (context.caller.department?.portalDepartment === 'it') return
  throw ApiError.forbidden('Only an IT employee can pick a computer request.')
}

export async function availability(db: Database | Client): Promise<ComputerAvailability> {
  const answer = (await (db as Database).query<ComputerAvailability>(
    `WITH stock AS (
       SELECT count(*)::int AS on_hand
       FROM asset_units a
       JOIN warehouses w ON w.id = a.warehouse_id
       JOIN departments d ON d.id = w.department_id
       JOIN it_asset_details details ON details.asset_id = a.id
       JOIN it_asset_categories category ON category.id = details.category_id
       WHERE d.code = 'IT' AND category.kind = 'COMPUTER' AND a.status = 'IN_STOCK'
     ), reservations AS (
       SELECT count(*)::int AS reserved FROM it_computer_requests WHERE status IN ('REQUESTED', 'READY')
     )
     SELECT stock.on_hand AS "onHand", reservations.reserved,
            greatest(stock.on_hand - reservations.reserved, 0) AS available
     FROM stock CROSS JOIN reservations`
  )) as unknown
  const rows = (Array.isArray(answer) ? answer : (answer as { rows: ComputerAvailability[] }).rows) as ComputerAvailability[]
  const row = rows[0]
  if (!row) throw ApiError.internal('IT computer availability could not be read.')
  return row
}

export async function getAvailability(context: RequestContext): Promise<ComputerAvailability> {
  if (context.caller.programAccess ? !['new-employee-computers','new-employee-email'].some(id=>programAllowed(context.caller,id)) : !isAdmin(context.caller) && !['hr', 'it'].includes(context.caller.department?.portalDepartment ?? '')) {
    throw ApiError.forbidden('Only HR and IT can view available computers.')
  }
  return availability(context.db)
}

export async function setOnHand(context: RequestContext, onHand: number): Promise<ComputerAvailability> {
  requireIt(context)
  void onHand
  throw ApiError.conflict('Computer availability is managed in IT Asset. Register, assign or return a computer there.')
}

/** Called while submitting the mailbox batch, under the same transaction. */
export async function reserveComputerRequests(client: Client, requestId: number, requestedBy: number): Promise<void> {
  const { rows: selected } = await client.query<{
    id: number; address: string; name: string; phone: string | null; department: string | null; birthDate: string | null
  }>(
    `SELECT id::int, email_address AS address, display_name AS name, phone, department,
            birth_date::text AS "birthDate"
     FROM provisioning_items WHERE request_id = $1 AND computer_choice = 'REQUEST_IT' ORDER BY line_no`,
    [requestId]
  )
  if (selected.length === 0) return
  for (const person of selected) {
    if (!person.phone?.trim() || !person.department?.trim() || !person.birthDate) {
      throw ApiError.validation(`Computer request for ${person.address} needs a phone number, department and birth date.`)
    }
  }
  await client.query('SELECT id FROM it_computer_stock WHERE id = 1 FOR UPDATE')
  const stock = await availability(client)
  if (selected.length > stock.available) {
    throw ApiError.conflict(`IT has ${stock.available} computer${stock.available === 1 ? '' : 's'} available in IT Asset. Select fewer employees or ask IT to register or return a computer.`)
  }
  for (const person of selected) {
    await client.query(
      `INSERT INTO it_computer_requests
         (provisioning_item_id, email_address, employee_name, phone, department, birth_date, requested_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7)`,
      [person.id, person.address, person.name, person.phone!.trim(), person.department!.trim(), person.birthDate, requestedBy]
    )
  }
  await client.query('SELECT record_audit($1, $2, $3, $4::jsonb)',
    ['it_computer_request', String(requestId), 'request.create', JSON.stringify({ count: selected.length })])
}

/** Withdrawing an unrun mailbox batch releases its reservations. */
export async function cancelComputerRequests(client: Client, requestId: number, handledBy: number): Promise<void> {
  const { rows } = await client.query<{ count: string }>(
    `SELECT count(*) FROM it_computer_requests c JOIN provisioning_items i ON i.id = c.provisioning_item_id
     WHERE i.request_id = $1 AND c.status = 'FULFILLED'`, [requestId]
  )
  if (Number(rows[0]?.count ?? 0) > 0) {
    throw ApiError.conflict('IT has already handed over a computer for this batch. Contact IT before withdrawing it.')
  }
  await client.query(
    `UPDATE it_computer_requests c SET status = 'CANCELLED', handled_by = $2, handled_at = now()
     FROM provisioning_items i WHERE i.id = c.provisioning_item_id AND i.request_id = $1 AND c.status IN ('REQUESTED', 'READY')`,
    [requestId, handledBy]
  )
}

export async function listComputerRequests(context: RequestContext, vault: SecretVault): Promise<ComputerRequest[]> {
  requireIt(context)
  const rows = await context.db.query<Omit<ComputerRequest, 'initialPassword'> & { encryptedPassword: string | null }>(
    `SELECT r.id::int, r.email_address AS "emailAddress", r.employee_name AS "employeeName", r.phone, r.department,
            r.birth_date::text AS "birthDate", r.status,
            CASE WHEN p.id IS NULL THEN NULL ELSE json_build_object('id', p.id, 'displayName', p.display_name) END AS "pickedBy",
            to_char(r.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "requestedAt",
            to_char(r.picked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "pickedAt",
            to_char(r.handled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "handledAt",
            r.ready_at AS "readyAt", r.failure_reason AS "failureReason", r.encrypted_email_password AS "encryptedPassword"
     FROM it_computer_requests r LEFT JOIN users p ON p.id = r.picked_by
     ORDER BY r.requested_at ASC, r.id ASC`
  )
  const seniorIt = context.caller.department?.portalDepartment === 'it' &&
    rankOf(context.caller.user.tcgRole) >= RANKS.senior!
  return Promise.all(rows.map(async ({ encryptedPassword, ...row }) => ({
    ...row,
    initialPassword: encryptedPassword ? await vault.open(encryptedPassword) : null,
    canPick: (context.caller.programAccess ? programAllowed(context.caller,'new-employee-computers',true) : context.caller.department?.portalDepartment === 'it') &&
      row.status === 'REQUESTED' && row.pickedBy === null,
    canResolve: (!context.caller.programAccess || programAllowed(context.caller,'new-employee-computers',true)) && ['REQUESTED', 'READY'].includes(row.status) && row.pickedBy !== null &&
      (row.pickedBy.id === context.caller.user.id || seniorIt)
  })))
}

export async function pickComputerRequest(context: RequestContext, id: number, vault: SecretVault): Promise<ComputerRequest> {
  requireItEmployee(context)
  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `UPDATE it_computer_requests SET picked_by = $2, picked_at = now()
       WHERE id = $1 AND status = 'REQUESTED' AND picked_by IS NULL RETURNING id`,
      [id, context.caller.user.id]
    )
    if (!rows[0]) {
      const existing = await client.query('SELECT id FROM it_computer_requests WHERE id = $1', [id])
      if (!existing.rows[0]) throw ApiError.notFound('That computer request is not here.')
      throw ApiError.conflict('This computer request has already been picked or handled.')
    }
    await client.query('SELECT record_audit($1, $2, $3, $4::jsonb)',
      ['it_computer_request', String(id), 'request.pick', JSON.stringify({ pickedBy: context.caller.user.id })])
  })
  return (await listComputerRequests(context, vault)).find((row) => row.id === id)!
}

export async function handleComputerRequest(
  context: RequestContext, id: number, action: 'READY' | 'FULFILLED' | 'UNABLE', vault: SecretVault, reason: string | null = null
): Promise<ComputerRequest> {
  requireItEmployee(context)
  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    await client.query('SELECT id FROM it_computer_stock WHERE id = 1 FOR UPDATE')
    const { rows } = await client.query<{ status: string; picked_by: string | null }>(
      'SELECT status, picked_by FROM it_computer_requests WHERE id = $1 FOR UPDATE', [id]
    )
    if (!rows[0]) throw ApiError.notFound('That computer request is not here.')
    if (!['REQUESTED', 'READY'].includes(rows[0].status)) throw ApiError.conflict('This computer request has already been handled.')
    if (rows[0].picked_by === null) throw ApiError.conflict('An IT employee must pick this request first.')
    const seniorIt = context.caller.department?.portalDepartment === 'it' &&
      rankOf(context.caller.user.tcgRole) >= RANKS.senior!
    if (Number(rows[0].picked_by) !== context.caller.user.id && !seniorIt) {
      throw ApiError.forbidden('Only the IT employee who picked this request or a senior IT employee can finish it.')
    }
    if (action === 'READY' && rows[0].status !== 'REQUESTED') throw ApiError.conflict('This computer is already ready for pickup.')
    if (action === 'FULFILLED' && rows[0].status !== 'READY') throw ApiError.conflict('Mark this computer ready for pickup before completing the handover.')
    if (action === 'UNABLE' && !reason?.trim()) throw ApiError.validation('Enter a reason why this request cannot be completed.')
    if (action === 'FULFILLED') {
      const stock = await availability(client)
      if (stock.onHand < 1) throw ApiError.conflict('IT Asset has no computer in stock to fulfil this request.')
    }
    if (action === 'READY') await client.query(
      "UPDATE it_computer_requests SET status = 'READY', ready_by = $2, ready_at = now() WHERE id = $1",
      [id, context.caller.user.id]
    )
    else await client.query(
      'UPDATE it_computer_requests SET status = $2, handled_by = $3, handled_at = now(), failure_reason = $4 WHERE id = $1',
      [id, action, context.caller.user.id, action === 'UNABLE' ? reason!.trim() : null]
    )
    await client.query('SELECT record_audit($1, $2, $3, $4::jsonb)',
      ['it_computer_request', String(id), action === 'READY' ? 'request.ready' : action === 'FULFILLED' ? 'request.fulfill' : 'request.unable',
        JSON.stringify(action === 'UNABLE' ? { reason: reason!.trim() } : {})])
  })
  const rows = await listComputerRequests(context, vault)
  return rows.find((row) => row.id === id)!
}

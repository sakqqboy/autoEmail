/**
 * Reading and writing the two provisioning tables, and nothing else.
 *
 * Every rule about who may see a request and what may happen to it next is in
 * the service. What is here is the shape the API hands over — camelCase, UTC
 * timestamps, ids as numbers — built in SQL so the list and the detail cannot
 * disagree about what a request looks like.
 *
 * `itemsToRun` takes `FOR UPDATE` on the request. Two HR operators who press
 * Create at the same moment would otherwise both read the same PENDING lines
 * and both send them to the vendor; the second one waits, then finds nothing
 * left to do, which is the answer it should give.
 */
import { likePattern, orderBy } from '../../common/list.ts'
import { offsetOf } from '../../common/pagination.ts'
import type { Client, Database } from '../../db/pool.ts'

export type RequestStatus =
  | 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PROCESSING'
  | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'REJECTED' | 'CANCELLED'

export type ItemStatus = 'PENDING' | 'CREATED' | 'FAILED' | 'SKIPPED'

export interface ItemRow {
  id: number
  lineNo: number
  employeeRef: string | null
  address: string
  displayName: string
  jobTitle: string | null
  department: string | null
  computerChoice: 'EXISTING' | 'REQUEST_IT' | null
  computerRequestStatus: 'REQUESTED' | 'READY' | 'FULFILLED' | 'UNABLE' | 'CANCELLED' | null
  computerRequestPicked: boolean
  phone: string | null
  birthDate: string | null
  startDate: string | null
  note: string | null
  status: ItemStatus
  error: string | null
  provisionedAt: string | null
}

export interface RequestRow {
  id: number
  serviceId: string
  status: RequestStatus
  note: string | null
  requestedBy: { id: number; displayName: string; employeeCode: string | null }
  requesterDepartment: { id: number; code: string; nameEn: string } | null
  reviewedBy: { id: number; displayName: string; employeeCode: string | null } | null
  reviewedAt: string | null
  reviewNote: string | null
  createdAt: string
  updatedAt: string
  counts: { total: number; created: number; failed: number; skipped: number; pending: number }
  items: ItemRow[]
  /**
   * Whether this request is the reader's own — theirs, or their department's.
   *
   * Worked out here rather than on the screen, because the screen has no
   * honest way to know: it is told what it may be offered, never who it is.
   * It decides which buttons make sense — withdrawing a request is the asking
   * department's to do, and a reader outside that department must not be offered it
   * on somebody else's.
   */
  mine: boolean
}

/** Who is reading. Every read takes one; `mine` is answered from it. */
export interface Viewer {
  userId: number
  departmentId: number | null
}

export interface NewStarter {
  id: number
  displayName: string
  jobTitle: string | null
  department: string | null
  startDate: string
  tcgUserId: string | null
  photoId: string | null
}

/** Only successfully created mailboxes whose recorded Bangkok start day is today. */
export function newStartersToday(db: Database): Promise<NewStarter[]> {
  return db.query<NewStarter>(`
    SELECT DISTINCT ON (coalesce(nullif(i.employee_ref, ''), lower(i.display_name)))
      i.id::int AS id, i.display_name AS "displayName", i.job_title AS "jobTitle",
      i.department, to_char(i.start_date, 'YYYY-MM-DD') AS "startDate",
      person.tcg_user_id AS "tcgUserId", person.external_id AS "photoId"
    FROM provisioning_items i
    JOIN provisioning_requests r ON r.id = i.request_id
    LEFT JOIN LATERAL (
      SELECT u.tcg_user_id, p.external_id
      FROM users u
      LEFT JOIN workspace_employee_profiles p ON p.user_id = u.id
      WHERE u.is_active AND (
        u.id = i.employee_user_id OR u.tcg_user_id = i.employee_ref
        OR u.employee_code = i.employee_ref OR lower(p.email) = lower(i.email_address)
      )
      ORDER BY CASE WHEN u.id = i.employee_user_id THEN 0
                    WHEN u.tcg_user_id = i.employee_ref THEN 1 ELSE 2 END
      LIMIT 1
    ) person ON true
    WHERE i.status = 'CREATED'
      AND r.status NOT IN ('DRAFT', 'REJECTED', 'CANCELLED')
      AND i.start_date = (now() AT TIME ZONE 'Asia/Bangkok')::date
    ORDER BY coalesce(nullif(i.employee_ref, ''), lower(i.display_name)), i.id DESC
  `)
}

const UTC = (column: string): string => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`

const PERSON = (alias: string): string =>
  `jsonb_build_object('id', ${alias}.id::int, 'displayName', ${alias}.display_name, 'employeeCode', ${alias}.employee_code)`

const ITEMS_JSON = `
  coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', i.id::int,
      'lineNo', i.line_no,
      'employeeRef', i.employee_ref,
      'address', i.email_address,
      'displayName', i.display_name,
      'jobTitle', i.job_title,
      'department', i.department,
      'computerChoice', i.computer_choice,
      'computerRequestStatus', (SELECT c.status FROM it_computer_requests c WHERE c.provisioning_item_id = i.id),
      'computerRequestPicked', coalesce((SELECT c.picked_by IS NOT NULL FROM it_computer_requests c WHERE c.provisioning_item_id = i.id), false),
      'phone', i.phone,
      'birthDate', to_char(i.birth_date, 'YYYY-MM-DD'),
      'startDate', to_char(i.start_date, 'YYYY-MM-DD'),
      'note', i.note,
      'status', i.status,
      'error', i.error_message,
      'provisionedAt', ${UTC('i.provisioned_at')}
    ) ORDER BY i.line_no)
    FROM provisioning_items i WHERE i.request_id = r.id), '[]'::jsonb) AS "items"
`

const COUNTS_JSON = `
  (SELECT jsonb_build_object(
     'total',   count(*)::int,
     'created', count(*) FILTER (WHERE i.status = 'CREATED')::int,
     'failed',  count(*) FILTER (WHERE i.status = 'FAILED')::int,
     'skipped', count(*) FILTER (WHERE i.status = 'SKIPPED')::int,
     'pending', count(*) FILTER (WHERE i.status = 'PENDING')::int)
   FROM provisioning_items i WHERE i.request_id = r.id) AS "counts"
`

const requestSelect = (viewerUser: string, viewerDepartment: string): string => `
  SELECT r.id::int AS "id", r.service_id AS "serviceId", r.status AS "status", r.note AS "note",
         ${PERSON('u')} AS "requestedBy",
         CASE WHEN d.id IS NULL THEN NULL ELSE
           jsonb_build_object('id', d.id::int, 'code', d.code, 'nameEn', d.name_en) END AS "requesterDepartment",
         CASE WHEN rv.id IS NULL THEN NULL ELSE ${PERSON('rv')} END AS "reviewedBy",
         ${UTC('r.reviewed_at')} AS "reviewedAt", r.review_note AS "reviewNote",
         ${UTC('r.created_at')} AS "createdAt", ${UTC('r.updated_at')} AS "updatedAt",
         coalesce(r.requested_by = ${viewerUser}
                  OR r.requester_department_id = ${viewerDepartment}, false) AS "mine",
         ${COUNTS_JSON}, ${ITEMS_JSON}
  FROM provisioning_requests r
  JOIN users u ON u.id = r.requested_by
  LEFT JOIN departments d ON d.id = r.requester_department_id
  LEFT JOIN users rv ON rv.id = r.reviewed_by
`

export interface NewRequest {
  serviceId: string
  requestedBy: number
  requesterDepartmentId: number | null
  note: string | null
}

export interface NewItem {
  employeeRef: string | null
  employeeUserId: number | null
  address: string
  displayName: string
  jobTitle: string | null
  department: string | null
  computerChoice: 'EXISTING' | 'REQUEST_IT' | null
  phone: string | null
  birthDate: string | null
  startDate: string | null
  note: string | null
}

export async function insertRequest(client: Client, input: NewRequest, items: NewItem[]): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO provisioning_requests (service_id, requested_by, requester_department_id, note)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.serviceId, input.requestedBy, input.requesterDepartmentId, input.note]
  )
  const requestId = Number(rows[0]!.id)
  await insertItems(client, requestId, items, 1)
  return requestId
}

export async function insertItems(client: Client, requestId: number, items: NewItem[], firstLineNo: number): Promise<void> {
  for (const [index, item] of items.entries()) {
    await client.query(
      `INSERT INTO provisioning_items
         (request_id, line_no, employee_ref, employee_user_id, email_address, display_name, job_title, department,
          start_date, note, computer_choice, phone, birth_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [requestId, firstLineNo + index, item.employeeRef, item.employeeUserId, item.address, item.displayName,
       item.jobTitle, item.department, item.startDate, item.note, item.computerChoice, item.phone, item.birthDate]
    )
  }
}

/** Replaces every line of a request that has not been run. Used while it is a draft. */
export async function replaceItems(client: Client, requestId: number, items: NewItem[]): Promise<void> {
  await client.query('DELETE FROM provisioning_items WHERE request_id = $1', [requestId])
  await insertItems(client, requestId, items, 1)
}

/**
 * Readable from a pool or from inside a transaction: the service reads a
 * request back while its own writes are still uncommitted, to decide what the
 * request's status should now be. The two `query` methods answer differently —
 * the pool wrapper hands back rows, the driver's client hands back a result —
 * so this is the one place that flattens them.
 */
export async function requestById(
  db: Database | Client,
  viewer: Viewer,
  id: number
): Promise<RequestRow | undefined> {
  const answer = (await (db as Database).query(`${requestSelect('$1', '$2')} WHERE r.id = $3`, [
    viewer.userId,
    viewer.departmentId,
    id
  ])) as unknown
  const rows = (Array.isArray(answer) ? answer : (answer as { rows: RequestRow[] }).rows) as RequestRow[]
  return rows[0]
}

export interface RequestFilter {
  status?: RequestStatus
  /** Only requests raised by this person. */
  requestedBy?: number
  /** Only requests raised from this department. */
  departmentId?: number
  /** The open queue: everything ready for HR to create or part way through. */
  outstanding?: boolean
  q?: string
  page: number
  pageSize: number
  sort?: string
}

const SORT = { createdAt: 'r.created_at', updatedAt: 'r.updated_at', status: 'r.status' }

const OUTSTANDING: readonly RequestStatus[] = ['SUBMITTED', 'APPROVED', 'PROCESSING', 'PARTIAL', 'FAILED']

export async function listRequests(
  db: Database,
  viewer: Viewer,
  filter: RequestFilter
): Promise<{ rows: RequestRow[]; total: number }> {
  /*
   * The filters are written once and numbered twice.
   *
   * The count and the page share a WHERE clause, but not their parameters: the
   * page's SELECT needs the viewer in $1 and $2 to answer `mine`, and the count
   * has no use for either. PostgreSQL refuses a statement that leaves a
   * parameter it was given unreferenced, so each filter carries `?` and is
   * given its number when the clause is rendered — once from zero for the
   * count, once from two for the page. A filter that uses its value more than
   * once (the text search does, three times) gets the same number each time.
   */
  const filters: { sql: string; value: unknown }[] = []
  const add = (sql: string, value: unknown): void => {
    filters.push({ sql, value })
  }
  if (filter.status) add('r.status = ?', filter.status)
  if (filter.requestedBy) add('r.requested_by = ?', filter.requestedBy)
  if (filter.departmentId) add('r.requester_department_id = ?', filter.departmentId)
  if (filter.outstanding) add('r.status = ANY(?)', OUTSTANDING)
  if (filter.q) {
    add(
      `(r.note ILIKE ? ESCAPE '\\' OR EXISTS (
          SELECT 1 FROM provisioning_items i
          WHERE i.request_id = r.id
            AND (i.email_address ILIKE ? ESCAPE '\\' OR i.display_name ILIKE ? ESCAPE '\\')))`,
      likePattern(filter.q)
    )
  }

  const render = (offset: number): string => {
    if (filters.length === 0) return ''
    const parts = filters.map((entry, index) => entry.sql.replaceAll('?', `$${offset + index + 1}`))
    return `WHERE ${parts.join(' AND ')}`
  }
  const values = filters.map((entry) => entry.value)

  const totals = await db.query<{ total: string }>(
    `SELECT count(*) AS total FROM provisioning_requests r ${render(0)}`,
    values
  )
  const page = [viewer.userId, viewer.departmentId, ...values]
  const rows = await db.query<RequestRow>(
    `${requestSelect('$1', '$2')} ${render(2)} ORDER BY ${orderBy(filter.sort, SORT, 'r.created_at DESC')}
     LIMIT $${page.length + 1} OFFSET $${page.length + 2}`,
    [...page, filter.pageSize, offsetOf(filter.page, filter.pageSize)]
  )
  return { rows, total: Number(totals[0]?.total ?? 0) }
}

export interface RunnableItem {
  computerChoice: 'EXISTING' | 'REQUEST_IT' | null
  id: number
  lineNo: number
  address: string
  displayName: string
}

/**
 * The lines a run should attempt, with the request locked for the duration.
 *
 * CREATED lines are left out — a mailbox that exists is not made again, which
 * is what the design note means by idempotency. SKIPPED lines are left out too:
 * the vendor already told us that address is taken, and asking a second time
 * would only produce the same answer more slowly. FAILED lines are included,
 * because a failure is usually a typo that has since been corrected or an
 * outage that has since ended.
 */
export async function itemsToRun(client: Client, requestId: number): Promise<RunnableItem[]> {
  await client.query('SELECT id FROM provisioning_requests WHERE id = $1 FOR UPDATE', [requestId])
  const { rows } = await client.query<RunnableItem>(
    `SELECT id::int AS "id", line_no AS "lineNo", email_address AS "address", display_name AS "displayName",
            computer_choice AS "computerChoice"
     FROM provisioning_items
     WHERE request_id = $1 AND status IN ('PENDING', 'FAILED')
     ORDER BY line_no`,
    [requestId]
  )
  return rows
}

/** Lock before reading state: checking it before the lock admits two runners. */
export async function lockRequest(client: Client, viewer: Viewer, id: number): Promise<RequestRow | undefined> {
  await client.query('SELECT id FROM provisioning_requests WHERE id = $1 FOR UPDATE', [id])
  return requestById(client, viewer, id)
}

export async function markItemCreated(client: Client, itemId: number): Promise<void> {
  await client.query(
    `UPDATE provisioning_items SET status = 'CREATED', error_message = NULL, provisioned_at = now() WHERE id = $1`,
    [itemId]
  )
}

export async function markItemOutcome(
  client: Client,
  itemId: number,
  status: Exclude<ItemStatus, 'CREATED'>,
  error: string | null
): Promise<void> {
  await client.query('UPDATE provisioning_items SET status = $2, error_message = $3 WHERE id = $1', [
    itemId,
    status,
    error
  ])
}

export async function setStatus(client: Client, requestId: number, status: RequestStatus): Promise<void> {
  await client.query('UPDATE provisioning_requests SET status = $2 WHERE id = $1', [requestId, status])
}

export async function setReview(
  client: Client,
  requestId: number,
  status: RequestStatus,
  reviewedBy: number,
  reviewNote: string | null
): Promise<void> {
  await client.query(
    `UPDATE provisioning_requests
     SET status = $2, reviewed_by = $3, reviewed_at = now(), review_note = coalesce($4, review_note)
     WHERE id = $1`,
    [requestId, status, reviewedBy, reviewNote]
  )
}

export async function setRequestNote(client: Client, requestId: number, note: string | null): Promise<void> {
  await client.query('UPDATE provisioning_requests SET note = $2 WHERE id = $1', [requestId, note])
}

/**
 * Addresses this server has already opened a mailbox for, out of the ones
 * asked about. The preview shows them before anything is sent — the vendor is
 * the authority on what exists, but it can only be asked with a token, and the
 * person filling the form has not got one.
 */
export async function addressesAlreadyCreated(db: Database, addresses: string[]): Promise<string[]> {
  if (addresses.length === 0) return []
  const rows = await db.query<{ address: string }>(
    `SELECT DISTINCT email_address AS "address" FROM provisioning_items
     WHERE status = 'CREATED' AND lower(email_address) = ANY($1::text[])`,
    [addresses.map((address) => address.toLowerCase())]
  )
  return rows.map((row) => row.address)
}

export interface DirectoryMatch {
  userId: number
  tcgUserId: string
  employeeCode: string | null
  displayName: string
  department: string | null
  tcgRole: string | null
}

/**
 * The employee search behind the picker.
 *
 * It reads this server's own `users` table, which is TCG Workspace's directory
 * as of the last refresh — the "shared employee system" the design note left
 * open. Somebody who has not been entered there yet simply does not appear,
 * and the form lets HR type the name instead: on the day before a person
 * starts, not being in the directory is the normal case, not an error.
 */
export async function searchDirectory(db: Database, q: string, limit: number): Promise<DirectoryMatch[]> {
  return db.query<DirectoryMatch>(
    `SELECT u.id::int AS "userId", u.tcg_user_id AS "tcgUserId", u.employee_code AS "employeeCode",
            u.display_name AS "displayName", coalesce(d.name_en, u.tcg_department) AS "department",
            u.tcg_role AS "tcgRole"
     FROM users u
     LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.is_active
       AND (u.display_name ILIKE $1 ESCAPE '\\' OR u.employee_code ILIKE $1 ESCAPE '\\')
     ORDER BY u.display_name
     LIMIT $2`,
    [likePattern(q), limit]
  )
}

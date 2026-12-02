import { EventEmitter } from 'node:events'
import type { RequestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { isAdmin } from '../../auth/guard.ts'

const changes = new EventEmitter()
changes.setMaxListeners(0)
export function notifyComputerChanges(): void { changes.emit('change') }

/** HR sees pickup details only; credentials, phone numbers and birth dates never leave this feed. */
export async function computerSnapshot(context: RequestContext) {
  const it = context.caller.department?.portalDepartment === 'it'
  const hr = context.caller.department?.portalDepartment === 'hr'
  if (!it && !hr && !isAdmin(context.caller)) throw ApiError.forbidden('Only IT and HR can follow computer requests.')
  const snapshot = await context.db.one<{
    revision: string
    requests: { id: number; employeeName: string; emailAddress?: string; department: string; status: string; pickedBy: { id: number; displayName: string } | null }[]
  }>(`SELECT md5(concat(
      (SELECT coalesce(string_agg(row_to_json(r)::text, ',' ORDER BY r.id), '') FROM it_computer_requests r WHERE NOT $1::boolean OR r.status = 'READY'), ':',
      (SELECT row_to_json(s)::text FROM it_computer_stock s WHERE id=1)
    )) AS revision,
    (SELECT coalesce(json_agg(json_build_object('id', r.id::int, 'employeeName', r.employee_name,
      'department', r.department, 'status', r.status, 'pickedBy', CASE WHEN u.id IS NULL THEN NULL
        ELSE json_build_object('id',u.id::int,'displayName',u.display_name) END)::jsonb
        || CASE WHEN $1::boolean THEN jsonb_build_object('emailAddress',r.email_address,'readyAt',r.ready_at) ELSE '{}'::jsonb END
        ORDER BY r.id), '[]'::json)
      FROM it_computer_requests r LEFT JOIN users u ON u.id=r.picked_by
      WHERE NOT $1::boolean OR r.status = 'READY') AS requests`, [hr])
  return { ...snapshot!, notify: it, notifyPickup: hr }
}

/** Wake on this worker's committed writes; a one-second reconciliation covers other workers and imports. */
export async function computerUpdates(context: RequestContext, previous: string, signal: AbortSignal) {
  const until = Date.now() + 14_000
  while (!signal.aborted) {
    let wake!: () => void
    let timer: ReturnType<typeof setTimeout> | undefined
    const waiting = new Promise<void>(resolve => { wake = resolve })
    changes.once('change', wake)
    signal.addEventListener('abort', wake, { once: true })
    try {
      const snapshot = await computerSnapshot(context)
      if (snapshot.revision !== previous || Date.now() >= until) return snapshot
      timer = setTimeout(wake, 1000)
      if (!signal.aborted) await waiting
    } finally {
      clearTimeout(timer)
      changes.removeListener('change', wake)
      signal.removeEventListener('abort', wake)
    }
  }
  return null
}

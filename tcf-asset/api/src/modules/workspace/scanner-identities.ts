import type { RequestContext } from '../../common/context.ts'
import type { TcgSyncReader, TcgEmployee } from './tcg-sync.ts'
import { mergeEmployees } from './tcg-sync.ts'
import * as repository from './workspace.repository.ts'
import type { WorkforceConfig } from '../../config.ts'
import { employeesForScanner } from '../workforce/workforce.service.ts'

export interface IdentityRequest {
  terminalId: string
  deviceUserIds: string[]
}
const identifier = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFKC')
    .trim()

/** Metadata enrichment never selects attendance data from TCG. Tokens live only
 * in the bounded, in-flight request; no privileged maintenance credential is used. */
export function createScannerIdentityResolver(read: TcgSyncReader, config?:WorkforceConfig) {
  const pending = new Map<string, Promise<void>>()
  const directories = new Map<
    string,
    { at: number; value: ReturnType<TcgSyncReader> }
  >()

  return async (
    context: RequestContext,
    token: string,
    input: IdentityRequest
  ) => {
    const allPeople = await repository.employees(context.db)
    const scanner=config?.scanners.find(row=>row.id===input.terminalId)
    const people=scanner&&config?employeesForScanner(allPeople,scanner,config):allPeople
    const ids = [
      ...new Set(input.deviceUserIds.map(identifier).filter(Boolean))
    ].slice(0, 500)
    const known = new Map<string, repository.WorkspaceEmployee | null>()
    for (const person of people) {
      const id = identifier(person.deviceUserId || person.employeeCode)
      if (!id) continue
      known.set(
        id,
        known.has(id) && known.get(id)?.externalId !== person.externalId
          ? null
          : person
      )
    }
    const matched = ids.flatMap((id) => {
      const person = known.get(id)
      return person
        ? [
            {
              deviceUserId: id,
              employeeId: person.externalId,
              fullName: person.fullName
            }
          ]
        : []
    })
    const absent = ids.filter((id) => !known.has(id))
    if (!absent.length) return { matched, queued: false }
    const waiting = await context.db.query<{ id: string }>(
      `SELECT device_user_id AS id FROM workspace_scanner_lookups WHERE terminal_id=$1 AND device_user_id=ANY($2::text[]) AND retry_after>now()`,
      [input.terminalId, absent]
    )
    const deferred = new Set(waiting.map((row) => row.id))
    const requested = absent.filter(
      (id) => !deferred.has(id) && !pending.has(`${input.terminalId}\0${id}`)
    )
    if (!requested.length)
      return {
        matched,
        queued: absent.some((id) => pending.has(`${input.terminalId}\0${id}`))
      }
    // Claim before dispatch so simultaneous Home/attendance/desktop reads do not
    // create one upstream refresh per scan or per UI page.
    await context.db.transaction(
      { ...context.audit, userId: context.caller.user.id },
      async (client) => {
        for (const id of requested)
          await client.query(
            `INSERT INTO workspace_scanner_lookups(terminal_id,device_user_id,state,retry_after) VALUES($1,$2,'PENDING',now()+interval '90 seconds') ON CONFLICT(terminal_id,device_user_id) DO UPDATE SET state='PENDING',attempted_at=now(),retry_after=excluded.retry_after`,
            [input.terminalId, id]
          )
      }
    )
    const job = (async () => {
      const cacheKey=JSON.stringify([context.caller.user.id,input.terminalId,[...requested].sort()])
      let state = 'NOT_FOUND'
      const found = new Map<string, TcgEmployee>()
      try {
        let directory = directories.get(cacheKey)
        if (!directory || Date.now() - directory.at > 300_000) {
          directory = { at: Date.now(), value: read(token, { deviceUserIds: requested }) }
          directories.set(cacheKey, directory)
          directory.value.catch(() => {
            if (directories.get(cacheKey) === directory)
              directories.delete(cacheKey)
          })
          if (directories.size > 100)
            directories.delete(directories.keys().next().value!)
        }
        const source = await directory.value
        const catalog=await repository.catalog(context.db)
        const merged=mergeEmployees(source,allPeople,catalog,new Date().toISOString())
        const allowed=new Set((scanner&&config?employeesForScanner(merged,scanner,config):merged).map(p=>p.externalId))
        const details=source.details.filter(row=>allowed.has(row.id))
        for (const id of requested) {
          const explicit = details.filter(
            (row) => identifier(row.deviceUserId ?? row.device_user_id) === id
          )
          const candidates = explicit.length
            ? explicit
            : details.filter(
                (row) =>
                  !identifier(row.deviceUserId ?? row.device_user_id) &&
                  identifier(row.eid) === id
              )
          if (candidates.length === 1) found.set(id, candidates[0]!)
        }
        await context.db.transaction(
          { ...context.audit, userId: context.caller.user.id },
          async (client) => {
            await client.query('SELECT pg_advisory_xact_lock(9060020)')
            const reader = {
              async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
                return (await client.query(sql, params)).rows as T[]
              }
            }
            const current = await repository.employees(reader)
            const catalog = await repository.catalog(reader)
            const details = [
              ...new Map(
                [...found.values()].map((row) => [row.id, row])
              ).values()
            ]
            if (details.length)
              await repository.writeSnapshot(
                client,
                context.caller.user.id,
                {
                  employees: mergeEmployees(
                    { roster: details, details, detailsUnavailable: false },
                    current,
                    catalog,
                    new Date().toISOString()
                  ),
                  catalog
                },
                { preserveMissing: true, writeCatalog: false }
              )
            for (const id of requested)
              await client.query(
                `UPDATE workspace_scanner_lookups SET state=$3,employee_external_id=$4,retry_after=now()+interval '5 minutes' WHERE terminal_id=$1 AND device_user_id=$2`,
                [
                  input.terminalId,
                  id,
                  found.has(id) ? 'RESOLVED' : 'NOT_FOUND',
                  found.get(id)?.id ?? null
                ]
              )
          }
        )
        state = 'COMPLETE'
      } catch {
        // Upstream failures leave raw scans usable. Retry automatically; neither
        // the bearer nor private upstream error text enters the database/log.
        await context.db
          .transaction(
            { ...context.audit, userId: context.caller.user.id },
            async (client) => {
              for (const id of requested)
                await client.query(
                  `UPDATE workspace_scanner_lookups SET state='UNAVAILABLE',retry_after=now()+interval '60 seconds' WHERE terminal_id=$1 AND device_user_id=$2`,
                  [input.terminalId, id]
                )
            }
          )
          .catch(() => undefined)
      } finally {
        for (const id of requested) pending.delete(`${input.terminalId}\0${id}`)
        if (state !== 'COMPLETE') directories.delete(cacheKey)
      }
    })()
    for (const id of requested) pending.set(`${input.terminalId}\0${id}`, job)
    void job.catch(() => undefined)
    return { matched, queued: true }
  }
}
export type ScannerIdentityResolver = ReturnType<
  typeof createScannerIdentityResolver
>

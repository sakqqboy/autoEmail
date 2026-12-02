import type {
  OrganizationCatalog,
  OrganizationSummary,
  StoredEmployee
} from '../../shared/organization'
import { requireSignedIn } from '../auth/session'
import { AssetApiError, requestFromRenderer } from '../api/tcf-asset'
import { getAppDatabase } from '../database/connection'
import { cacheDirectory, cachedDirectory } from '../database/directory-cache'

const fresh = new Map<string, number>()
const pending = new Map<string, Promise<unknown>>()
async function directory<T>(resource: string, force: boolean): Promise<T> {
  const owner = requireSignedIn().user.id
  const key = `${owner}\0${resource}`
  const cached = cachedDirectory<T>(getAppDatabase(), owner, resource)
  if (
    !force &&
    cached !== undefined &&
    Date.now() - (fresh.get(key) ?? 0) < 30_000
  )
    return cached
  let operation = pending.get(key)
  if (!operation) {
    operation = requestFromRenderer<T>({
      path: `/workspace/directory/${resource}`
    })
      .then((value) => {
        if (requireSignedIn().user.id !== owner)
          throw new Error('Please sign in again.')
        cacheDirectory(getAppDatabase(), owner, resource, value)
        fresh.set(key, Date.now())
        return value
      })
      .catch((error) => {
        // Explicit authentication/authorization failures never fall back to an
        // older directory. A network outage can use this account's saved copy.
        if (
          cached !== undefined &&
          error instanceof AssetApiError &&
          error.failure.code === 'UNREACHABLE'
        )
          return cached
        throw error
      })
      .finally(() => pending.delete(key))
    pending.set(key, operation)
  }
  return operation as Promise<T>
}
export const sharedEmployees = (force = false): Promise<StoredEmployee[]> =>
  directory('employees', force)
export const sharedCatalog = (force = false): Promise<OrganizationCatalog> =>
  directory('catalog', force)
export const sharedSummary = (force = false): Promise<OrganizationSummary> =>
  directory('summary', force)

export async function resolveScanNames(
  ip: string,
  port: number,
  deviceUserIds: string[]
): Promise<void> {
  const owner = requireSignedIn().user.id
  try {
    await sharedEmployees()
    const people =
      cachedDirectory<StoredEmployee[]>(getAppDatabase(), owner, 'employees') ??
      []
    const ids = [...new Set(deviceUserIds)].filter(
      (id) =>
        !people.some(
          (person) => (person.deviceUserId || person.employeeCode) === id
        )
    )
    if (!ids.length) return
    const result = await requestFromRenderer<{
      queued: boolean
      matched: unknown[]
    }>({
      method: 'POST',
      path: '/workspace/directory/resolve-scan-identities',
      body: { terminalId: `${ip}:${port}`, deviceUserIds: ids.slice(0, 500) }
    })
    if (result.matched.length && requireSignedIn().user.id === owner)
      await sharedEmployees(true)
  } catch {
    /* Raw scanner records remain visible while metadata is unavailable. */
  }
}

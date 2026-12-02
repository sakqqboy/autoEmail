import type { EmployeeLeaveRecord } from '../../shared/employeeProfile'
import { createHash } from 'node:crypto'
import { DEFAULT_TCG_WORKSPACE_URL, fetchTcgEmployeeScope } from './tcg-workspace'

const base = (): string => process.env.TCG_WORKSPACE_API_URL?.trim() || DEFAULT_TCG_WORKSPACE_URL

export function normalizeLeaveRecords(payload: unknown): EmployeeLeaveRecord[] {
  if (!Array.isArray(payload)) throw new Error('TCG Workspace returned invalid leave records.')
  const text = (v: unknown): string => typeof v === 'string' || typeof v === 'number' ? String(v) : ''
  return payload.filter((raw) => raw && typeof raw === 'object').flatMap((raw, index) => {
    // Workspace can split a single request across leave types or half days.
    const transactions = Array.isArray(raw.transactions) ? raw.transactions.filter((item: unknown) => item && typeof item === 'object') : []
    if (transactions.length) return transactions.map((item: Record<string, unknown>, part: number) => ({
      id: `${text(raw.id) || index}:${text(item.id) || part}`,
      type: text(item.leave_type || raw.leaveType || raw.type),
      startDate: text(item.date || raw.startDate), endDate: text(item.date || raw.endDate),
      days: item.days !== null && item.days !== undefined && item.days !== '' && Number.isFinite(Number(item.days)) ? Number(item.days)
        : item.mode === 'half' ? 0.5 : item.mode === 'full' ? 1 : null,
      reason: text(item.reason || raw.reason), status: text(item.status || raw.status)
    }))
    return [{
    id: text(raw.id) || String(index), type: text(raw.leaveType || raw.type),
    startDate: text(raw.startDate), endDate: text(raw.endDate),
    days: raw.days !== null && raw.days !== undefined && raw.days !== '' && Number.isFinite(Number(raw.days)) ? Number(raw.days) : null,
    reason: text(raw.reason), status: text(raw.status)
    }]
  }).sort((a, b) => b.startDate.localeCompare(a.startDate))
}

export async function fetchTcgLeaveRecords(token: string, id: string, origin = base(), request: typeof fetch = fetch): Promise<EmployeeLeaveRecord[]> {
  const url = new URL('/api/leaves/my', origin)
  url.searchParams.set('userId', id)
  const response = await request(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (response.status === 401) throw new Error('TCG Workspace sign-in has expired.')
  if (response.status === 403) throw new Error('TCG Workspace does not allow these leave records to be viewed.')
  if (!response.ok) throw new Error(`TCG Workspace leave records returned HTTP ${response.status}.`)
  return normalizeLeaveRecords(await response.json())
}

/** Photos stay in memory, scoped to this access token; credentials never reach the renderer. */
let scope: { key: string; expires: number; photos: Promise<Map<string, string>> } | null = null
const images = new Map<string, Promise<string | null>>()

async function photoSources(token: string): Promise<Map<string, string>> {
  const key = createHash('sha256').update(token).digest('hex')
  if (scope?.key === key && scope.expires > Date.now()) return scope.photos
  images.clear()
  const photos = fetchTcgEmployeeScope(token).then((people) => {
    const result = new Map<string, string>()
    for (const person of people) {
      const source = person.photoUrl || person.zkPhoto
      if (typeof source !== 'string' || !source) continue
      result.set(String(person.id), source)
      if (person.eid) result.set(String(person.eid), source)
    }
    return result
  })
  scope = { key, expires: Date.now() + 5 * 60_000, photos }
  try { return await photos } catch (error) { scope = null; throw error }
}

export async function fetchTcgPhoto(token: string, id: string, code?: string | null): Promise<string | null> {
  const sources = await photoSources(token)
  const source = sources.get(id) || (code ? sources.get(code) : undefined)
  if (!source) return null
  const cached = images.get(source)
  if (cached) return cached
  const load = async (): Promise<string | null> => {
    if (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(source)) return source.length <= 8_000_000 ? source : null
    const url = new URL(source, base())
    // Only send credentials to the Workspace origin; refuse remote redirects.
    if (url.origin !== new URL(base()).origin || url.protocol !== 'https:') return null
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) })
    const type = response.headers.get('content-type')?.split(';')[0]
    if (!response.ok || !type || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null
    if (Number(response.headers.get('content-length')) > 6_000_000) return null
    const bytes = await response.arrayBuffer()
    return bytes.byteLength <= 6_000_000 ? `data:${type};base64,${Buffer.from(bytes).toString('base64')}` : null
  }
  const pending = load().catch(() => null)
  images.set(source, pending)
  return pending
}

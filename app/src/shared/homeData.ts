import { DEPARTMENTS, type DepartmentId } from './departments'

/**
 * What the daily home screen remembers between visits: which programs this
 * employee opens most often, and the request drafts and tasks they started.
 *
 * ── Why this is in `shared/` and takes its storage as an argument ──────────
 *
 * It began in `screens/`, reading `localStorage` directly, and its test
 * reached across from `tests/` to import it. That compiled under Vitest, which
 * does not read a tsconfig, and broke `npm run build` — `tsconfig.node.json`
 * covers `tests/**` but lists only `main`, `preload`, `core` and `shared`, so
 * tsc refused the file with TS6307 and took the whole build with it.
 *
 * The fix is not to widen that project's include: it has no DOM lib, so
 * `localStorage` would not typecheck there either. Instead the module names
 * the two methods it actually uses and is handed something that has them. That
 * puts it inside `shared/`, where both projects can see it, and the test can
 * pass a plain `Map` rather than stubbing a global it does not own.
 *
 * ── What a draft is not ───────────────────────────────────────────────────
 *
 * A draft is local to this computer and has never been sent anywhere. Nothing
 * here is a submitted request, and `parse` drops any record claiming to be one
 * — a status other than `draft` in this store means the file was edited by
 * hand or written by an older version, and either way it must not be shown as
 * though a department had received it.
 */

export interface RequestDraft {
  id: string
  department: DepartmentId
  title: string
  details: string
  updatedAt: string
  status: 'draft'
}

export type HomeTaskStatus = 'in-progress' | 'completed-on-time' | 'completed-late'

export interface HomeTask {
  id: string
  title: string
  details: string
  status: HomeTaskStatus
  /** Local calendar date, deliberately without a timezone. */
  date: string
  createdAt: string
}

const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function validHomeTaskTimeRange(start: string, end: string): boolean {
  return (!start && !end) || (CLOCK_TIME.test(start) && CLOCK_TIME.test(end) && start < end)
}

export function readHomeTaskDetails(details: string): { details: string; startTime: string; endTime: string } {
  const range = /^Time: ([\d:]{5})–([\d:]{5})\r?\n\r?\n/.exec(details)
  const [prefix, startTime, endTime] = range ?? []
  if (!prefix || !startTime || !endTime || !validHomeTaskTimeRange(startTime, endTime)) return { details, startTime: '', endTime: '' }
  return { details: details.slice(prefix.length), startTime, endTime }
}

/** Older clients and the shared Home API preserve the human-readable range in the task notes. */
export function writeHomeTaskDetails(details: string, startTime: string, endTime: string): string {
  return startTime && endTime ? `Time: ${startTime}–${endTime}\n\n${details}` : details
}

export interface ProgramUsage {
  count: number
  lastUsedAt: string
}

export type ProgramUsageMap = Record<string, ProgramUsage>

/** What a new account sees until its own opening history takes over. */
export const DEFAULT_FREQUENT_PROGRAMS = ['documents', 'it-issue-report', 'asset-hr'] as const

export type HomeTaskDayTone = 'active' | 'done' | 'late' | 'overdue'

/** The most urgent task decides the neon edge shown around a calendar day. */
export function homeTaskDayTone(tasks: HomeTask[], day: string, today: string): HomeTaskDayTone | null {
  if (!tasks.length) return null
  if (day < today && tasks.some((task) => task.status === 'in-progress')) return 'overdue'
  if (tasks.some((task) => task.status === 'completed-late')) return 'late'
  if (tasks.every((task) => task.status === 'completed-on-time')) return 'done'
  return 'active'
}

export interface HomeData {
  /** Kept so existing local data remains readable; frequency now drives Home. */
  favorites: string[]
  programUsage: ProgramUsageMap
  drafts: RequestDraft[]
  tasks: HomeTask[]
}

/** The two methods of `localStorage` this needs, and nothing else. */
export interface HomeStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The services a new operator finds already pinned. */
export function emptyHomeData(): HomeData {
  return { favorites: [], programUsage: {}, drafts: [], tasks: [] }
}

/**
 * Rank programs the employee has actually opened, then fill any empty places
 * with the three agreed starting programs. Programs with no usage do not push
 * a used program out merely because they happen to occur earlier in a list.
 */
export function frequentlyUsedProgramIds(
  availableIds: readonly string[],
  usage: ProgramUsageMap,
  limit = 3
): string[] {
  if (limit <= 0) return []
  const available = new Set(availableIds)
  const order = new Map(availableIds.map((id, index) => [id, index]))
  const used = Object.entries(usage)
    .filter(([id, value]) => available.has(id) && value.count > 0)
    .sort(([leftId, left], [rightId, right]) =>
      right.count - left.count ||
      Date.parse(right.lastUsedAt) - Date.parse(left.lastUsedAt) ||
      (order.get(leftId) ?? Number.MAX_SAFE_INTEGER) - (order.get(rightId) ?? Number.MAX_SAFE_INTEGER))
    .map(([id]) => id)

  return [...new Set([
    ...used,
    ...DEFAULT_FREQUENT_PROGRAMS.filter((id) => available.has(id)),
    ...availableIds
  ])].slice(0, limit)
}

/** A new immutable value, so the Home screen updates as soon as a local tool opens. */
export function withProgramUse(data: HomeData, programId: string, usedAt = new Date().toISOString()): HomeData {
  const previous = data.programUsage[programId]
  return {
    ...data,
    programUsage: {
      ...data.programUsage,
      [programId]: {
        count: Math.min(Number.MAX_SAFE_INTEGER, (previous?.count ?? 0) + 1),
        lastUsedAt: usedAt
      }
    }
  }
}

/**
 * Scoped to the signed-in employee, so a shared computer never shows one
 * person's drafts to the next.
 */
export function homeDataKey(userId: string): string {
  return `tcf-connect:daily-home:v1:${encodeURIComponent(userId)}`
}

/** Everything that can be wrong with what comes back out of storage. */
export function parseHomeData(raw: string | null): HomeData {
  if (!raw) return emptyHomeData()
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || !Array.isArray(parsed.favorites) || !Array.isArray(parsed.drafts)) {
      return emptyHomeData()
    }
    return {
      favorites: [
        ...new Set<string>(
          parsed.favorites.filter((id: unknown): id is string => typeof id === 'string')
        )
      ],
      programUsage: Object.fromEntries(
        Object.entries(
          parsed.programUsage && typeof parsed.programUsage === 'object' && !Array.isArray(parsed.programUsage)
            ? parsed.programUsage
            : {}
        ).flatMap(([id, value]) => {
          const candidate = value as Partial<ProgramUsage> | null
          return id && candidate && Number.isSafeInteger(candidate.count) && Number(candidate.count) > 0 &&
            typeof candidate.lastUsedAt === 'string' && Number.isFinite(Date.parse(candidate.lastUsedAt))
            ? [[id, { count: Number(candidate.count), lastUsedAt: candidate.lastUsedAt }]]
            : []
        })
      ),
      drafts: parsed.drafts.filter(
        (draft: Partial<RequestDraft> | null): draft is RequestDraft =>
          !!draft &&
          typeof draft.id === 'string' &&
          typeof draft.title === 'string' &&
          typeof draft.details === 'string' &&
          draft.status === 'draft' &&
          typeof draft.updatedAt === 'string' &&
          Number.isFinite(Date.parse(draft.updatedAt)) &&
          DEPARTMENTS.some((department) => department.id === draft.department)
      ),
      tasks: (Array.isArray(parsed.tasks) ? parsed.tasks : []).flatMap(
        (task: Partial<HomeTask> | null): HomeTask[] => {
          if (!task ||
            typeof task.id !== 'string' ||
            typeof task.title !== 'string' ||
            !task.title.trim() ||
            typeof task.date !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(task.date) ||
            !Number.isFinite(Date.parse(`${task.date}T00:00:00Z`)) ||
            typeof task.createdAt !== 'string' ||
            !Number.isFinite(Date.parse(task.createdAt))) return []

          const status: HomeTaskStatus = task.status === 'completed-on-time' || task.status === 'completed-late'
            ? task.status
            : 'in-progress'
          return [{
            id: task.id,
            title: task.title,
            details: typeof task.details === 'string' ? task.details : '',
            status,
            date: task.date,
            createdAt: task.createdAt
          }]
        }
      )
    }
  } catch {
    return emptyHomeData()
  }
}

export function readHomeData(store: HomeStore, userId: string): HomeData {
  try {
    return parseHomeData(store.getItem(homeDataKey(userId)))
  } catch {
    // A browser set to block site data throws on the getter itself.
    return emptyHomeData()
  }
}

/**
 * Returns whether it actually stored anything. The caller says so on screen:
 * a draft that silently failed to save is worse than one that never claimed to.
 */
export function saveHomeData(store: HomeStore, userId: string, data: HomeData): boolean {
  try {
    store.setItem(homeDataKey(userId), JSON.stringify(data))
    return true
  } catch {
    return false
  }
}

/** Record a module opened outside Home while keeping the same per-user store. */
export function recordHomeProgramUse(
  store: HomeStore,
  userId: string,
  programId: string,
  usedAt = new Date().toISOString()
): boolean {
  return saveHomeData(store, userId, withProgramUse(readHomeData(store, userId), programId, usedAt))
}

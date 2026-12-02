import type { DepartmentId } from './departments'

/**
 * How a department's tools are grouped on its page.
 *
 * A department shows its tools under named categories the operator arranges: up
 * to six, renameable, and each tool in exactly one of them (or in none, which
 * shows up as "Uncategorized"). It is the same kind of per-person, per-computer
 * customization as the daily home's favourites — see `homeData.ts` — and it is
 * kept here in `shared/` for the same reason: the logic imports nothing from the
 * DOM, so a unit test drives it with a plain `Map` instead of a browser, and
 * both the renderer and the tests can see it.
 *
 * ── Identity, not order ───────────────────────────────────────────────────
 *
 * A category is found by its `id`, never its position, and a tool is assigned by
 * its module id. The seed's ids are stable words (`email`, `general`) so a tool
 * can be assigned to one before anybody has renamed it; categories the operator
 * adds get a fresh id. Renaming changes the label and nothing else, so an
 * assignment survives it.
 */

export interface ToolCategory {
  id: string
  name: string
}

export interface DepartmentCategoryState {
  /** Ordered, at most `MAX_CATEGORIES`. */
  categories: ToolCategory[]
  /**
   * `toolId` → `categoryId`. A tool that is absent here, or points at a category
   * that no longer exists, is Uncategorized — a virtual group, never stored.
   */
  assignments: Record<string, string>
}

export const MAX_CATEGORIES = 6
export const CATEGORY_NAME_MAX = 30

/** The two methods of `localStorage` this needs, and nothing else. */
export interface CategoryStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Scoped to the signed-in employee, so a shared computer keeps arrangements apart. */
export function departmentCategoriesKey(userId: string): string {
  return `tcf-connect:department-categories:v1:${encodeURIComponent(userId)}`
}

function newCategoryId(): string {
  try {
    return globalThis.crypto.randomUUID()
  } catch {
    return `cat-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
  }
}

/**
 * The categories a department starts with, before anybody arranges their own.
 * IT arrives with the three the customer named and its email-signature program
 * already in Email; every other department starts with a single General bucket
 * holding all of its tools. `toolIds` is the department's tools in `MODULES`
 * order. Email for New Employee belongs to HR, so it starts in HR's General
 * bucket with the other HR tools.
 *
 * Only the two that are unmistakably email are placed. `it-issue-report` is
 * left uncategorized on purpose — it is not Email, Printer or Internet & Wifi,
 * and guessing a bucket for it would be the program deciding the operator's
 * arrangement for them.
 */
export function defaultCategoryState(department: DepartmentId, toolIds: string[]): DepartmentCategoryState {
  if (department === 'it') {
    const assignments: Record<string, string> = {}
    for (const id of ['email-signature']) {
      if (toolIds.includes(id)) assignments[id] = 'email'
    }
    return {
      categories: [
        { id: 'email', name: 'Email' },
        { id: 'printer', name: 'Printer' },
        { id: 'wifi', name: 'Internet & Wifi' }
      ],
      assignments
    }
  }
  return {
    categories: [{ id: 'general', name: 'General' }],
    assignments: Object.fromEntries(toolIds.map((id) => [id, 'general']))
  }
}

/**
 * Everything that can be wrong with a stored arrangement: a category without a
 * string id or name, more than six of them, an assignment to a tool that no
 * longer exists in `MODULES`, or to a category that has been deleted. What comes
 * back is always usable, and never points anywhere it should not.
 */
function reconcile(raw: unknown, toolIds: string[]): DepartmentCategoryState {
  const source = raw && typeof raw === 'object' ? (raw as Partial<DepartmentCategoryState>) : {}
  const seen = new Set<string>()
  const categories: ToolCategory[] = []
  for (const entry of Array.isArray(source.categories) ? source.categories : []) {
    if (!entry || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    categories.push({ id: entry.id, name: entry.name.slice(0, CATEGORY_NAME_MAX) })
    if (categories.length >= MAX_CATEGORIES) break
  }

  const tools = new Set(toolIds)
  const assignments: Record<string, string> = {}
  const rawAssignments =
    source.assignments && typeof source.assignments === 'object' ? source.assignments : {}
  for (const [toolId, categoryId] of Object.entries(rawAssignments)) {
    if (typeof categoryId === 'string' && tools.has(toolId) && seen.has(categoryId)) {
      assignments[toolId] = categoryId
    }
  }
  return { categories, assignments }
}

/** All departments' arrangements for one user, whatever is in storage. */
function readAll(store: CategoryStore, userId: string): Record<string, unknown> {
  try {
    const raw = store.getItem(departmentCategoriesKey(userId))
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    // A browser set to block site data throws on the getter itself.
    return {}
  }
}

/**
 * One department's arrangement: the operator's if they have one, otherwise the
 * seed. A department the operator has touched keeps exactly what they left, even
 * an empty set of categories — the seed is only for one they never have.
 */
export function readDepartmentCategories(
  store: CategoryStore,
  userId: string,
  department: DepartmentId,
  toolIds: string[]
): DepartmentCategoryState {
  const all = readAll(store, userId)
  if (!(department in all)) return defaultCategoryState(department, toolIds)
  return reconcile(all[department], toolIds)
}

/**
 * Returns whether it actually stored the arrangement. The caller says so on
 * screen: a change that silently failed to save is worse than one that never
 * claimed to.
 */
export function saveDepartmentCategories(
  store: CategoryStore,
  userId: string,
  department: DepartmentId,
  state: DepartmentCategoryState
): boolean {
  try {
    const all = readAll(store, userId)
    all[department] = state
    store.setItem(departmentCategoriesKey(userId), JSON.stringify(all))
    return true
  } catch {
    return false
  }
}

// ── Pure edits. Each returns a fresh state; none touches storage. ───────────

export function canAddCategory(state: DepartmentCategoryState): boolean {
  return state.categories.length < MAX_CATEGORIES
}

export function addCategory(state: DepartmentCategoryState, name: string): DepartmentCategoryState {
  if (!canAddCategory(state)) return state
  const label = name.trim().slice(0, CATEGORY_NAME_MAX) || 'New category'
  return { ...state, categories: [...state.categories, { id: newCategoryId(), name: label }] }
}

/** An empty name is refused — the old one is kept — so a category is never nameless. */
export function renameCategory(
  state: DepartmentCategoryState,
  id: string,
  name: string
): DepartmentCategoryState {
  const label = name.trim().slice(0, CATEGORY_NAME_MAX)
  if (!label) return state
  return {
    ...state,
    categories: state.categories.map((category) =>
      category.id === id ? { ...category, name: label } : category
    )
  }
}

/** Removing a category leaves its tools Uncategorized rather than deleting them. */
export function removeCategory(state: DepartmentCategoryState, id: string): DepartmentCategoryState {
  const assignments: Record<string, string> = {}
  for (const [toolId, categoryId] of Object.entries(state.assignments)) {
    if (categoryId !== id) assignments[toolId] = categoryId
  }
  return { categories: state.categories.filter((category) => category.id !== id), assignments }
}

/** `categoryId` of `null` moves the tool to Uncategorized. */
export function assignTool(
  state: DepartmentCategoryState,
  toolId: string,
  categoryId: string | null
): DepartmentCategoryState {
  const assignments = { ...state.assignments }
  if (categoryId && state.categories.some((category) => category.id === categoryId)) {
    assignments[toolId] = categoryId
  } else {
    delete assignments[toolId]
  }
  return { ...state, assignments }
}

// ── Read helpers for the screen. `toolIds` gives the order. ─────────────────

export function toolsInCategory(
  state: DepartmentCategoryState,
  categoryId: string,
  toolIds: string[]
): string[] {
  return toolIds.filter((toolId) => state.assignments[toolId] === categoryId)
}

export function uncategorizedTools(state: DepartmentCategoryState, toolIds: string[]): string[] {
  const live = new Set(state.categories.map((category) => category.id))
  return toolIds.filter((toolId) => {
    const categoryId = state.assignments[toolId]
    return !categoryId || !live.has(categoryId)
  })
}

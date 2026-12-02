/**
 * `sort=field:asc,other:desc`, turned into SQL the caller cannot choose.
 *
 * The only way a sort field reaches a query is through the map each endpoint
 * declares: `{ code: 'i.code', updatedAt: 'i.updated_at' }`. A field that is
 * not in the map is refused with `VALIDATION_ERROR` naming what may be sorted
 * on. Nothing from the request is ever concatenated into SQL — the contract's
 * own words (API.md §4): "filters are named query parameters — never column
 * names or SQL".
 */
import { ApiError } from './errors.ts'

export type SortMap = Record<string, string>

export function orderBy(sort: string | undefined, allowed: SortMap, fallback: string): string {
  if (!sort?.trim()) return fallback
  const parts = sort.split(',').map((part) => part.trim()).filter(Boolean)
  const clauses: string[] = []
  for (const part of parts) {
    const [field = '', direction = 'asc'] = part.split(':')
    const column = allowed[field]
    if (!column) {
      throw ApiError.validation(`This list cannot be sorted by "${field}".`, [
        { field: 'sort', message: `Sort by one of: ${Object.keys(allowed).join(', ')}.` }
      ])
    }
    if (direction !== 'asc' && direction !== 'desc') {
      throw ApiError.validation('A sort direction is asc or desc.', [{ field: 'sort', message: `"${direction}" is neither.` }])
    }
    clauses.push(`${column} ${direction === 'desc' ? 'DESC' : 'ASC'}`)
  }
  return clauses.length ? clauses.join(', ') : fallback
}

/**
 * The text search of `q`, as a pattern for `ILIKE`.
 *
 * `%` and `_` in what somebody typed are escaped: a code with an underscore in
 * it is common here (`PAPER_A4`), and unescaped it would match every character.
 */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (character) => `\\${character}`)}%`
}

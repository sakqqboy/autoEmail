/**
 * `page`, `pageSize` and the `meta` every list answer carries (API.md §4).
 *
 * Here in Phase 5 nothing lists yet; this exists so the first list endpoint in
 * Phase 6 reaches for it instead of inventing a second set of defaults.
 */
import { z } from 'zod'

export const MAX_PAGE_SIZE = 200
export const DEFAULT_PAGE_SIZE = 20

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE)
})

export interface PageMeta {
  page: number
  pageSize: number
  total: number
}

export function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total }
}

export function offsetOf(page: number, pageSize: number): number {
  return (page - 1) * pageSize
}

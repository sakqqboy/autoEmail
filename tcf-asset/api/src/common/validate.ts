/**
 * zod → the contract's `VALIDATION_ERROR`.
 *
 * Every request body and every query string is parsed here and nowhere else,
 * so a route never reads `request.body.something` and hopes. What comes back
 * is typed, and what does not parse comes back to the operator as a list of
 * fields with a sentence each — `details[]` in the error envelope, which is
 * what the screens put under the right input.
 *
 * Unknown fields are refused rather than ignored (`strict`). A client sending
 * `reorderpoint` for `reorderPoint` would otherwise be told the save worked
 * while the number it sent went nowhere.
 */
import { z, type ZodType } from 'zod'
import { ApiError, type ErrorDetail } from './errors.ts'

export function parse<T>(schema: ZodType<T>, value: unknown, what: 'body' | 'query' | 'path' = 'body'): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data

  const details: ErrorDetail[] = result.error.issues.map((issue) => ({
    field: issue.path.length ? issue.path.join('.') : undefined,
    message: sentence(issue)
  }))
  const where = what === 'body' ? 'Some of what was sent is not usable.' : 'Part of that request is not usable.'
  throw ApiError.validation(where, details)
}

/** An id out of the path: always a positive whole number, or it is a 404, not a 500. */
export function pathId(value: unknown): number {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id < 1) throw ApiError.notFound('That is not here.')
  return id
}

/**
 * A quantity as the contract allows it: at most three decimal places, and
 * never rounded quietly. `0.3333` is refused rather than stored as `0.333`,
 * because a quantity nobody agreed to is how a stock count stops matching the
 * shelf.
 */
export const quantity = (max = 3): ZodType<number> =>
  z
    .number()
    .finite()
    .refine((value) => decimals(value) <= max, `at most ${max} decimal places`) as ZodType<number>

export const positiveQuantity = (max = 3): ZodType<number> =>
  quantity(max).refine((value) => value > 0, 'must be more than zero') as ZodType<number>

function decimals(value: number): number {
  const text = String(value)
  if (text.includes('e') || text.includes('E')) return 99
  return text.includes('.') ? text.split('.')[1]!.length : 0
}

/** zod's message, made into something an operator can act on. */
function sentence(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined ? 'This is required.' : `Expected ${issue.expected}.`
    case 'unrecognized_keys':
      return `${issue.keys.join(', ')} ${issue.keys.length === 1 ? 'is not a field' : 'are not fields'} of this request.`
    case 'too_small':
      return `Must be at least ${issue.minimum}${issue.origin === 'string' ? ' characters' : ''}.`
    case 'too_big':
      return `Must be at most ${issue.maximum}${issue.origin === 'string' ? ' characters' : ''}.`
    case 'invalid_format':
      return 'This is not in the form this field takes.'
    default:
      return issue.message
  }
}

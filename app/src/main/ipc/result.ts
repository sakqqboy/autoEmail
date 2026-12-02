import type { AppError } from '../../shared/types'

/**
 * Turns anything thrown in the main process into an error the operator can
 * read, keeping the raw text for the "Technical details" disclosure.
 *
 * Phase 7 replaces the fallback with the full error-code mapping; until then
 * the caller supplies a sentence appropriate to what it was doing.
 */
export function toAppError(error: unknown, message: string): AppError {
  return { message, detail: describe(error) }
}

function describe(error: unknown): string | undefined {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code
    return code ? `${code}: ${error.message}` : error.message
  }
  if (typeof error === 'string') return error
  return undefined
}

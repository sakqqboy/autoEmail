import type { Employee } from '@shared/types'
import type {
  DocumentFile,
  DocumentMatchResult,
  DocumentRow,
  DocumentRowStatus,
  MatchConfidence
} from '@shared/documents'

/**
 * Matching employees to their documents **by name**.
 *
 * This is the dangerous cousin of `core/matching/match.ts`. That one matches on
 * the employee ID, which is a unique token: a file either starts with somebody's
 * ID or it does not, and the only trap is one ID being the prefix of another.
 *
 * Here the file is named after the *person*, and the client's own examples show
 * how little agreement there is about how:
 *
 *     Surasak_nakngam.pdf        first and last, underscored
 *     Surasaknakngam.pdf         first and last, run together
 *     surasak nakngam.pdf        first and last, spaced, lower case
 *     5002_surasak.pdf           the ID and only the first name
 *
 * Names are not unique the way IDs are. Two people called Surasak, or one
 * Surasak and one Surasakul, are ordinary; a file called `surasak.pdf` belongs
 * to neither of them as far as this module is concerned. So the rule is not
 * "find the best match" — it is **"match only when there is exactly one
 * answer, in both directions"**.
 *
 * ── How a pair is scored ──────────────────────────────────────────────────
 *
 * Each (employee, file) pair gets a confidence, highest first:
 *
 *   full     the first and last name are both there, in either order
 *   id       the employee ID is there as a whole token, and one of the names
 *   partial  only one of the names, and no ID
 *
 * ── Why both directions ──────────────────────────────────────────────────
 *
 * A file is attached only when it is the single best file for that employee
 * **and** that employee is the single best owner of the file. Checking one way
 * is not enough, and the failure it misses is the one that matters:
 *
 *   Surasak Nakngam, Surasak Jaidee, and a file `surasak.pdf`
 *
 * Looked at from the file, two people fit equally well and it is obviously
 * unsafe. Looked at from either employee, it is their only candidate and looks
 * decided. So the row is refused as AMBIGUOUS_FILE and a person is asked.
 */

/** Letters and digits only. `Surasak_nakngam` and `surasak nakngam` agree. */
function flatten(value: string): string {
  return value
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * Lower case with every separator collapsed to one space.
 *
 * Kept alongside `flatten` because the two answer different questions. Names
 * are matched by containment, which needs the separators gone — `Surasaknakngam`
 * has none to begin with. An employee ID has to be a *whole token*, which needs
 * them kept: without this, `5002` would be found inside `15002_someone`.
 */
function spaced(value: string): string {
  return value
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Everything about one employee that a file name might carry. */
interface Signature {
  id: string
  first: string
  last: string
  /** First then last, run together. Empty when either name is missing. */
  full: string
  /** Last then first — file names put the surname first often enough. */
  reversed: string
}

function signatureOf(employee: Employee): Signature {
  const id = flatten(employee.employeeId)
  const first = flatten(employee.firstName)
  const last = flatten(employee.lastName)
  const both = first !== '' && last !== ''

  return {
    id,
    first,
    last,
    full: both ? first + last : '',
    reversed: both ? last + first : ''
  }
}

/** What one file name looks like once it has been reduced for comparison. */
interface Reduced {
  file: DocumentFile
  flat: string
  tokens: Set<string>
}

function reduce(file: DocumentFile): Reduced {
  const base = withoutExtension(file.fileName)
  return {
    file,
    flat: flatten(base),
    tokens: new Set(spaced(base).split(' ').filter(Boolean))
  }
}

/** `Surasak_nakngam.pdf` → `Surasak_nakngam`. A name with no dot is kept whole. */
export function withoutExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(0, dot) : fileName
}

/** Ranked, so "better" is a number comparison rather than a special case. */
const RANK: Record<MatchConfidence, number> = { full: 3, id: 2, partial: 1 }

/**
 * How well one file fits one employee, or null when it does not fit at all.
 *
 * A single-word name can never reach `full`: there is no surname to confirm it
 * with, so the strongest it can manage on its own is `partial`, and `partial`
 * only survives when nobody else is a candidate.
 */
function confidenceOf(signature: Signature, reduced: Reduced): MatchConfidence | null {
  const { flat, tokens } = reduced

  if (signature.full !== '' && (flat.includes(signature.full) || flat.includes(signature.reversed))) {
    return 'full'
  }

  const hasName =
    (signature.first !== '' && flat.includes(signature.first)) ||
    (signature.last !== '' && flat.includes(signature.last))

  if (!hasName) return null

  // The ID has to be a token of its own. Inside a longer number it means
  // nothing, and this is exactly where a numeric ID would otherwise go wrong.
  if (signature.id !== '' && tokens.has(signature.id)) return 'id'

  return 'partial'
}

export function matchDocuments(
  employees: readonly Employee[],
  files: readonly DocumentFile[]
): DocumentMatchResult {
  const reduced = files.map(reduce)
  const signatures = employees.map(signatureOf)

  /** `scores[e][f]` — null where the pair does not fit at all. */
  const scores: (MatchConfidence | null)[][] = signatures.map((signature) =>
    reduced.map((file) => confidenceOf(signature, file))
  )

  /**
   * For each file, the employees who fit it best — and only them.
   *
   * Everything hangs off this. A file is looked at from its own side first,
   * and anybody who fits it less well than somebody else stops being a
   * claimant at all. Without that step `Surasak Nakngam` takes
   * `Surasakul_Nakngam.pdf`: he is a weaker claimant than Surasakul, but he is
   * the only claimant *left* once his own list is drawn up, and the row looks
   * decided. The tests caught it; the reasoning above had not.
   */
  const owners = reduced.map((_file, f) => {
    let best = 0
    const employeeIndexes: number[] = []

    for (let e = 0; e < employees.length; e += 1) {
      const confidence = scores[e]?.[f] ?? null
      if (confidence === null) continue
      const rank = RANK[confidence]
      if (rank > best) {
        best = rank
        employeeIndexes.length = 0
      }
      if (rank === best) employeeIndexes.push(e)
    }

    return { best, employeeIndexes }
  })

  const attached = new Set<number>()

  const rows: DocumentRow[] = employees.map((employee, e) => {
    // Only the files this employee is among the best owners of. A file
    // somebody else fits better is not a candidate here at all.
    let best = 0
    const fileIndexes: number[] = []

    for (let f = 0; f < reduced.length; f += 1) {
      const confidence = scores[e]?.[f] ?? null
      if (confidence === null) continue
      if (!owners[f]!.employeeIndexes.includes(e)) continue

      const rank = RANK[confidence]
      if (rank > best) {
        best = rank
        fileIndexes.length = 0
      }
      if (rank === best) fileIndexes.push(f)
    }

    const row = resolve(employee, fileIndexes, owners, employees, scores, e, reduced)
    if (row.status === 'READY') attached.add(fileIndexes[0]!)
    return row
  })

  return {
    rows,
    unmatched: reduced.filter((_r, f) => !attached.has(f)).map((r) => r.file),
    counts: countByStatus(rows),
    totalFiles: files.length
  }
}

function resolve(
  employee: Employee,
  fileIndexes: number[],
  owners: { best: number; employeeIndexes: number[] }[],
  employees: readonly Employee[],
  scores: (MatchConfidence | null)[][],
  e: number,
  reduced: { file: DocumentFile }[]
): DocumentRow {
  const candidates = fileIndexes.map((f) => reduced[f]!.file)
  const base = { employee, candidates } as const

  if (candidates.length === 0) {
    return {
      ...base,
      status: 'MISSING_FILE',
      file: null,
      confidence: null,
      reason: `No file in the folder is named after ${employee.fullName}.`
    }
  }

  if (candidates.length > 1) {
    return {
      ...base,
      status: 'DUPLICATE_FILE',
      file: null,
      confidence: null,
      reason:
        `${candidates.length} files fit ${employee.fullName} equally well. ` +
        `Leave one in the folder and scan again.`
    }
  }

  const f = fileIndexes[0]!
  const owner = owners[f]!

  // The file fits somebody else exactly as well. Neither of them gets it.
  if (owner.employeeIndexes.length > 1) {
    const others = owner.employeeIndexes
      .filter((other) => other !== e)
      .map((other) => employees[other]!.fullName)

    return {
      ...base,
      status: 'AMBIGUOUS_FILE',
      file: null,
      confidence: null,
      reason:
        `“${candidates[0]!.fileName}” fits ${employee.fullName} and ` +
        `${others.join(', ')} equally well. Rename it so it names one person.`
    }
  }

  return { ...base, status: 'READY', file: candidates[0]!, confidence: scores[e]![f]!, reason: '' }
}

function countByStatus(rows: readonly DocumentRow[]): Record<DocumentRowStatus, number> {
  const counts: Record<DocumentRowStatus, number> = {
    READY: 0,
    MISSING_FILE: 0,
    DUPLICATE_FILE: 0,
    AMBIGUOUS_FILE: 0,
    SENT: 0,
    FAILED: 0
  }
  for (const row of rows) counts[row.status] += 1
  return counts
}

/** Only these rows may ever be sent. */
export function sendableDocumentRows(result: DocumentMatchResult): DocumentRow[] {
  return result.rows.filter((row) => row.status === 'READY' && row.file !== null)
}

/**
 * READY rows that matched on a single name and nothing else.
 *
 * They are legitimate — nobody else fits the file — but they rest on less
 * evidence than the others, so the review screen points them out rather than
 * letting them sit in a list of ninety looking identical to the rest.
 */
export function weakMatches(result: DocumentMatchResult): DocumentRow[] {
  return result.rows.filter((row) => row.status === 'READY' && row.confidence === 'partial')
}

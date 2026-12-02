/**
 * Splitting one `Name` column into a first and last name.
 *
 * The brief assumed the list held separate columns. The real file does not: it
 * has a single `Name` such as `" Surasak Nakngam"`, usually with a leading
 * space, and the HR master adds a courtesy title — `"Mr. Surasak Nakngam"`,
 * sometimes glued on as `"Mr.Shuhei Takahashi"`.
 *
 * The split matters because the PDF file name carries the first and last name
 * separately, and matching uses them as a second check on the employee ID.
 */

/**
 * Stripped before splitting. Longest first, so `Mrs` is tried before `Mr`.
 *
 * A title only counts when a dot or a space follows it. Without that guard
 * `Missaka` loses its first four letters and becomes `aka`, and `Drake`
 * becomes `ake` — two real ways to mangle somebody's name.
 */
const TITLES = ['mrs', 'miss', 'prof', 'khun', 'mr', 'ms', 'dr']

const TITLE_PATTERN = new RegExp(`^(?:${TITLES.join('|')})(?:\\.\\s*|\\s+)`, 'i')

export interface SplitName {
  /** The name with title and surrounding space removed. */
  fullName: string
  firstName: string
  /** Everything after the first word. Empty when the name is one word. */
  lastName: string
}

export function splitName(raw: string): SplitName {
  const withoutTitle = collapseSpace(raw).replace(TITLE_PATTERN, '')
  const fullName = collapseSpace(withoutTitle)

  if (fullName === '') return { fullName: '', firstName: '', lastName: '' }

  const words = fullName.split(' ')
  const firstName = words[0] ?? ''

  // Everything after the first word is the surname. `Quazi Ehsan Hossain`
  // becomes Quazi / Ehsan Hossain rather than dropping a word, and
  // `Wipawadee Lar-on` keeps its hyphen intact.
  const lastName = words.slice(1).join(' ')

  return { fullName, firstName, lastName }
}

function collapseSpace(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim()
}

/**
 * The form used for comparison — never for display.
 *
 * NFC matters here: two names that look identical can hold different code
 * points, and without normalising, a correct row would fail its own check.
 */
export function normaliseForComparison(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase()
}

/** Whether two names refer to the same person, ignoring case and spacing. */
export function namesMatch(a: string, b: string): boolean {
  return normaliseForComparison(a) === normaliseForComparison(b)
}

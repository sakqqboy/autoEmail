/**
 * The one-time password a new mailbox is opened with.
 *
 * Sixteen characters from `crypto.randomInt`, which is the CSPRNG — never
 * `Math.random`, whose output is predictable from a handful of earlier values
 * and which has no business anywhere near a credential.
 *
 * ── Why characters are left out ───────────────────────────────────────────
 *
 * `0/O` and `1/l/I` are removed from the alphabet. This password is read off a
 * screen and typed into a mail client by somebody who has never seen it before,
 * often from a printed handover sheet, and "was that a one or an ell" is the
 * failure this program exists to stop producing. The cost is about a third of a
 * bit per character; sixteen characters from the 79 that are left is roughly
 * 100 bits of entropy, which is far past anything a mail server will be brute
 * forced through.
 *
 * ── Why the four groups are placed and then shuffled ──────────────────────
 *
 * The vendor requires a lower case letter, an upper case letter, a digit and a
 * symbol. Generating at random and retrying until all four appear is the usual
 * trick and it is fine; taking one of each *first* and shuffling the whole
 * string with Fisher–Yates is the same distribution without a loop that can, in
 * principle, run for a long time. The shuffle is the important half — a
 * password whose first four characters are always lower/upper/digit/symbol is a
 * pattern an attacker gets for free.
 *
 * Nothing here stores anything. The provisioning service controls handover
 * and encrypted retention for associated IT computer requests.
 */
import { randomInt } from 'node:crypto'

/** `O` and `0`, `I`, `l` and `1` are left out — see the note above. */
const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const DIGIT = '23456789'
/** Punctuation a Thai or US keyboard both have, and a mail client will not eat. */
const SYMBOL = '!@#$%^&*?-_=+'

const ALPHABET = LOWER + UPPER + DIGIT + SYMBOL

export const PASSWORD_LENGTH = 16

/** The groups the vendor requires, in the order this file writes them down. */
export const PASSWORD_GROUPS: readonly { name: string; characters: string }[] = [
  { name: 'lower case', characters: LOWER },
  { name: 'upper case', characters: UPPER },
  { name: 'digit', characters: DIGIT },
  { name: 'symbol', characters: SYMBOL }
]

/**
 * A password for one mailbox. Different every time, including for two people
 * created in the same run — a batch that shares a password is a batch where
 * everybody can read everybody's mail until they all change it.
 */
export function generatePassword(length = PASSWORD_LENGTH): string {
  if (length < PASSWORD_GROUPS.length) {
    throw new Error(`a password must be at least ${PASSWORD_GROUPS.length} characters to hold one of each group`)
  }
  const characters = PASSWORD_GROUPS.map((group) => pick(group.characters))
  while (characters.length < length) characters.push(pick(ALPHABET))
  return shuffle(characters).join('')
}

/**
 * Whether a password satisfies the policy. Exported for the tests and for the
 * day a password arrives from somewhere other than `generatePassword` — the
 * vendor's own refusal message is not specific enough to act on.
 */
export function meetsPolicy(password: string): boolean {
  return (
    password.length >= PASSWORD_LENGTH &&
    PASSWORD_GROUPS.every((group) => [...password].some((character) => group.characters.includes(character))) &&
    [...password].every((character) => ALPHABET.includes(character))
  )
}

function pick(from: string): string {
  return from[randomInt(from.length)]!
}

/** Fisher–Yates, with the CSPRNG rather than `Math.random`. */
function shuffle(values: string[]): string[] {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1)
    ;[values[index], values[other]] = [values[other]!, values[index]!]
  }
  return values
}

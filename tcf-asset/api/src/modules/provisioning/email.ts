/**
 * What counts as an address this company may open a mailbox for.
 *
 * Three separate questions, kept apart because they fail differently:
 *
 *  1. **Is it on our domain?** The allowlist. A mailbox on somebody else's
 *     domain is not ours to create and the vendor would refuse it anyway, but
 *     a typed `@tokyoconsultingfirm.com` — the group's domain, one word short
 *     of ours — would be refused by the vendor with a message nobody can act
 *     on. It is refused here with the domain spelled out.
 *  2. **Is the local part usable?** Letters, digits, dot, hyphen, underscore.
 *     No leading, trailing or doubled dot. This is narrower than RFC 5322 on
 *     purpose: the RFC permits `"a b"@example.com`, no mail client in this
 *     office will handle it, and HR is naming a person, not exercising a
 *     grammar.
 *  3. **Is it already taken?** Not answerable here — it is a question for the
 *     request (the same address twice) and for the vendor's own list. The
 *     preview asks both; this file only says whether the text is an address.
 *
 * ── Case ─────────────────────────────────────────────────────────────────
 *
 * The local part is kept exactly as HR typed it: `S.Marisa`, not `s.marisa`.
 * That capital is what appears in the company address book and on the person's
 * business card, and lower-casing it "to normalise" would quietly change what
 * HR asked for. The domain *is* lower-cased, because a domain is defined to be
 * case-insensitive and `@Tokyoconsultingfirmthailand.com` is a typing accident
 * rather than a decision.
 *
 * Comparison is a separate matter: two addresses that differ only in case are
 * the same mailbox, and `sameAddress` is the only thing that may decide it.
 *
 * ── The copy in the app ──────────────────────────────────────────────────
 *
 * `app/src/shared/provisioning.ts` has these rules again so the form can mark
 * a bad address as it is typed rather than after a round trip. This file is
 * the one that decides; `app/tests/provisioning.test.ts` reads both and fails
 * if they drift, the same arrangement as the rank ladder in `auth/rank.ts`.
 */

/** The only domain this server will open a mailbox on. Configurable; this is the default. */
export const DEFAULT_EMAIL_DOMAIN = 'tokyoconsultingfirmthailand.com'

const LOCAL_PART = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/

export interface AddressProblem {
  /** A sentence the operator can act on, in the words the screen shows. */
  message: string
}

/**
 * Trim, drop stray spaces, lower-case the domain. Returns the text unchanged
 * where it is not shaped like an address at all — `validateAddress` is what
 * says so, and a normalizer that "fixes" nonsense hides the mistake.
 */
export function normalizeAddress(input: string): string {
  const text = input.trim().replace(/\s+/g, '')
  const at = text.lastIndexOf('@')
  if (at < 1) return text
  return `${text.slice(0, at)}@${text.slice(at + 1).toLowerCase()}`
}

/** Whether two addresses name the same mailbox. Case-insensitive, both parts. */
export function sameAddress(a: string, b: string): boolean {
  return normalizeAddress(a).toLowerCase() === normalizeAddress(b).toLowerCase()
}

/** Everything wrong with an address, in the order a person would notice it. */
export function validateAddress(input: string, domain = DEFAULT_EMAIL_DOMAIN): AddressProblem[] {
  const address = normalizeAddress(input)
  if (address === '') return [{ message: 'Type the email address to create.' }]

  const at = address.lastIndexOf('@')
  if (at < 0) return [{ message: `An address needs the domain: name@${domain}` }]

  const local = address.slice(0, at)
  const host = address.slice(at + 1)
  const problems: AddressProblem[] = []

  if (host !== domain.toLowerCase()) {
    problems.push({ message: `Mailboxes can only be created on @${domain}.` })
  }
  if (local.length === 0) {
    problems.push({ message: 'There is nothing before the @.' })
  } else if (local.length > 64) {
    problems.push({ message: 'The part before the @ is longer than 64 characters.' })
  } else if (!LOCAL_PART.test(local)) {
    problems.push({
      message:
        'The part before the @ can use letters, digits, a dot, a hyphen and an underscore, and must start and end with a letter or digit.'
    })
  } else if (local.includes('..')) {
    problems.push({ message: 'The part before the @ has two dots together.' })
  }
  if (address.length > 254) {
    problems.push({ message: 'The address is longer than 254 characters.' })
  }
  return problems
}

export function isValidAddress(input: string, domain = DEFAULT_EMAIL_DOMAIN): boolean {
  return validateAddress(input, domain).length === 0
}

/**
 * The address this company would ordinarily give somebody, offered to HR as a
 * starting point and never applied on their behalf.
 *
 * The convention is the surname's initial, a dot, then the given name:
 * `Marisa Samakkasettakorn` → `S.Marisa@…`. It is read off the addresses the
 * company already has rather than written down anywhere, which is exactly why
 * this suggests and does not decide — HR owns the convention, including the
 * exceptions to it, and a program that silently renamed somebody's mailbox
 * because two people share a given name would be wrong in a way nobody would
 * notice until the mail bounced.
 *
 * Returns an empty string where there is not enough of a name to work with,
 * which the form reads as "no suggestion" and leaves the field alone.
 */
export function suggestAddress(displayName: string, domain = DEFAULT_EMAIL_DOMAIN): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[^A-Za-z0-9-]/g, ''))
    .filter(Boolean)
  if (parts.length < 2) return ''
  const given = parts[0]!
  const surname = parts[parts.length - 1]!
  const local = `${surname[0]!.toUpperCase()}.${given[0]!.toUpperCase()}${given.slice(1)}`
  const suggested = `${local}@${domain}`
  return isValidAddress(suggested, domain) ? suggested : ''
}

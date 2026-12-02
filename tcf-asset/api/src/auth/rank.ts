/**
 * The corporate ladder, and the one thing this server does with it.
 *
 * `users.tcg_role` is what TCG Workspace calls a person's level — "Senior",
 * "Assistant Senior", "Manager". It is *not* a role in this system: the roles
 * in `permissions.ts` say what somebody may do with stock, and they are
 * granted here by an administrator. This is the rank they hold in the company,
 * it arrives from the directory, and nobody here can change it.
 *
 * It is used for exactly one rule, the customer's: **only Assistant Senior and
 * above may post an announcement.** That is why this is a small file with one
 * ladder in it rather than a general "seniority" concept — the moment a second
 * rule needs a rank, the two should be written down together and named.
 *
 * ── The numbers ───────────────────────────────────────────────────────────
 *
 * They are the `rank_order` column of TCF Connect's own `positions` table, seeded
 * in `app/src/main/database/migrations.ts`. The two lists are copies of one
 * another and `app/tests/announcements.test.ts` is what stops them drifting —
 * same arrangement as the stores contract in `app/src/shared/asset.ts`, and
 * for the same reason: `app/` is packaged alone and cannot import from here.
 *
 * ── Why an unknown rank may not post ──────────────────────────────────────
 *
 * `tcg_role` is free text from somebody else's system. A rank this file does
 * not recognise scores zero and is refused, rather than being waved through on
 * the grounds that it might be senior. A refusal is a sentence the person can
 * act on; a wrongly-allowed announcement has already gone to everybody.
 */

/** Rank by normalised name. Higher is more senior. */
export const RANKS: Readonly<Record<string, number>> = {
  'group head': 100,
  manager: 90,
  'assistant manager': 80,
  senior: 60,
  'assistant senior': 50,
  junior: 40,
  staff: 30
}

/** The rank the customer set as the floor for announcing. */
export const ANNOUNCE_RANK = RANKS['assistant senior']!

/**
 * Free text from the directory to something comparable.
 *
 * Case and punctuation vary — "Assistant Senior", "ASSISTANT_SENIOR" and
 * "assistant-senior" are one rank, and the code column in TCF Connect's own
 * table uses the underscored form. Anything unrecognised is 0.
 */
export function rankOf(tcgRole: string | null | undefined): number {
  if (!tcgRole) return 0
  const normalized = tcgRole.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return RANKS[normalized] ?? 0
}

/** Whether this rank may post an announcement. */
export function mayAnnounce(tcgRole: string | null | undefined): boolean {
  return rankOf(tcgRole) >= ANNOUNCE_RANK
}

import type { DepartmentId } from './departments'

/**
 * The announcement contract, and the one rule the screens need to know.
 *
 * Announcements live on the TCF ASSET server — `modules/announcement/` there —
 * because an announcement that never leaves the machine that posted it is not
 * an announcement. TCF Connect reaches them through the same authenticated
 * client as the stores, so they arrive over the connection the operator has
 * already signed in on.
 *
 * ── Why the ladder is written out again here ──────────────────────────────
 *
 * `RANKS` below is a copy of `src/auth/rank.ts` on the server, which is itself
 * the `rank_order` column of the `positions` table seeded in
 * `main/database/migrations.ts`. Three copies of one ladder is not an accident:
 *
 *  - The **server** must have it, because it is the only copy anybody cannot
 *    edit. It is what actually refuses the announcement.
 *  - The **app** must have it, because a compose box offered to somebody who
 *    will then be refused is a worse screen than one that explains up front.
 *  - The **database** has it because it is directory data, synced from TCG.
 *
 * `app/` is packaged on its own and cannot import from `tcf-asset/`, so the
 * copy is the only option — the same arrangement as the stores contract in
 * `shared/asset.ts`. `tests/announcements.test.ts` reads the server's file when
 * it is there and fails if the two ladders have drifted apart; where the
 * sibling folder is missing it skips, because the build must not need it.
 *
 * ── What the client does and does not decide ──────────────────────────────
 *
 * `canAnnounce` draws the screen. It never authorises anything: the server
 * checks the rank again on every post, and the answer it gives is the one that
 * counts. The same is true of `mayPost` on the list below — it is the server
 * telling the screen what to draw, not the screen deciding.
 */

/** Rank by normalised name — see `src/auth/rank.ts` in tcf-asset. */
export const RANKS: Readonly<Record<string, number>> = {
  'group head': 100,
  manager: 90,
  'assistant manager': 80,
  senior: 60,
  'assistant senior': 50,
  junior: 40,
  staff: 30
}

/** The rank the customer set as the floor for announcing: Assistant Senior. */
export const ANNOUNCE_RANK = RANKS['assistant senior']!

/**
 * A free-text level from the directory to something comparable.
 *
 * "Assistant Senior", "ASSISTANT_SENIOR" and "assistant-senior" are one rank.
 * Anything unrecognised is 0 and may not announce — see the server's note on
 * why an unknown rank is refused rather than given the benefit of the doubt.
 */
export function rankOf(level: string | null | undefined): number {
  if (!level) return 0
  const normalized = level.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  return RANKS[normalized] ?? 0
}

export function canAnnounce(level: string | null | undefined): boolean {
  return rankOf(level) >= ANNOUNCE_RANK
}

/** One announcement as the server hands it over. */
export interface Announcement {
  id: number
  title: string
  body: string
  /** ISO-8601, UTC, as the server formats every timestamp. */
  postedAt: string
  startsAt: string
  endsAt: string
  allDepartments: boolean
  /** The department it went out from. */
  fromDepartment: DepartmentId
  fromDepartmentName: string
  postedByName: string
  postedByEmployeeCode: string | null
  /** The departments it was addressed to. */
  audience: DepartmentId[]
  /** Whether the signed-in person posted it. */
  mine: boolean
}

/** `GET /announcements/posted-by/{department}` — one department's own page. */
export interface AnnouncementBoard {
  /**
   * Whether to offer the compose box. The server's answer, not the screen's:
   * it is true only for somebody senior enough *and* in this department.
   */
  mayPost: boolean
  /**
   * The level the directory records for the signed-in person — "Senior",
   * "Assistant Senior", or null when TCG has not given them one.
   *
   * It is here so a refusal can name it, and it is sent by the server rather
   * than read off the sign-in because the two are not the same thing: the
   * profile's `position` is a job title and may read "Senior Accountant",
   * which is not a rank. `rankOf` may only ever be given this.
   */
  yourLevel: string | null
  announcements: Announcement[]
}

/** `POST /announcements` — what the compose box sends. */
export interface NewAnnouncement {
  sourceDepartment?: DepartmentId
  title: string
  body: string
  audience: DepartmentId[]
  allDepartments: boolean
  startsAt: string
  endsAt: string
}

export const ANNOUNCEMENT_TITLE_MAX = 200
export const ANNOUNCEMENT_BODY_MAX = 8000

export const announcementPaths = {
  postedBy: (department: DepartmentId): string => `/announcements/posted-by/${department}`,
  forMe: '/announcements/for-me',
  post: '/announcements'
} as const

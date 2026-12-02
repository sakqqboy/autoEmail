import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ANNOUNCE_RANK,
  RANKS,
  announcementPaths,
  canAnnounce,
  rankOf
} from '../src/shared/announcements'
import { DEPARTMENTS } from '../src/shared/departments'

/**
 * The rule the customer set: only Assistant Senior and above may announce.
 *
 * The server is what enforces it. These check the copy the app carries — which
 * decides what the screen says, and which would be a lie the moment the two
 * ladders disagree.
 */
describe('who may announce', () => {
  it('lets Assistant Senior and above post, and nobody below', () => {
    for (const level of ['Group Head', 'Manager', 'Assistant Manager', 'Senior', 'Assistant Senior']) {
      expect(canAnnounce(level), level).toBe(true)
    }
    for (const level of ['Junior', 'Staff']) {
      expect(canAnnounce(level), level).toBe(false)
    }
  })

  it('reads one rank however the directory spells it', () => {
    for (const spelling of ['Assistant Senior', 'ASSISTANT_SENIOR', 'assistant-senior', '  assistant   senior  ']) {
      expect(rankOf(spelling), spelling).toBe(ANNOUNCE_RANK)
    }
  })

  it('refuses a level it does not recognise rather than guessing', () => {
    for (const unknown of [null, undefined, '', '   ', 'Chief Everything Officer', 'Senior-ish']) {
      expect(rankOf(unknown), String(unknown)).toBe(0)
      expect(canAnnounce(unknown), String(unknown)).toBe(false)
    }
  })

  it('never lets a job title stand in for a rank', () => {
    // `signedInProfile.position` can be any of these, which is exactly why the
    // server sends `yourLevel` separately and this is the only thing fed to
    // `rankOf`. If one of them ever scored, the screen would offer a compose
    // box the server then refused.
    for (const title of ['Senior Accountant', 'Assistant Senior Engineer', 'Senior Manager, Tax']) {
      expect(canAnnounce(title), title).toBe(false)
    }
  })
})

describe('the announcement paths', () => {
  it('names a department by the id the portal uses', () => {
    for (const department of DEPARTMENTS) {
      expect(announcementPaths.postedBy(department.id)).toBe(`/announcements/posted-by/${department.id}`)
    }
  })

  /**
   * `main/api/tcf-asset.ts` refuses anything not on its list before it reaches
   * the network. A path this file builds that the allowlist does not match is a
   * call that fails in the running application and nowhere else.
   */
  it('builds only paths the main process is allowed to send', () => {
    const allowed = [
      /^\/announcements\/(?:for-me|posted-by\/[a-z-]+)$/,
      /^\/announcements$/
    ]
    const paths = [
      ...DEPARTMENTS.map((department) => announcementPaths.postedBy(department.id)),
      announcementPaths.forMe,
      announcementPaths.post
    ]
    for (const path of paths) {
      expect(allowed.some((pattern) => pattern.test(path)), path).toBe(true)
    }
  })
})

/**
 * The ladder is written down three times — here, on the server, and in the
 * app's own SQLite seed — and a copy is a thing that drifts.
 *
 * Both files are read where they are, and both checks skip rather than fail
 * when the file is missing: `app/` is packaged on its own and its build must
 * not depend on a sibling folder being there. Read with regular expressions so
 * the app takes no parser dependency for a test — both are plain lists.
 */
const SERVER_RANKS = join(__dirname, '..', '..', 'tcf-asset', 'api', 'src', 'auth', 'rank.ts')
const serverSource = existsSync(SERVER_RANKS) ? readFileSync(SERVER_RANKS, 'utf8').replace(/\r\n/g, '\n') : null

describe.skipIf(!serverSource)('the ladder the server enforces', () => {
  it('is the same ladder, rank for rank', () => {
    const block = /export const RANKS: Readonly<Record<string, number>> = \{\n([^}]+)\}/.exec(serverSource!)
    expect(block, 'RANKS not found in the server’s rank.ts').not.toBeNull()
    const theirs = Object.fromEntries(
      [...block![1]!.matchAll(/^\s*'?([a-z ]+?)'?:\s*(\d+),?$/gm)].map(([, name, rank]) => [name, Number(rank)])
    )
    expect(theirs).toEqual(RANKS)
  })

  it('draws the line at the same rank', () => {
    expect(serverSource).toContain("export const ANNOUNCE_RANK = RANKS['assistant senior']!")
    expect(ANNOUNCE_RANK).toBe(RANKS['assistant senior'])
  })
})

const SEED = join(__dirname, '..', 'src', 'main', 'database', 'migrations.ts')
const seedSource = existsSync(SEED) ? readFileSync(SEED, 'utf8').replace(/\r\n/g, '\n') : null

describe.skipIf(!seedSource)('the ladder the directory is seeded with', () => {
  it('gives every rank the same number the rule uses', () => {
    const rows = [...seedSource!.matchAll(/\('position_[a-z_]+', '[A-Z_]+', '([A-Za-z ]+)', (\d+), [01]\)/g)]
    expect(rows.length, 'positions seed not found in migrations.ts').toBeGreaterThan(0)
    const seeded = Object.fromEntries(rows.map(([, name, rank]) => [name.toLowerCase(), Number(rank)]))
    expect(seeded).toEqual(RANKS)
  })
})

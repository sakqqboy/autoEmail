import type { DepartmentId } from '@shared/departments'

/**
 * The handoff that carries a department badge across the route change.
 *
 * Opening a department is one continuous movement made by two screens that are
 * never mounted at the same time: `HomeScreen` slides the other departments off
 * and blows the chosen badge up to the middle of the window, then the route
 * flips and `DepartmentScreen` catches the same badge and settles it into its
 * heading. For the join to be invisible, the second screen has to know exactly
 * where the first one left the picture — hence this.
 *
 * Deliberately not a zustand store, unlike everything else in `state/`. A store
 * exists to make components re-render when something changes; this value is
 * read exactly once, inside a layout effect, before the browser has painted the
 * new screen. Publishing it through a store would schedule a render for a
 * number that is already stale by the time that render ran, and would tempt the
 * next person to read it during a render, which is precisely when it is a lie.
 *
 * A throw expires rather than being cleared when it is read, and that is not
 * laziness. `<StrictMode>` mounts every component twice in development, so a
 * read that consumed the value would arm the transition for a mount React is
 * about to throw away and leave nothing for the one that keeps — the animation
 * would work in the packaged application and be missing in `npm run dev`,
 * which is the worst way round for a thing that can only be judged by looking
 * at it. An expiry is idempotent: both mounts see the same throw, and the one
 * that survives runs it.
 *
 * `LIFETIME` is the whole point of the expiry. Reaching a department any other
 * way — the tool's back button, a reload — happens far outside it, finds
 * nothing, and the page simply appears. Which is correct rather than a
 * fallback: nothing was thrown, so there is nothing to catch.
 */
export interface BadgeHandoff {
  department: DepartmentId
  /** Where the badge was left, in viewport coordinates. */
  left: number
  top: number
  size: number
}

/**
 * How long a throw stays catchable. Long enough to cover the route change and
 * a development double-mount, far too short to be waiting there when somebody
 * walks back to the same department a moment later.
 */
const LIFETIME = 400

let pending: (BadgeHandoff & { thrownAt: number }) | null = null

export function throwBadge(handoff: BadgeHandoff): void {
  pending = { ...handoff, thrownAt: Date.now() }
}

export function catchBadge(department: DepartmentId): BadgeHandoff | null {
  if (!pending) return null
  if (Date.now() - pending.thrownAt > LIFETIME) {
    pending = null
    return null
  }
  return pending.department === department ? pending : null
}

import type { DepartmentId } from './departments'

/**
 * The line the workspace screen opens with, one per sign-in.
 *
 * ── Why it is seeded rather than drawn ────────────────────────────────────
 *
 * The customer asked for a random message that changes when somebody signs in
 * again. `Math.random()` cannot do that on its own: this screen is unmounted
 * and remounted every time the operator looks at the Departments tab and comes
 * back, so a fresh draw would change the line several times an hour and never
 * settle. Seeding on the session's `signedInAt` instead makes the choice a
 * function of the sign-in — stable for as long as that session lasts, and
 * different the next time, which is exactly what was asked for.
 *
 * ── Why the department is usually chosen too ──────────────────────────────
 *
 * The messages are grouped by department, so the natural thing would be to
 * show the operator their own. The session cannot reliably say which that is:
 * `user.role` is an *access* role — the values the API issues are Management,
 * HR, Super Admin, Admin, Admin/HR and Staff — and `user.designation` is a free
 * text job title. Only a session that names a department outright is trusted
 * here; everything else takes a line from the whole set rather than guess a
 * team from "Senior Accountant" and get it wrong in front of the person.
 *
 * `department` on the result is what was actually used, so the screen can say
 * which team the line belongs to instead of leaving it floating.
 */

export const ENCOURAGEMENTS: Record<DepartmentId, readonly string[]> = {
  accounting: [
    'Every detail counts. Every effort matters.',
    'Turn numbers into meaningful decisions.',
    'Your accuracy builds lasting trust.',
    'Behind every balance is your dedication.',
    'Small checks make a big difference.',
    'Bring clarity to every number.',
    'Your precision powers our progress.',
    'Make every number tell its story.',
    'Build confidence, one report at a time.',
    "Today's accuracy supports tomorrow's success."
  ],
  audit: [
    'Let evidence guide each conclusion.',
    'Every careful check builds confidence.',
    'Bring clarity to the details.',
    'Your questions help strengthen the work.',
    'Follow the facts with care.',
    'Turn findings into useful improvements.',
    'Protect trust through accurate reporting.',
    'A clear record makes a stronger review.',
    'Your diligence makes a difference.',
    'Build assurance, one check at a time.'
  ],
  hr: [
    'Help people grow. Watch teams thrive.',
    'Every great workplace starts with care.',
    'See the potential in every person.',
    'Your support brings out their best.',
    'Build trust. Inspire growth.',
    'Make every voice feel valued.',
    'Connect people with possibilities.',
    'Small acts of care create belonging.',
    'Empower people to move forward.',
    'Stronger teams begin with human connections.'
  ],
  it: [
    'Solve today. Build for tomorrow.',
    'Turn everyday challenges into smarter solutions.',
    'Your ideas make work flow.',
    'Every fix helps someone move forward.',
    'Build tools that give people time.',
    'Simplify the work. Amplify the impact.',
    'Keep systems running and people progressing.',
    'Great technology starts with understanding people.',
    'Automate the routine. Unlock the possibilities.',
    'Connect systems. Empower everyone.'
  ],
  legal: [
    'Bring clarity to every decision.',
    'Your judgment helps us move confidently.',
    'Protect trust through thoughtful action.',
    'Every careful word makes a difference.',
    'Turn complexity into clear guidance.',
    'Strong principles build lasting partnerships.',
    "Your diligence protects tomorrow's possibilities.",
    'Guide each step with integrity.',
    'Clear agreements create stronger connections.',
    'Help good ideas stand on solid ground.'
  ],
  ma: [
    'Find potential. Create shared value.',
    'Bring businesses together. Build something greater.',
    'See possibilities beyond the deal.',
    'Every connection can open a new future.',
    'Turn strategic vision into shared success.',
    'Build partnerships that move businesses forward.',
    'Look deeper. Discover lasting value.',
    'Great deals begin with genuine understanding.',
    'Connect strengths. Create new possibilities.',
    'Shape tomorrow through thoughtful decisions.'
  ]
}

export interface Encouragement {
  /** The team the line belongs to — the one asked for, or the one drawn. */
  department: DepartmentId
  message: string
}

/** Every line, flattened, in the order the departments are declared above. */
const ALL: readonly Encouragement[] = Object.entries(ENCOURAGEMENTS).flatMap(
  ([department, messages]) =>
    messages.map((message) => ({ department: department as DepartmentId, message }))
)

/**
 * FNV-1a. Any stable hash would do; this one is four lines and spreads a run of
 * ISO timestamps — which differ only in their last few digits — across the
 * whole range, which a sum of character codes does not.
 */
function hash(seed: string): number {
  let value = 2166136261
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

export function encouragementFor(seed: string, department: DepartmentId | null): Encouragement {
  if (department) {
    const messages = ENCOURAGEMENTS[department]
    return { department, message: messages[hash(seed) % messages.length]! }
  }
  return ALL[hash(seed) % ALL.length]!
}

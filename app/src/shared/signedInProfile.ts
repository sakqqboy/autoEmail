import type { AuthUser } from './auth'
import { DEPARTMENTS, type DepartmentId } from './departments'
import { departmentFromName } from './departmentContacts'
import type { OrganizationUnit, StoredEmployee } from './organization'

/**
 * Who is signed in, as the home screen says it.
 *
 * Every field except the name is allowed to be missing, and a missing field is
 * left out rather than filled in. That is the whole point of this module: the
 * sign-in response carries a name, a job title and a system role, and it does
 * **not** carry a department or a team. Those live in the synced employee
 * directory, which may not have been synced on this machine at all.
 *
 * So the rule is: say what is known, and say nothing where it is not. Putting
 * a guessed department under somebody's name is worse than leaving the line
 * short — they know which department they are in, and a wrong one there makes
 * the whole screen untrustworthy.
 */
export interface SignedInProfile {
  name: string
  position: string | null
  department: string | null
  team: string | null
  company: string | null
  /**
   * Which of the five portal departments `department` is, when it is one.
   * Picks the slogan and the short name; null for a department the portal
   * does not have, which is allowed — the name is still shown as it is.
   */
  departmentId: DepartmentId | null
}

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The directory row for this sign-in, or undefined.
 *
 * The source ID is stable even if an employee code is changed or reused.
 * Code and email fallbacks must each identify exactly one person.
 */
export function findSignedInEmployee(
  user: AuthUser,
  employees: readonly StoredEmployee[]
): StoredEmployee | undefined {
  const code = clean(user.employeeId)?.toLowerCase()
  const email = clean(user.email)?.toLowerCase()
  const exact = employees.find(row => row.externalId === user.id)
  if (exact) return exact
  const byCode = code ? employees.filter(row => clean(row.employeeCode)?.toLowerCase() === code) : []
  if (byCode.length === 1) return byCode[0]
  const byEmail = email ? employees.filter(row => clean(row.email)?.toLowerCase() === email) : []
  return byEmail.length === 1 ? byEmail[0] : undefined
}

/**
 * Walks up from the unit a person is assigned to, collecting the first team and
 * the first department above them.
 *
 * Assignment can land on either: a small company puts people straight into a
 * department, a larger one into a team inside it. Walking rather than reading
 * one field is what makes both work, and it is the same walk `departmentContacts`
 * makes — `seen` is there for the same reason, because a cycle in the unit tree
 * would otherwise hang the home screen.
 */
function unitChain(
  unitId: string | null,
  units: readonly OrganizationUnit[]
): { department: string | null; team: string | null; company: string | null } {
  const byId = new Map(units.map((unit) => [unit.id, unit]))
  const seen = new Set<string>()
  let unit = unitId ? byId.get(unitId) : undefined
  let team: string | null = null
  let department: string | null = null
  let company: string | null = null
  while (unit && !seen.has(unit.id)) {
    seen.add(unit.id)
    if ((unit.kind === 'TEAM' || unit.type === 'TEAM') && team === null) team = clean(unit.name)
    if ((unit.kind === 'UNIT' || unit.type === 'DEPARTMENT') && department === null) department = clean(unit.name)
    if ((unit.kind === 'ENTITY' || unit.type === 'COMPANY') && company === null) company = clean(unit.name)
    unit = unit.parentId ? byId.get(unit.parentId) : undefined
  }
  return { department, team, company }
}

/**
 * Only an explicit session department can supplement the directory. An access
 * role or a legacy designation is not evidence of department membership.
 */
function departmentFromSession(user: AuthUser): string | null {
  return clean(user.department)
}

export function signedInProfile(
  user: AuthUser,
  employees: readonly StoredEmployee[] = [],
  units: readonly OrganizationUnit[] = []
): SignedInProfile {
  const employee = findSignedInEmployee(user, employees)
  const chain = employee
    ? unitChain(employee.organizationUnitId, units)
    : { department: null, team: null, company: null }
  // The unit tree first, then the department the API sent with the employee,
  // then the explicit session department. Never infer one from an access role.
  const department = chain.department ?? clean(employee?.externalDepartment) ?? departmentFromSession(user)

  return {
    name: clean(employee?.fullName) ?? clean(user.name) ?? '',
    position: employee ? clean(employee.positionName) ?? clean(employee.externalPosition) : clean(user.position),
    department,
    team: chain.team,
    // Only the unit tree names a company. The sign-in carries an entity id
    // and no name, and printing the id would be worse than printing nothing.
    company: chain.company,
    departmentId: departmentFromName(department) ?? departmentFromName(employee?.externalDepartment) ?? departmentFromName(user.department)
  }
}

/** Leading Thai vowels are written before the consonant they follow in speech. */
const THAI_LEADING_VOWEL = /^[เ-ไ]/

function initial(word: string): string {
  const letters = Array.from(word.replace(THAI_LEADING_VOWEL, ''))
  return letters[0] ?? ''
}

/**
 * Two letters for the avatar: the first of the first name and the first of the
 * last. A Thai word can begin with a vowel that is written first but read
 * second (เ แ โ ใ ไ), and "เ" is nobody's initial, so that is skipped.
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const first = initial(words[0]!)
  const last = words.length > 1 ? initial(words[words.length - 1]!) : ''
  return (first + last).toLocaleUpperCase() || '?'
}

/**
 * The short name for the facts row — "IT" rather than "Information
 * Technology" — when the department is one the portal knows; otherwise the
 * name as the directory has it.
 */
export function departmentShortName(profile: SignedInProfile): string | null {
  if (!profile.department) return null
  if (!profile.departmentId) return profile.department
  const known = DEPARTMENTS.find((department) => department.id === profile.departmentId)
  if (!known) return profile.department
  return known.id === 'ma' ? 'M&A' : known.name
}

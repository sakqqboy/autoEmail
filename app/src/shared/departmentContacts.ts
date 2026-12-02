import type { DepartmentId } from './departments'
import type { OrganizationUnit, StoredEmployee } from './organization'

const names: Record<DepartmentId, readonly string[]> = {
  accounting: ['accounting', 'account', 'accounts', 'finance', 'accounting and finance'],
  audit: ['audit', 'financial audit'],
  hr: ['hr', 'human resources', 'human resource', 'human resource management', 'human resources management'],
  it: ['it', 'information technology'],
  legal: ['legal', 'law'],
  ma: ['ma', 'm a', 'mergers and acquisitions', 'merger and acquisition', 'm and a']
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(department|division|dept)\b/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * The department a free-text name belongs to, or null when it names none.
 *
 * Exact match on the normalised name — the same test `departmentContacts` makes
 * of an organization unit. Deliberately not a substring search: a job title
 * like "Senior Accountant" or "HR Systems Analyst" is *evidence* of a team, not
 * a statement of one, and guessing from it puts the wrong team's name in front
 * of the person who knows better.
 */
export function departmentFromName(value: string | null | undefined): DepartmentId | null {
  if (!value) return null
  const normalized = normalize(value)
  const found = (Object.keys(names) as DepartmentId[]).find((department) =>
    names[department].includes(normalized)
  )
  return found ?? null
}

/** Match department names exactly, including the ancestors of assigned teams. */
export function departmentContacts(
  department: DepartmentId,
  employees: readonly StoredEmployee[],
  units: readonly OrganizationUnit[]
): StoredEmployee[] {
  const byId = new Map(units.map((unit) => [unit.id, unit]))
  const matches = (value: string | null): boolean => value !== null && names[department].includes(normalize(value))
  return employees.filter((employee) => {
    if (!employee.isActive) return false
    let unit = employee.organizationUnitId ? byId.get(employee.organizationUnitId) : undefined
    const seen = new Set<string>()
    while (unit && !seen.has(unit.id)) {
      seen.add(unit.id)
      if (unit.type === 'DEPARTMENT') return matches(unit.name) || matches(unit.code)
      unit = unit.parentId ? byId.get(unit.parentId) : undefined
    }
    if (employee.organizationUnitType === 'DEPARTMENT') return matches(employee.organizationUnitName)
    return matches(employee.externalDepartment)
  }).sort((left, right) => left.fullName.localeCompare(right.fullName))
}

import { describe, expect, it } from 'vitest'
import { departmentContacts, departmentFromName } from '../src/shared/departmentContacts'
import type { OrganizationUnit, StoredEmployee } from '../src/shared/organization'

const person = (overrides: Partial<StoredEmployee>): StoredEmployee => ({
  id: 'employee', fullName: 'Test Employee', isActive: true,
  organizationUnitId: null, organizationUnitType: null, externalDepartment: null,
  ...overrides
} as StoredEmployee)
const units = [
  { id: 'hr', type: 'DEPARTMENT', name: 'Human Resources', code: 'HR', parentId: null },
  { id: 'team', type: 'TEAM', name: 'Operations', code: 'OPS', parentId: 'hr' },
  { id: 'it', type: 'DEPARTMENT', name: 'Information Technology', code: 'IT', parentId: null }
] as OrganizationUnit[]

describe('department contacts', () => {
  it('maps Audit and Financial Audit to the same department without guessing job titles', () => {
    for (const label of ['Audit', 'Audit Department', 'Financial Audit', 'Financial Audit Department']) {
      expect(departmentFromName(label)).toBe('audit')
      const employee=person({externalDepartment:label})
      expect(departmentContacts('audit',[employee],[])).toEqual([employee])
    }
    expect(departmentFromName('Audit Manager')).toBeNull()
  })
  it('finds employees assigned to teams within a department', () => {
    const employee = person({ organizationUnitId: 'team' })
    expect(departmentContacts('hr', [employee], units)).toEqual([employee])
  })
  it('uses the current assignment instead of a stale external department', () => {
    const employee = person({ organizationUnitId: 'it', externalDepartment: 'HR' })
    expect(departmentContacts('hr', [employee], units)).toEqual([])
    expect(departmentContacts('it', [employee], units)).toEqual([employee])
  })
  it('does not match IT inside an unrelated department name or include inactive staff', () => {
    expect(departmentContacts('it', [person({ externalDepartment: 'Audit' }),
      person({ externalDepartment: 'IT', isActive: false })], [])).toEqual([])
  })
  it('accepts common department labels and handles cyclic organization data', () => {
    const employee = person({ externalDepartment: 'M&A Department', organizationUnitId: 'loop' })
    const cyclic = [{ id: 'loop', type: 'TEAM', parentId: 'loop' }] as OrganizationUnit[]
    expect(departmentContacts('ma', [employee], cyclic)).toEqual([employee])
  })
})

import { describe, expect, it } from 'vitest'
import type { AuthUser } from '../src/shared/auth'
import type { OrganizationUnit, StoredEmployee } from '../src/shared/organization'
import { departmentShortName, findSignedInEmployee, initials, signedInProfile } from '../src/shared/signedInProfile'

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u-1',
  employeeId: 'TH5002',
  name: 'Surasak Nakngam',
  username: null,
  role: 'Staff',
  designation: 'Legacy role value',
  position: 'IT Support Officer',
  email: 'surasak@example.com',
  status: 'Active',
  entityId: null,
  ...over
})

const employee = (over: Partial<StoredEmployee> = {}): StoredEmployee => ({
  id: 'e-1',
  externalId: 'u-1',
  employeeCode: 'TH5002',
  fullName: 'Surasak Nakngam',
  firstName: 'Surasak',
  lastName: 'Nakngam',
  nickname: null,
  email: 'surasak@example.com',
  status: 'Active',
  employmentStatus: null,
  organizationUnitId: null,
  organizationUnitName: null,
  organizationUnitType: null,
  positionCode: null,
  positionName: null,
  assignmentResolution: null,
  assignmentSource: null,
  externalEntityId: null,
  externalDepartment: null,
  externalTeamId: null,
  externalPosition: null,
  managerId: null,
  managerName: null,
  isActive: true,
  lastSyncedAt: '2026-09-18T00:00:00.000Z',
  ...over
})

const unit = (over: Partial<OrganizationUnit> & Pick<OrganizationUnit, 'id' | 'name' | 'type'>): OrganizationUnit => ({
  code: over.id,
  parentId: null,
  legalEntityId: null,
  depth: 0,
  employeeCount: 0,
  ...over
})

const UNITS: OrganizationUnit[] = [
  unit({ id: 'co', name: 'Tokyo Consulting Firm', type: 'COMPANY' }),
  unit({ id: 'it', name: 'Information Technology', type: 'DEPARTMENT', parentId: 'co' }),
  unit({ id: 'infra', name: 'Infrastructure', type: 'TEAM', parentId: 'it' })
]

describe('signedInProfile', () => {
  it('does not fill a missing directory job title from a role or an older sign-in title', () => {
    expect(signedInProfile(user({ role: 'Senior', designation: 'Staff', position: 'Old title' }), [employee()]).position).toBeNull()
  })
  it('walks semantic kinds for organization types with custom codes', () => {
    const units = [unit({ id: 'entity', name: 'Example Company', type: 'SUBSIDIARY', kind: 'ENTITY' }), unit({ id: 'division', name: 'Operations', type: 'DIVISION', kind: 'UNIT', parentId: 'entity' }), unit({ id: 'pod', name: 'Field Pod', type: 'POD', kind: 'TEAM', parentId: 'division' })]
    expect(signedInProfile(user(), [employee({ organizationUnitId: 'pod' })], units)).toMatchObject({ company: 'Example Company', department: 'Operations', team: 'Field Pod' })
  })
  it('reads the name, position, department and team off the directory row', () => {
    const profile = signedInProfile(
      user(),
      [employee({ organizationUnitId: 'infra', positionName: 'Systems Engineer' })],
      UNITS
    )
    expect(profile).toEqual({
      name: 'Surasak Nakngam',
      position: 'Systems Engineer',
      department: 'Information Technology',
      team: 'Infrastructure',
      company: 'Tokyo Consulting Firm',
      departmentId: 'it'
    })
  })

  it('leaves the team out when the person is assigned straight to a department', () => {
    const profile = signedInProfile(user(), [employee({ organizationUnitId: 'it' })], UNITS)
    expect(profile.department).toBe('Information Technology')
    expect(profile.team).toBeNull()
    expect(profile.company).toBe('Tokyo Consulting Firm')
  })

  it('falls back to the department the sync recorded when there is no unit tree', () => {
    const profile = signedInProfile(user(), [employee({ externalDepartment: 'Legal' })], [])
    expect(profile.department).toBe('Legal')
  })

  it('prefers the assigned position over the one the sign-in carried', () => {
    const profile = signedInProfile(user(), [employee({ positionName: 'Head of IT' })], UNITS)
    expect(profile.position).toBe('Head of IT')
  })

  it('uses the external position when there is no assigned one', () => {
    const profile = signedInProfile(user(), [employee({ externalPosition: 'Consultant' })], UNITS)
    expect(profile.position).toBe('Consultant')
  })

  /* The machine this runs on may never have synced the directory. */
  it('still names the person and their title with no directory at all', () => {
    expect(signedInProfile(user())).toEqual({
      name: 'Surasak Nakngam',
      position: 'IT Support Officer',
      department: null,
      team: null,
      company: null,
      departmentId: null
    })
  })

  it('never guesses a department out of a job title', () => {
    const profile = signedInProfile(user({ position: 'Senior Accountant', designation: 'Junior' }))
    expect(profile.position).toBe('Senior Accountant')
    expect(profile.department).toBeNull()
  })

  it('uses an explicit session department without deriving it from the access role', () => {
    const profile = signedInProfile(user({ department: 'Human Resource Management', role: 'Junior' }))
    expect(profile.department).toBe('Human Resource Management')
  })

  it('does not print a system role as if it were a job title', () => {
    const profile = signedInProfile(user({ position: null, designation: null, role: 'Staff' }))
    expect(profile.position).toBeNull()
  })

  it('never renders an administrative access role as a job title', () => {
    expect(signedInProfile(user({ position: null, designation: 'Junior', role: 'Administrator' })).position).toBeNull()
  })

  it('survives a cycle in the unit tree', () => {
    const cyclic: OrganizationUnit[] = [
      unit({ id: 'a', name: 'A', type: 'TEAM', parentId: 'b' }),
      unit({ id: 'b', name: 'B', type: 'GROUP', parentId: 'a' })
    ]
    const profile = signedInProfile(user(), [employee({ organizationUnitId: 'a' })], cyclic)
    expect(profile.team).toBe('A')
    expect(profile.department).toBeNull()
  })
})

describe('findSignedInEmployee', () => {
  it('leaves ambiguous fallback identities unresolved', () => {
    const duplicates = [employee({ externalId: 'old' }), employee({ externalId: 'new' })]
    expect(findSignedInEmployee(user({ id: 'not-in-directory' }), duplicates)).toBeUndefined()
  })
  it('prefers the stable source ID over a reused or stale employee code', () => {
    const sameCode = employee({ id: 'other', employeeCode: 'TH5002', externalId: 'other' })
    const found = findSignedInEmployee(user(), [employee({ id: 'right', employeeCode: 'TH9999', externalId: 'u-1' }), sameCode])
    expect(found?.id).toBe('right')
  })

  it('falls back to the external id, then the email', () => {
    expect(findSignedInEmployee(user(), [employee({ employeeCode: null })])?.externalId).toBe('u-1')
    expect(findSignedInEmployee(user({ id: 'nope' }), [employee({ employeeCode: null, externalId: 'x' })])?.email)
      .toBe('surasak@example.com')
  })

  it('returns nothing when the person is not in the directory', () => {
    expect(findSignedInEmployee(user({ id: 'nope', employeeId: 'NOPE', email: null }), [employee()])).toBeUndefined()
  })
})

describe('the profile card helpers', () => {
  it('knows which portal department a directory name is', () => {
    const profile = signedInProfile(user(), [employee({ organizationUnitId: 'it' })], UNITS)
    expect(profile.departmentId).toBe('it')
    expect(departmentShortName(profile)).toBe('IT')
  })

  it('keeps a department the portal does not have, under its own name', () => {
    const profile = signedInProfile(user(), [employee({ externalDepartment: 'Procurement' })], [])
    expect(profile.departmentId).toBeNull()
    expect(departmentShortName(profile)).toBe('Procurement')
  })

  it('has no short name when there is no department', () => {
    expect(departmentShortName(signedInProfile(user()))).toBeNull()
  })

  it('takes the first letter of the first and last name', () => {
    expect(initials('Surasak Nakngam')).toBe('SN')
    expect(initials('  Preview   User ')).toBe('PU')
    expect(initials('Cher')).toBe('C')
    expect(initials('')).toBe('?')
  })

  it('skips a Thai vowel that is written before its consonant', () => {
    // เ in เกียรติ and ไ in ไชยา are written first but are not the initial.
    expect(initials('เกียรติ ไชยา')).toBe('กช')
    expect(initials('สุรศักดิ์ นาคงาม')).toBe('สน')
  })
})

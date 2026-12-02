import type { AuthUser } from './auth'
import type { StoredEmployee } from './organization'

export interface EmployeeProfileSubject {
  id: string
  name: string
  employeeCode: string | null
  nickname: string | null
  email: string | null
  position: string | null
  department: string | null
  team: string | null
  employmentStatus: string | null
  manager: string | null
}

export interface EmployeeLeaveBalance {
  code: string
  name: string
  quota: number | null
  used: number | null
  remaining: number | null
}

export interface EmployeeLeaveRecord {
  id: string
  type: string
  startDate: string
  endDate: string
  days: number | null
  reason: string
  status: string
}

export function profileFromEmployee(person: StoredEmployee): EmployeeProfileSubject {
  return {
    id: person.externalId,
    name: person.fullName,
    employeeCode: person.employeeCode,
    nickname: person.nickname,
    email: person.email,
    position: person.positionName ?? person.externalPosition,
    department: person.externalDepartment ?? (person.organizationUnitType === 'DEPARTMENT' ? person.organizationUnitName : null),
    team: person.organizationUnitType === 'TEAM' ? person.organizationUnitName : null,
    employmentStatus: person.employmentStatus ?? person.status,
    manager: person.managerName
  }
}

export function profileFromUser(user: AuthUser): EmployeeProfileSubject {
  return {
    id: user.id,
    name: user.name,
    employeeCode: user.employeeId || null,
    nickname: null,
    email: user.email,
    position: user.designation,
    department: null,
    team: null,
    employmentStatus: user.status,
    manager: null
  }
}

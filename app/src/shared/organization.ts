export type OrganizationUnitType = string

export type AssignmentResolution = 'RESOLVED' | 'PARTIAL' | 'UNRESOLVED'

export interface StoredEmployee {
  id: string
  externalId: string
  employeeCode: string | null
  fullName: string
  firstName: string
  lastName: string
  nickname: string | null
  email: string | null
  phone?: string | null
  deviceUserId?: string | null
  status: string
  employmentStatus: string | null
  organizationUnitId: string | null
  organizationUnitName: string | null
  organizationUnitType: OrganizationUnitType | null
  positionCode: string | null
  positionName: string | null
  assignmentResolution: AssignmentResolution | null
  assignmentSource: 'API' | 'MANUAL' | null
  externalEntityId: string | null
  externalDepartment: string | null
  externalTeamId: string | null
  externalPosition: string | null
  externalRole?: string | null
  managerId: string | null
  managerName: string | null
  isActive: boolean
  lastSyncedAt: string
}

export interface EmployeeSyncSummary {
  runId: string
  startedAt: string
  completedAt: string
  received: number
  inserted: number
  updated: number
  unchanged: number
  deactivated: number
  failed: number
  resolvedAssignments: number
  partialAssignments: number
  unresolvedAssignments: number
  coverage?: {
    roster: number
    detailed: number
    retained: number
    missingActive: number
    departments: number
    positions: number
    detailsUnavailable: boolean
  }
}

export interface OrganizationSummary {
  databasePath: string
  schemaVersion: number
  employees: {
    total: number
    active: number
    inactive: number
    withEmail: number
  }
  assignments: Record<AssignmentResolution, number>
  lastSync: EmployeeSyncSummary | null
}

export interface OrganizationUnit {
  id: string
  code: string
  name: string
  type: OrganizationUnitType
  parentId: string | null
  legalEntityId: string | null
  depth: number
  employeeCount: number
  kind?: 'ROOT' | 'ENTITY' | 'UNIT' | 'TEAM'
}

export interface Position {
  id: string
  code: string
  name: string
  rankOrder: number
  isManagement: boolean
}

export interface OrganizationCatalog {
  units: OrganizationUnit[]
  positions: Position[]
}

export interface ManualAssignmentRequest {
  employeeId: string
  organizationUnitId: string
  positionId: string
}

export interface ReportingLineRequest {
  employeeId: string
  managerEmployeeId: string | null
}

export interface CrossCompanyAssignment {
  id: string
  employeeId: string
  sourceLegalEntityId: string
  sourceLegalEntityName: string
  targetLegalEntityId: string
  targetLegalEntityName: string
  serviceType: string
  allocationPercent: number | null
}

export interface CrossCompanyAssignmentRequest {
  employeeId: string
  targetLegalEntityId: string
  serviceType: string
  allocationPercent: number | null
}

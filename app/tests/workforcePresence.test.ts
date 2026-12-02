import { describe, expect, it } from 'vitest'
import type { StoredEmployee } from '../src/shared/organization'
import {
  activeEmployeeScanIds,
  countPresentEmployeeGroups,
  countPresentEmployees,
  latestClosedWorkforcePeriod,
  scoreWorkforceArrivalGroups,
  scoreWorkforceArrivals
} from '../src/shared/workforcePresence'

const employee = (
  employeeCode: string | null,
  isActive = true,
  id = employeeCode ?? 'missing'
): StoredEmployee => ({
  id,
  externalId: id,
  employeeCode,
  fullName: id,
  firstName: id,
  lastName: 'Employee',
  nickname: null,
  email: null,
  status: isActive ? 'Active' : 'Inactive',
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
  isActive,
  lastSyncedAt: '2026-09-28T00:00:00.000Z'
})

describe('home workforce presence', () => {
  it('matches scanner ids with or without the company prefix', () => {
    expect(activeEmployeeScanIds([employee('TH3010'), employee('TCF-4201')]))
      .toEqual(new Set(['TH3010', '3010', 'TCF4201', '4201']))
  })

  it('counts each active employee once from today scans', () => {
    const now = new Date(2026, 8, 28, 12, 0, 0)
    const result = countPresentEmployees([
      { deviceUserId: '3010', recordTime: new Date(2026, 8, 28, 8, 1, 0) },
      { deviceUserId: 'TH3010', recordTime: new Date(2026, 8, 28, 12, 4, 0) },
      { deviceUserId: 'TH4201', recordTime: new Date(2026, 8, 28, 8, 5, 0) },
      { deviceUserId: '9999', recordTime: new Date(2026, 8, 28, 8, 7, 0) },
      { deviceUserId: '5000', recordTime: new Date(2026, 8, 27, 8, 7, 0) }
    ], [employee('TH3010'), employee('4201'), employee('TH5000', false)], now)

    expect(result).toMatchObject({ present: 2, total: 2, unmatchedScans: 1 })
    expect(result.arrivals.map(({ employeeCode, rank, points }) => ({ employeeCode, rank, points })))
      .toEqual([
        { employeeCode: 'TH3010', rank: 1, points: 5 },
        { employeeCode: '4201', rank: 2, points: 3 }
      ])
  })

  it('keeps equal scanner ids at TCF and IAPF scoped to the correct employee', () => {
    const now = new Date(2026, 8, 28, 12, 0, 0)
    const tcf = employee('TH6002', true, 'tcf-employee')
    const iapf = employee('TH6002', true, 'iapf-employee')
    const groups = [
      {
        sourceId: 'tcf', sourceName: 'HQ Thai CC Building', employees: [tcf],
        records: [{ deviceUserId: '6002', recordTime: new Date(2026, 8, 28, 8, 2) }]
      },
      {
        sourceId: 'iapf', sourceName: 'IAPF office', employees: [iapf],
        records: [{ deviceUserId: '6002', recordTime: new Date(2026, 8, 28, 8, 1) }]
      }
    ]

    const present = countPresentEmployeeGroups(groups, [tcf, iapf], now)
    expect(present.arrivals.map(({ employeeId, sourceId, rank }) => ({ employeeId, sourceId, rank })))
      .toEqual([
        { employeeId: 'iapf-employee', sourceId: 'iapf', rank: 1 },
        { employeeId: 'tcf-employee', sourceId: 'tcf', rank: 2 }
      ])

    const scores = scoreWorkforceArrivalGroups(groups, '2026-09-28', '2026-09-28')
    expect(scores.map(({ employeeId, points }) => ({ employeeId, points }))).toEqual([
      { employeeId: 'iapf-employee', points: 5 },
      { employeeId: 'tcf-employee', points: 3 }
    ])
  })

  it('ignores employees without an active directory code', () => {
    const now = new Date(2026, 8, 28, 12, 0, 0)
    expect(countPresentEmployees(
      [{ deviceUserId: '3010', recordTime: now }],
      [employee(null)],
      now
    )).toEqual({ present: 0, total: 1, unmatchedScans: 1, arrivals: [] })
  })

  it('scores only the first scan per employee each day as 5, 3, 1, then zero', () => {
    const employees = [employee('TH1001'), employee('TH1002'), employee('TH1003'), employee('TH1004')]
    const result = scoreWorkforceArrivals([
      { deviceUserId: '1004', recordTime: new Date(2026, 8, 28, 8, 4) },
      { deviceUserId: '1002', recordTime: new Date(2026, 8, 28, 8, 2) },
      { deviceUserId: '1001', recordTime: new Date(2026, 8, 28, 8, 1) },
      { deviceUserId: '1003', recordTime: new Date(2026, 8, 28, 8, 3) },
      { deviceUserId: '1001', recordTime: new Date(2026, 8, 28, 17, 30) }
    ], employees, '2026-09-28', '2026-09-28')

    expect(result.map(({ employeeCode, rank, points }) => ({ employeeCode, rank, points }))).toEqual([
      { employeeCode: 'TH1001', rank: 1, points: 5 },
      { employeeCode: 'TH1002', rank: 2, points: 3 },
      { employeeCode: 'TH1003', rank: 3, points: 1 },
      { employeeCode: 'TH1004', rank: 4, points: 0 }
    ])
  })

  it('closes each scoring cycle on the 20th and announces it on the 21st', () => {
    expect(latestClosedWorkforcePeriod(new Date(2026, 8, 21, 12))).toEqual({
      startDate: '2026-08-21', endDate: '2026-09-20', announcedOn: '2026-09-21'
    })
    expect(latestClosedWorkforcePeriod(new Date(2026, 8, 20, 12))).toEqual({
      startDate: '2026-07-21', endDate: '2026-08-20', announcedOn: '2026-08-21'
    })
  })
})

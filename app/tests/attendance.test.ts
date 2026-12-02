import { describe, expect, it } from 'vitest'
import {
  attendanceEmployeesFor,
  attendancePeriodForMonth,
  currentAttendancePeriod,
  defaultAttendanceMailPeriod,
  type AttendanceEmployee
} from '../src/shared/attendance'
import type { AuthUser } from '../src/shared/auth'
import type { StoredEmployee } from '../src/shared/organization'
import { fetchTcgAttendance, fetchTcgAttendanceMonths } from '../src/main/api/tcg-workspace'

const user = (role: string): AuthUser => ({
  id: 'external-manager', employeeId: 'M001', name: 'Manager', username: 'M001', role,
  designation: null, email: null, status: 'Active', entityId: null
})

const attendance = (id: string, employeeCode: string): AttendanceEmployee => ({
  id, employeeCode, name: employeeCode, department: null, team: null, daily: {},
  summary: { daysWorked: 0, daysLate: 0, daysAbsent: 0, totalHours: 0 }
})

const directory = (
  id: string,
  externalId: string,
  employeeCode: string,
  role: string,
  department = 'Accounting',
  team = 'accounting-team-a'
): StoredEmployee => ({
  id, externalId, employeeCode, fullName: employeeCode, firstName: employeeCode, lastName: '',
  nickname: null, email: null, status: 'Active', employmentStatus: null,
  organizationUnitId: team, organizationUnitName: team, organizationUnitType: 'TEAM',
  positionCode: null, positionName: null, assignmentResolution: null, assignmentSource: null,
  externalEntityId: null, externalDepartment: department, externalTeamId: team, externalPosition: role,
  managerId: null, managerName: null, isActive: true, lastSyncedAt: '2026-09-25T00:00:00.000Z'
})

describe('attendance period', () => {
  it('uses the previous 21st through this month’s 20th before the cutoff', () => {
    expect(currentAttendancePeriod(new Date(2026, 8, 20, 12))).toEqual({
      startDate: '2026-08-21', endDate: '2026-09-20', key: '2026-09'
    })
  })

  it('moves to the next reporting month on the 21st', () => {
    expect(currentAttendancePeriod(new Date(2026, 8, 21, 12))).toEqual({
      startDate: '2026-09-21', endDate: '2026-10-20', key: '2026-10'
    })
  })

  it('keeps the mail sender on the most recently completed cycle after the 21st', () => {
    expect(defaultAttendanceMailPeriod(new Date(2026, 8, 26, 12))).toEqual({
      startDate: '2026-08-21', endDate: '2026-09-20', key: '2026-09'
    })
  })

  it('crosses a year boundary correctly', () => {
    expect(attendancePeriodForMonth(2027, 0)).toEqual({
      startDate: '2026-12-21', endDate: '2027-01-20', key: '2027-01'
    })
  })
})

describe('attendance access hierarchy', () => {
  const people = [
    attendance('external-manager', 'M001'),
    attendance('external-assistant', 'AS001'),
    attendance('external-junior', 'J001'),
    attendance('external-peer', 'S002'),
    attendance('external-other-team', 'J002'),
    attendance('external-other-department', 'J003')
  ]
  const rows = [
    directory('manager-db', 'external-manager', 'M001', 'Senior'),
    directory('assistant-db', 'external-assistant', 'AS001', 'Assistant Senior'),
    directory('junior-db', 'external-junior', 'J001', 'Junior'),
    directory('peer-db', 'external-peer', 'S002', 'Senior'),
    directory('other-team-db', 'external-other-team', 'J002', 'Junior', 'Accounting', 'accounting-team-b'),
    directory('other-department-db', 'external-other-department', 'J003', 'Junior', 'IT', 'it-team-a')
  ]

  it('limits staff to their own row', () => {
    expect(attendanceEmployeesFor(user('Staff'), people, rows).map((row) => row.employeeCode)).toEqual(['M001'])
  })

  it('allows a senior to see only lower levels in their own department and team', () => {
    expect(attendanceEmployeesFor(user('Senior'), people, rows).map((row) => row.employeeCode))
      .toEqual(['M001', 'AS001', 'J001'])
  })

  it('allows an assistant senior to see only juniors in their own department and team', () => {
    expect(attendanceEmployeesFor(user('Assistant Senior'), people, rows).map((row) => row.employeeCode))
      .toEqual(['M001', 'J001'])
  })

  it('falls back to self when the signed-in employee has no synchronized team', () => {
    const withoutTeam = [{ ...rows[0]!, externalTeamId: null, organizationUnitId: null }]
    expect(attendanceEmployeesFor(user('Senior'), people, withoutTeam).map((row) => row.employeeCode))
      .toEqual(['M001'])
  })

  it.each(['HR', 'Assistant HR', 'Assistant Manager', 'Management', 'Super Admin', 'Admin'])(
    'allows %s to see every server-authorized row',
    (role) => expect(attendanceEmployeesFor(user(role), people, rows)).toHaveLength(6)
  )
})

describe('TCG Workspace attendance API', () => {
  it('normalizes a processed attendance response', async () => {
    const request = async (): Promise<Response> => new Response(JSON.stringify({
      startDate: '2026-09-21', endDate: '2026-10-20', employees: [{
        user_id: 'employee-1', eid: 'TH5002', user_name: 'Example Person',
        department: 'IT', team: 'Systems',
        summary: { days_worked: 1, days_late: 1, days_absent: 0, total_hours: 7.5 },
        daily: {
          '2026-09-21': {
            clock_in: '09:12:00', clock_out: '17:42:00', total_hours: 7.5, status: 'present',
            flags: { is_late: true, is_early_out: false, missing_clock_out: false }
          }
        }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })

    const result = await fetchTcgAttendance(
      'token', '2026-09-21', '2026-10-20', 'https://example.com', request as typeof fetch
    )
    expect(result.employees[0]).toMatchObject({
      id: 'employee-1', employeeCode: 'TH5002', name: 'Example Person',
      summary: { daysWorked: 1, daysLate: 1, totalHours: 7.5 }
    })
    expect(result.employees[0]?.daily['2026-09-21']).toMatchObject({
      clockIn: '09:12:00', clockOut: '17:42:00', flags: { isLate: true }
    })
  })

  it('rejects a reversed period before making a request', async () => {
    await expect(fetchTcgAttendance('token', '2026-10-20', '2026-09-21', 'https://example.com'))
      .rejects.toThrow('reversed')
  })

  it('returns every valid historical month in newest-first order', async () => {
    const request = async (): Promise<Response> => new Response(
      JSON.stringify(['2025-12', 'not-a-month', '2026-02', '2026-01']), { status: 200 }
    )
    await expect(fetchTcgAttendanceMonths('token', 'https://example.com', request as typeof fetch))
      .resolves.toEqual(['2026-02', '2026-01', '2025-12'])
  })
})

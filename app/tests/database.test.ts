import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchTcgEmployees, loginToTcgWorkspace } from '../src/main/api/tcg-workspace'
import { openDatabase } from '../src/main/database/connection'
import {
  listStoredEmployees,
  addCrossCompanyAssignment,
  clearManualAssignment,
  listCrossCompanyAssignments,
  readOrganizationCatalog,
  readOrganizationSummary,
  setDirectManager,
  setManualAssignment,
  syncEmployeesIntoDatabase
} from '../src/main/database/employees'
import {
  readOrCreateWorkforceRecognition,
  replaceWorkforceArrivalScores
} from '../src/main/database/workforce'

const openDatabases: DatabaseSync[] = []
const tempDirectories: string[] = []

afterEach(() => {
  for (const database of openDatabases.splice(0)) database.close()
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function testDatabase(): { database: DatabaseSync; path: string } {
  const directory = mkdtempSync(join(tmpdir(), 'tcf-connect-db-'))
  const path = join(directory, 'directory.sqlite3')
  tempDirectories.push(directory)
  const database = openDatabase(path)
  openDatabases.push(database)
  return { database, path }
}

describe('company directory database', () => {
  it('creates the organization structure and positions idempotently', () => {
    const { database, path } = testDatabase()

    expect(
      (database.prepare('SELECT COUNT(*) AS count FROM legal_entities').get() as { count: number })
        .count
    ).toBe(5)
    expect(
      (database.prepare('SELECT COUNT(*) AS count FROM organization_units').get() as {
        count: number
      }).count
    ).toBe(12)
    expect(
      (database.prepare('SELECT COUNT(*) AS count FROM positions').get() as { count: number })
        .count
    ).toBe(7)
    expect(readOrganizationSummary(database, path).schemaVersion).toBe(9)
  })

  it('stores daily arrival points and freezes the monthly recognition', () => {
    const { database } = testDatabase()
    syncEmployeesIntoDatabase(database, [
      { id: 'emp-1', eid: 'TH1001', name: 'First Employee', status: 'Active' },
      { id: 'emp-2', eid: 'TH1002', name: 'Second Employee', status: 'Active' }
    ])
    const employees = listStoredEmployees(database)
    const first = employees.find((employee) => employee.employeeCode === 'TH1001')!
    const second = employees.find((employee) => employee.employeeCode === 'TH1002')!
    replaceWorkforceArrivalScores(database, '2026-08-21', '2026-09-20', [
      { workDate: '2026-08-21', employeeId: first.id, employeeCode: 'TH1001', fullName: first.fullName, firstScanAt: '2026-08-21T01:00:00.000Z', rank: 1, points: 5 },
      { workDate: '2026-08-21', employeeId: second.id, employeeCode: 'TH1002', fullName: second.fullName, firstScanAt: '2026-08-21T01:01:00.000Z', rank: 2, points: 3 },
      { workDate: '2026-08-22', employeeId: first.id, employeeCode: 'TH1001', fullName: first.fullName, firstScanAt: '2026-08-22T01:00:00.000Z', rank: 1, points: 5 }
    ])
    const period = { startDate: '2026-08-21', endDate: '2026-09-20', announcedOn: '2026-09-21' }
    const recognition = readOrCreateWorkforceRecognition(database, period, new Date('2026-09-21T05:00:00.000Z'))

    expect(recognition?.leaders.map(({ employeeCode, points }) => ({ employeeCode, points }))).toEqual([
      { employeeCode: 'TH1001', points: 10 },
      { employeeCode: 'TH1002', points: 3 }
    ])
    replaceWorkforceArrivalScores(database, '2026-08-21', '2026-09-20', [])
    expect(readOrCreateWorkforceRecognition(database, period)?.leaders[0].points).toBe(10)
  })

  it('imports API employees and maps known company structures', () => {
    const { database } = testDatabase()
    const result = syncEmployeesIntoDatabase(database, [
      {
        id: 'emp-5002',
        eid: '5002',
        name: 'Mr. Surasak Nakngam',
        nickname: 'Sak',
        email: 'Surasak@Example.com',
        status: 'Active',
        employment_status: 'Permanent',
        entity_id: 'entity_tcf',
        department: 'IT',
        role: 'Senior'
      },
      {
        id: 'emp-legal-1',
        eid: 'L001',
        name: 'Legal Employee',
        email: 'legal@example.com',
        status: 'Active',
        entity_id: 'entity_tcflegal',
        role: 'Assistant Senior'
      }
    ])

    expect(result).toMatchObject({
      received: 2,
      inserted: 2,
      failed: 0,
      resolvedAssignments: 2
    })
    const employees = listStoredEmployees(database)
    expect(employees).toHaveLength(2)
    expect(employees.find((employee) => employee.employeeCode === '5002')).toMatchObject({
      firstName: 'Surasak',
      lastName: 'Nakngam',
      email: 'surasak@example.com',
      organizationUnitId: 'org_tcf_it_team',
      positionCode: 'SENIOR',
      assignmentResolution: 'RESOLVED'
    })
    expect(employees.find((employee) => employee.employeeCode === 'L001')).toMatchObject({
      organizationUnitId: 'org_tcf_legal',
      positionCode: 'ASSISTANT_SENIOR'
    })
  })

  it('updates existing employees, reports unchanged rows, and deactivates missing rows', () => {
    const { database } = testDatabase()
    const initial = [
      {
        id: 'emp-1',
        eid: 'E001',
        name: 'First Person',
        email: 'first@example.com',
        status: 'Active',
        entity_id: 'entity_tcflegal',
        role: 'Junior'
      },
      {
        id: 'emp-2',
        eid: 'E002',
        name: 'Second Person',
        email: 'second@example.com',
        status: 'Active',
        entity_id: 'entity_iapf',
        role: 'Senior'
      }
    ]
    syncEmployeesIntoDatabase(database, initial)

    const unchanged = syncEmployeesIntoDatabase(database, initial)
    expect(unchanged.unchanged).toBe(2)

    const changed = syncEmployeesIntoDatabase(database, [
      { ...initial[0], email: 'new-first@example.com' }
    ])
    expect(changed.updated).toBe(1)
    expect(changed.deactivated).toBe(1)

    const employees = listStoredEmployees(database)
    expect(employees.find((employee) => employee.externalId === 'emp-1')).toMatchObject({
      email: 'new-first@example.com',
      isActive: true
    })
    expect(employees.find((employee) => employee.externalId === 'emp-2')?.isActive).toBe(false)
  })

  it('keeps manual assignments separate from API-controlled assignments', () => {
    const { database } = testDatabase()
    syncEmployeesIntoDatabase(database, [
      {
        id: 'emp-1',
        eid: 'E001',
        name: 'Shared Service Person',
        email: 'shared@example.com',
        status: 'Active',
        entity_id: 'entity_tcf',
        department: 'IT',
        role: 'Senior'
      }
    ])
    const employee = listStoredEmployees(database)[0]
    database
      .prepare(
        `INSERT INTO employee_assignments
          (id, employee_id, organization_unit_id, position_id, assignment_type,
           assignment_source, resolution_status, is_active)
         VALUES (?, ?, ?, ?, 'SECONDARY', 'MANUAL', 'RESOLVED', 1)`
      )
      .run('manual-legal-support', employee?.id, 'org_tcf_legal', 'position_senior')

    syncEmployeesIntoDatabase(database, [
      {
        id: 'emp-1',
        eid: 'E001',
        name: 'Shared Service Person',
        email: 'shared@example.com',
        status: 'Active',
        entity_id: 'entity_tcf',
        department: 'IT',
        role: 'Senior'
      }
    ])

    const row = database
      .prepare("SELECT is_active FROM employee_assignments WHERE id = 'manual-legal-support'")
      .get() as { is_active: number }
    expect(row.is_active).toBe(1)
  })

  it('uses a manual primary assignment until HR clears it', () => {
    const { database } = testDatabase()
    syncEmployeesIntoDatabase(database, [
      { id: 'emp-1', eid: 'E001', name: 'Mapped Person', status: 'Active', entity_id: 'entity_tcflegal', role: 'Junior' }
    ])
    const employeeId = listStoredEmployees(database)[0]?.id ?? ''

    setManualAssignment(database, {
      employeeId,
      organizationUnitId: 'org_tcf_accounting_a',
      positionId: 'position_senior'
    })
    expect(listStoredEmployees(database)[0]).toMatchObject({
      organizationUnitId: 'org_tcf_accounting_a',
      positionCode: 'SENIOR',
      assignmentSource: 'MANUAL'
    })

    clearManualAssignment(database, employeeId)
    expect(listStoredEmployees(database)[0]).toMatchObject({
      organizationUnitId: 'org_tcf_legal',
      positionCode: 'JUNIOR',
      assignmentSource: 'API'
    })
  })

  it('stores a direct manager and cross-company service assignment', () => {
    const { database } = testDatabase()
    syncEmployeesIntoDatabase(database, [
      { id: 'manager', eid: 'M001', name: 'Manager Person', status: 'Active', entity_id: 'entity_tcf', department: 'IT', role: 'Manager' },
      { id: 'employee', eid: 'E001', name: 'IT Person', status: 'Active', entity_id: 'entity_tcf', department: 'IT', role: 'Senior' }
    ])
    const rows = listStoredEmployees(database)
    const manager = rows.find((row) => row.externalId === 'manager')!
    const employee = rows.find((row) => row.externalId === 'employee')!

    setDirectManager(database, { employeeId: employee.id, managerEmployeeId: manager.id })
    expect(listStoredEmployees(database).find((row) => row.id === employee.id)?.managerName).toBe('Manager Person')

    addCrossCompanyAssignment(database, {
      employeeId: employee.id,
      targetLegalEntityId: 'entity_tcf_legal',
      serviceType: 'IT Support',
      allocationPercent: 20
    })
    expect(listCrossCompanyAssignments(database, employee.id)[0]).toMatchObject({
      sourceLegalEntityId: 'entity_tcf',
      targetLegalEntityId: 'entity_tcf_legal',
      serviceType: 'IT Support',
      allocationPercent: 20
    })
    expect(readOrganizationCatalog(database).units.find((unit) => unit.id === 'org_tcf_it_team')?.employeeCount).toBe(2)
  })

  it('refuses an empty API result instead of deactivating the directory', () => {
    const { database } = testDatabase()
    expect(() => syncEmployeesIntoDatabase(database, [])).toThrow(/returned no employees/i)
    expect(readOrganizationSummary(database, 'test').employees.total).toBe(0)
  })

  it('records an invalid employee without aborting valid employees', () => {
    const { database } = testDatabase()
    const result = syncEmployeesIntoDatabase(database, [
      { id: 'valid', eid: 'E001', name: 'Valid Person', status: 'Active' },
      { id: 'invalid', eid: 'E002', name: '' }
    ])

    expect(result).toMatchObject({ inserted: 1, failed: 1 })
    expect(
      (database.prepare('SELECT COUNT(*) AS count FROM employee_sync_errors').get() as {
        count: number
      }).count
    ).toBe(1)
  })

  it('refuses a team-sized response without deactivating the company directory', () => {
    const { database } = testDatabase()
    const company = Array.from({ length: 40 }, (_, index) => ({
      id: `employee-${index}`, name: `Person ${index}`, status: 'Active'
    }))
    syncEmployeesIntoDatabase(database, company)

    expect(() => syncEmployeesIntoDatabase(database, company.slice(0, 2)))
      .toThrow(/only 2 of 40 previously known employees/i)
    expect(readOrganizationSummary(database, 'test').employees.active).toBe(40)
  })

  it('keeps unseen employees active when a source row is invalid', () => {
    const { database } = testDatabase()
    syncEmployeesIntoDatabase(database, [
      { id: 'one', name: 'Person One', status: 'Active' },
      { id: 'two', name: 'Person Two', status: 'Active' }
    ])

    const result = syncEmployeesIntoDatabase(database, [
      { id: 'one', name: 'Person One', status: 'Active' },
      { id: 'two', name: '' }
    ])
    expect(result).toMatchObject({ failed: 1, deactivated: 0 })
    expect(readOrganizationSummary(database, 'test').employees.active).toBe(2)
  })
})

describe('TCG Workspace employee API client', () => {
  it('logs in without retaining the password and returns the JWT', async () => {
    const token = jwtForRole('HR')
    let requestBody = ''
    const request = async (
      _input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ): Promise<Response> => {
      requestBody = String(init?.body)
      return new Response(JSON.stringify({
        token,
        user: {
          id: 'employee-hr',
          name: 'HR User',
          eid: 'TH0001',
          username: 'hr-user',
          role: 'HR',
          designation: 'Human Resources',
          status: 'Active'
        }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }
    await expect(loginToTcgWorkspace('hr-user', 'one-time-password', 'https://example.com', request)).resolves.toBe(token)
    expect(JSON.parse(requestBody)).toEqual({ username: 'hr-user', password: 'one-time-password' })
  })
  it('sends a bearer token and accepts the array response', async () => {
    let authorization = ''
    const request = async (
      _input: Parameters<typeof fetch>[0],
      init?: RequestInit
    ): Promise<Response> => {
      authorization = new Headers(init?.headers).get('Authorization') ?? ''
      return new Response(JSON.stringify([{ id: 'emp-1', name: 'Employee One' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    }

    const token = jwtForRole('HR')
    const result = await fetchTcgEmployees(token, 'https://example.com', request)
    expect(result).toHaveLength(1)
    expect(authorization).toBe(`Bearer ${token}`)
  })

  it('refuses a paginated employee response that omits later pages', async () => {
    const request = async (): Promise<Response> => new Response(JSON.stringify({
      data: [{ id: 'one', name: 'Person One' }], meta: { total: 191 }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    await expect(fetchTcgEmployees(jwtForRole('HR'), 'https://example.com', request))
      .rejects.toThrow(/returned 1 of 191 employees/i)
  })

  it('turns an expired token into a useful error', async () => {
    const request = async (): Promise<Response> => new Response('', { status: 401 })
    await expect(fetchTcgEmployees(jwtForRole('HR'), 'https://example.com', request)).rejects.toThrow(
      /expired/i
    )
  })

  it('refuses a team-scoped token before it can replace the full directory', async () => {
    let requested = false
    const request = async (): Promise<Response> => {
      requested = true
      return new Response('[]')
    }

    await expect(
      fetchTcgEmployees(jwtForRole('Junior'), 'https://example.com', request)
    ).rejects.toThrow(/limited to a team/i)
    expect(requested).toBe(false)
  })
})

function jwtForRole(role: string): string {
  const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ role })}.signature`
}

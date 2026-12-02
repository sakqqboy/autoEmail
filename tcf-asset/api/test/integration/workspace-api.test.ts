import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer
const ADMIN = 't-admin'
const STAFF = 't-staff'

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  server.directory.set([
    person({
      tcgUserId: 'u-admin', employeeCode: 'TH5002', displayName: 'Directory Admin',
      department: 'IT Department', role: 'Admin'
    }),
    person({
      tcgUserId: 'u-staff', employeeCode: 'TH9001', displayName: 'Shared Employee',
      department: 'HR Department', role: 'Staff'
    })
  ], 'u-admin')
  await server.call('/auth/me', { token: ADMIN })
  await server.call('/auth/me', { token: STAFF })
})

afterAll(async () => {
  await server?.close()
})

describe('shared employee workspace', () => {
  it('stores one directory snapshot that every signed-in workstation reads', async () => {
    const now = new Date().toISOString()
    const snapshot = {
      catalog: {
        units: [{
          id: 'company-tcf', code: 'TCF', name: 'Tokyo Consulting Firm Thailand',
          type: 'COMPANY', parentId: null, legalEntityId: 'company-tcf', depth: 0, employeeCount: 1
        }],
        positions: [{ id: 'position-staff', code: 'STAFF', name: 'Staff', rankOrder: 1, isManagement: false }]
      },
      employees: [{
        id: 'u-staff', externalId: 'u-staff', employeeCode: 'TH9001', fullName: 'Shared Employee',
        firstName: 'Shared', lastName: 'Employee', nickname: null, email: 'shared@example.test',
        status: 'Active', employmentStatus: 'Active', organizationUnitId: 'company-tcf',
        organizationUnitName: 'Tokyo Consulting Firm Thailand', organizationUnitType: 'COMPANY',
        positionCode: 'STAFF', positionName: 'Staff', assignmentResolution: 'RESOLVED',
        assignmentSource: 'API', externalEntityId: 'company-tcf', externalDepartment: 'HR Department',
        externalTeamId: null, externalPosition: 'Staff', managerId: null, managerName: null,
        isActive: true, lastSyncedAt: now
      }]
    }

    const saved = await server.call('/workspace/directory/sync', { token: ADMIN, method: 'POST', body: snapshot })
    expect(saved.status).toBe(200)
    expect(saved.body.data).toMatchObject({ received: 1, inserted: 1 })

    const read = await server.call('/workspace/directory/employees', { token: STAFF })
    expect(read.status).toBe(200)
    expect(read.body.data).toEqual([expect.objectContaining({
      externalId: 'u-staff', employeeCode: 'TH9001', organizationUnitId: 'company-tcf'
    })])
  })

  it('checks sync permission and rejects a team-sized replacement', async () => {
    const ready = await server.call('/workspace/directory/sync-readiness', { token: ADMIN })
    expect(ready.status).toBe(200)
    expect((ready.body.data as { knownEmployees: number }).knownEmployees).toBeGreaterThanOrEqual(1)

    const now = new Date().toISOString()
    const employee = (number: number) => ({
      id: `coverage-${number}`, externalId: `coverage-${number}`, employeeCode: null,
      fullName: `Coverage Person ${number}`, firstName: 'Coverage', lastName: `Person ${number}`,
      nickname: null, email: null, status: 'Active', employmentStatus: null,
      organizationUnitId: null, organizationUnitName: null, organizationUnitType: null,
      positionCode: null, positionName: null, assignmentResolution: null, assignmentSource: null,
      externalEntityId: null, externalDepartment: null, externalTeamId: null, externalPosition: null,
      managerId: null, managerName: null, isActive: true, lastSyncedAt: now
    })
    const full = { employees: Array.from({ length: 40 }, (_, index) => employee(index)), catalog: { units: [], positions: [] } }
    expect((await server.call('/workspace/directory/sync', { token: ADMIN, method: 'POST', body: full })).status).toBe(200)

    const narrowed = await server.call('/workspace/directory/sync', {
      token: ADMIN, method: 'POST', body: { ...full, employees: full.employees.slice(0, 2) }
    })
    expect(narrowed.status).toBe(400)
    expect(((await server.call('/workspace/directory/sync-readiness', { token: ADMIN })).body.data as { knownEmployees: number }).knownEmployees)
      .toBeGreaterThanOrEqual(40)
  })

  it('keeps Home data per person while making it available on their other computer', async () => {
    const home = {
      favorites: ['attendance-mailer'],
      programUsage: { 'attendance-mailer': { count: 3, lastUsedAt: new Date().toISOString() } },
      drafts: [],
      tasks: [{
        id: 'task-1', title: 'Prepare payroll', details: 'Review the report',
        status: 'in-progress', date: '2026-10-02', createdAt: new Date().toISOString()
      }]
    }
    expect((await server.call('/workspace/home', { token: STAFF, method: 'PUT', body: home })).status).toBe(200)
    const shared = await server.call('/workspace/home', { token: STAFF })
    expect(shared.body.data).toMatchObject({ rowVersion: 1, data: { tasks: [expect.objectContaining({ id: 'task-1' })] } })

    const otherPerson = await server.call('/workspace/home', { token: ADMIN })
    expect(otherPerson.body.data).toMatchObject({ rowVersion: 0, data: { tasks: [] } })
  })

  it('advertises central services without exposing configuration secrets', async () => {
    const mail = await server.call('/mail-jobs/settings', { token: ADMIN })
    expect(mail.body.data).toMatchObject({ enabled: false, maxAttachmentBytes: 50 * 1024 * 1024 })
    const workforce = await server.call('/workforce/settings', { token: ADMIN })
    expect(workforce.body.data).toMatchObject({ enabled: false, sources: expect.any(Array) })
    expect(JSON.stringify({ mail: mail.body, workforce: workforce.body })).not.toMatch(/"(?:password|commKey)"\s*:/i)
  })
})

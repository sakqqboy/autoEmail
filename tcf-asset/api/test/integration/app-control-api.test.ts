import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer

beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  server.directory.set([
    person({ tcgUserId: 'u-app-it', department: 'IT Department' }),
    person({ tcgUserId: 'u-app-hr', department: 'HR Department' }),
    person({ tcgUserId: 'u-app-admin', employeeCode: 'TH5002', department: 'HR Department' })
  ], 'u-app-it')
  await server.call('/auth/me', { token: 't-app-it' })
  await server.call('/auth/me', { token: 't-app-hr' })
})

afterAll(async () => { await server?.close() })

describe('App control', () => {
  it('refuses management by a non-IT administrator', async () => {
    const me = await server.call('/auth/me', { token: 't-app-admin' })
    expect(me.body.data).toMatchObject({ can: { administer: true } })
    expect((await server.call('/app-control', { token: 't-app-admin' })).body.data).toMatchObject({ canManage: false })
    expect((await server.call('/app-control/email-signature', {
      token: 't-app-admin', method: 'PUT', body: { enabled: false }
    })).status).toBe(403)
  })
  it('persists both choices for every catalogue program, including initially inactive programs', async () => {
    // Load the desktop catalogue at runtime: it has a separate TS module configuration.
    const cataloguePath = '../../../../app/src/shared/departments.ts'
    const { MODULES } = await import(cataloguePath) as { MODULES: { id: string }[] }
    for (const module of MODULES.filter((entry) => entry.id !== 'app-control')) {
      for (const enabled of [false, true]) {
        const saved = await server.call(`/app-control/${module.id}`, {
          token: 't-app-it', method: 'PUT', body: { enabled }
        })
        expect(saved.status, module.id).toBe(200)
        const current = (await server.call('/app-control', { token: 't-app-hr' })).body.data as { enabled: string[]; disabled: string[] }
        expect(current[enabled ? 'enabled' : 'disabled']).toContain(module.id)
        expect(current[enabled ? 'disabled' : 'enabled']).not.toContain(module.id)
      }
    }
  })
  it('shares the current disabled programs with everyone and lets only IT change them', async () => {
    const initial = await server.call('/app-control', { token: 't-app-hr' })
    expect(initial.body.data).toMatchObject({ disabled: [], canManage: false })
    expect((await server.call('/app-control', { token: 't-app-it' })).body.data)
      .toMatchObject({ canManage: true })

    const refused = await server.call('/app-control/new-employee-email', {
      token: 't-app-hr', method: 'PUT', body: { enabled: false }
    })
    expect(refused.status).toBe(403)

    const disabled = await server.call('/app-control/new-employee-email', {
      token: 't-app-it', method: 'PUT', body: { enabled: false }
    })
    expect(disabled.status, JSON.stringify(disabled.body.error)).toBe(200)
    expect(disabled.body.data).toMatchObject({ moduleId: 'new-employee-email', enabled: false })
    expect((await server.call('/app-control', { token: 't-app-hr' })).body.data)
      .toMatchObject({ disabled: ['new-employee-email'] })

    const stored = await server.db.query<{ enabled: boolean }>(
      `SELECT enabled FROM app_controls WHERE module_id = 'new-employee-email'`
    )
    expect(stored).toEqual([{ enabled: false }])

    expect((await server.call('/app-control/app-control', {
      token: 't-app-it', method: 'PUT', body: { enabled: false }
    })).status).toBe(400)

    const enabled = await server.call('/app-control/new-employee-email', {
      token: 't-app-it', method: 'PUT', body: { enabled: true }
    })
    expect(enabled.status).toBe(200)
    expect((await server.call('/app-control', { token: 't-app-hr' })).body.data)
      .toMatchObject({ disabled: [] })
  })
})

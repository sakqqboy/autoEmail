/**
 * The foundation, end to end over HTTP: the envelope, the gate, the sign-in,
 * and what each of them does when something is wrong.
 *
 * These run against the real database and the real Express app. Only TCG
 * Workspace is a stand-in — see test/support/server.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API_VERSION } from '../../src/config.ts'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer
let releases: string

beforeAll(async () => {
  await freshDatabase()
  releases = await mkdtemp(join(tmpdir(), 'tcf-release-test-'))
  server = await startServer({ CLIENT_RELEASE_DIR: releases })
})

afterAll(async () => {
  await server?.close()
  if (releases) await rm(releases, { recursive: true, force: true })
})

const IT = 'IT Department'

describe('open endpoints', () => {
  it('serves only public release artifacts before authentication and client-version gates', async () => {
    await writeFile(join(releases, 'latest.json'), JSON.stringify({ payload: 'test', signature: 'test' }))
    await writeFile(join(releases, 'tcf-connect-0.6.7-windows.zip'), 'package fixture')
    await writeFile(join(releases, 'private.pem'), 'must never be served')
    const manifest = await fetch(`${server.url}/api/v1/client-updates/latest.json`, { headers: { 'x-client-version': '0.0.1' } })
    expect(manifest.status).toBe(200)
    expect(manifest.headers.get('cache-control')).toBe('no-store')
    expect(await manifest.json()).toEqual({ payload: 'test', signature: 'test' })
    const archive = await fetch(`${server.url}/api/v1/client-updates/tcf-connect-0.6.7-windows.zip`)
    expect(archive.status).toBe(200)
    expect(await archive.text()).toBe('package fixture')
    await writeFile(join(releases, 'tcf-data-service-1.6.0-production-setup.exe'), 'office installer fixture')
    const setup = await fetch(`${server.url}/api/v1/client-updates/tcf-data-service-1.6.0-production-setup.exe`)
    await writeFile(join(releases, 'tcf-data-service-1.7.1-production-console.zip'), 'office console fixture')
    const consoleSetup = await fetch(`${server.url}/api/v1/client-updates/tcf-data-service-1.7.1-production-console.zip`)
    expect(consoleSetup.status).toBe(200)
    expect(await consoleSetup.text()).toBe('office console fixture')
    expect((await fetch(`${server.url}/api/v1/client-updates/tcf-data-service-1.7.1-dev-console.zip`)).status).toBe(404)
    expect(setup.status).toBe(200)
    expect(await setup.text()).toBe('office installer fixture')
    expect((await fetch(`${server.url}/api/v1/client-updates/arbitrary-setup.exe`)).status).toBe(404)
    expect((await fetch(`${server.url}/api/v1/client-updates/private.pem`)).status).toBe(404)
  })
  it('serves only the self-hosted My Sign in update manifest and CRX', async () => {
    const directory = join(releases, 'my-sign-in')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'updates.xml'), '<gupdate />')
    await writeFile(join(directory, 'my-sign-in-0.3.0.crx'), 'crx fixture')
    await writeFile(join(directory, 'private.pem'), 'must never be served')
    const update = await fetch(`${server.url}/api/v1/browser-extensions/my-sign-in/updates.xml`)
    expect(update.status).toBe(200)
    expect(update.headers.get('content-type')).toContain('application/xml')
    expect(update.headers.get('cache-control')).toBe('no-store')
    expect(await update.text()).toBe('<gupdate />')
    const crx = await fetch(`${server.url}/api/v1/browser-extensions/my-sign-in/my-sign-in-0.3.0.crx`)
    expect(crx.status).toBe(200)
    expect(crx.headers.get('content-type')).toContain('application/x-chrome-extension')
    expect(await crx.text()).toBe('crx fixture')
    expect((await fetch(`${server.url}/api/v1/browser-extensions/my-sign-in/private.pem`)).status).toBe(404)
  })
  it('reports health without a token', async () => {
    const { status, body } = await server.call('/health', { clientVersion: null })
    expect(status).toBe(200)
    expect(body.data).toMatchObject({ status: 'ok', database: 'up' })
    expect(String((body.data as { time: string }).time)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('reports the version and the migration the schema is at', async () => {
    const { body } = await server.call('/version', { clientVersion: null })
    expect(body.data).toMatchObject({ apiVersion: API_VERSION, minClientVersion: '0.6.56' })
    expect((body.data as { schemaVersion: number }).schemaVersion).toBeGreaterThanOrEqual(10)
  })

  it('answers the bare root, for somebody who opened the address in a browser', async () => {
    const response = await fetch(`${server.url}/`)
    expect(response.status).toBe(200)
    expect(((await response.json()) as { data: unknown }).data).toMatchObject({ api: '/api/v1' })
  })
})

describe('the gate', () => {
  it('refuses a request with no token', async () => {
    const { status, body } = await server.call('/auth/me')
    expect(status).toBe(401)
    expect(body.error?.code).toBe('UNAUTHORIZED')
    expect(body.error?.traceId).toMatch(/^[0-9a-f]{12}$/)
  })

  it('refuses a header that is not a bearer token', async () => {
    const response = await fetch(`${server.url}/api/v1/auth/me`, { headers: { Authorization: 'Basic abc' } })
    expect(response.status).toBe(401)
  })

  it('refuses a build older than the client version the server needs', async () => {
    const { status, body } = await server.call('/auth/me', { token: 'anything', clientVersion: '0.4.9' })
    expect(status).toBe(426)
    expect(body.error?.code).toBe('CLIENT_OUTDATED')
    expect(body.error?.message).toContain('0.6.56')
  })

  it('compares versions as numbers, not as text', async () => {
    server.directory.set([person({ tcgUserId: 'u-ver', displayName: 'Ver', department: IT })])
    const { status } = await server.call('/auth/me', { token: 't-ver', clientVersion: '0.10.0' })
    expect(status).toBe(200)
  })

  it('passes on what TCG says about a token it no longer accepts', async () => {
    server.directory.reject('t-expired', 'unauthorized')
    const { status, body } = await server.call('/auth/me', { token: 't-expired' })
    expect(status).toBe(401)
    expect(body.error?.message).toContain('Sign in again')
  })

  it('says the directory is unavailable rather than refusing the person', async () => {
    server.directory.reject('t-offline', 'unavailable')
    const { status, body } = await server.call('/auth/me', { token: 't-offline' })
    expect(status).toBe(503)
    expect(body.error?.code).toBe('DIRECTORY_UNAVAILABLE')
  })

  it('returns the same envelope for a path that is not a route', async () => {
    const outside = await fetch(`${server.url}/no-such-thing`)
    expect(outside.status).toBe(404)
    expect(await outside.json()).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } })

    // Inside the API the gate comes first, so an unknown path answers 401
    // until the caller is known — a stranger learns nothing about what is here.
    expect((await server.call('/no-such-thing')).status).toBe(401)
    server.directory.set([person({ tcgUserId: 'u-404', displayName: 'Knocking', department: IT })])
    const signedIn = await server.call('/no-such-thing', { token: 't-404' })
    expect(signedIn.status).toBe(404)
    expect(signedIn.body.error?.code).toBe('NOT_FOUND')
  })

  it('puts a trace id on every answer, successful or not', async () => {
    const good = await server.call('/health', { clientVersion: null })
    const bad = await server.call('/auth/me')
    expect(good.headers.get('x-trace-id')).toMatch(/^[0-9a-f]{12}$/)
    expect(bad.headers.get('x-trace-id')).toBe(bad.body.error?.traceId)
  })
})

describe('who is signed in', () => {
  it('records the person, resolves their department and grants the first administrator', async () => {
    server.directory.set([
      person({ tcgUserId: 'u-5002', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: IT, role: 'Admin' })
    ])
    const { status, body } = await server.call('/auth/me', { token: 't-5002' })
    expect(status).toBe(200)

    const me = body.data as {
      user: { id: number; displayName: string; employeeCode: string }
      department: { code: string; portalDepartment: string; aliases: string[] }
      roles: { role: string; assignedBy: unknown }[]
      can: { administer: boolean; request: boolean; audit: boolean }
    }
    expect(me.user).toMatchObject({ displayName: 'Surasak Nakngam', employeeCode: 'TH5002' })
    expect(me.department).toMatchObject({ code: 'IT', portalDepartment: 'it' })
    expect(me.department.aliases).toContain(IT)
    expect(me.roles.map((role) => role.role)).toEqual(['SYS_ADMIN'])
    // Nobody assigned the first administrator; that is what null records.
    expect(me.roles[0]?.assignedBy).toBeNull()
    expect(me.can).toMatchObject({ administer: true, request: true, audit: true })
  })

  it('grants the bootstrap role once, however many times that person signs in', async () => {
    await server.call('/auth/me', { token: 't-5002-again' })
    const roles = await server.db.query<{ count: string }>(
      `SELECT count(*) FROM role_assignments ra JOIN users u ON u.id = ra.user_id WHERE u.employee_code = 'TH5002'`
    )
    expect(Number(roles[0]!.count)).toBe(1)
  })

  it('writes everyone in the same directory answer, so people can be picked by name later', async () => {
    server.directory.set(
      [
        person({ tcgUserId: 'u-5002', employeeCode: 'TH5002', displayName: 'Surasak Nakngam', department: IT }),
        person({ tcgUserId: 'u-7001', employeeCode: 'TH7001', displayName: 'Somchai Jaidee', department: 'HR Department' }),
        person({ tcgUserId: 'u-7002', employeeCode: 'TH7002', displayName: 'Nong Mai', department: 'JP Management' })
      ],
      'u-5002'
    )
    await server.call('/auth/me', { token: 't-sync' })

    const rows = await server.db.query<{ display_name: string; code: string | null }>(
      `SELECT u.display_name, d.code
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
       WHERE u.tcg_user_id = ANY ($1::text[]) ORDER BY u.tcg_user_id`,
      [['u-7001', 'u-7002']]
    )
    expect(rows.map((row) => [row.display_name, row.code])).toEqual([
      ['Somchai Jaidee', 'HR'],
      ['Nong Mai', 'JPM']
    ])
  })

  it('leaves a person whose department TCG does not name without one, and does not guess', async () => {
    server.directory.set([
      person({ tcgUserId: 'u-9001', employeeCode: 'TH9001', displayName: 'No Department', department: 'Special Projects' })
    ])
    const { body } = await server.call('/auth/me', { token: 't-9001' })
    const me = body.data as { department: unknown; can: { request: boolean }; roles: unknown[] }
    expect(me.department).toBeNull()
    expect(me.can.request).toBe(false)
    expect(me.roles).toEqual([])
  })

  it('refuses somebody TCG has made inactive, and says why rather than asking them to sign in again', async () => {
    server.directory.set([
      person({ tcgUserId: 'u-left', employeeCode: 'TH9999', displayName: 'Gone Away', department: IT, isActive: false })
    ])
    const { status, body } = await server.call('/auth/me', { token: 't-left' })
    expect(status).toBe(403)
    expect(body.error?.code).toBe('FORBIDDEN')
  })

  it('refreshes the directory only when TCG was actually asked', async () => {
    server.directory.set([
      person({ tcgUserId: 'u-cache', employeeCode: 'TH8001', displayName: 'Cached', department: IT }),
      person({ tcgUserId: 'u-other', employeeCode: 'TH8002', displayName: 'Also Here', department: IT })
    ], 'u-cache')
    expect((await server.call('/auth/me', { token: 't-cache' })).status).toBe(200)

    // The same token again: the verifier answers from its cache, so the whole
    // directory is not rewritten — the second person keeps the row the first
    // call gave them even though nothing was fetched.
    const beforeSecond = await activeCount('u-other')
    expect((await server.call('/auth/me', { token: 't-cache' })).status).toBe(200)
    expect(await activeCount('u-other')).toBe(beforeSecond)
    expect(beforeSecond).toBe(1)
  })

  it('keeps known users active when token verification sees only a small team', async () => {
    const company = Array.from({ length: 40 }, (_, index) => person({
      tcgUserId: index === 0 ? 'u-5002' : `u-coverage-${index}`,
      employeeCode: index === 0 ? 'TH5002' : `COV${index}`,
      displayName: `Coverage Person ${index}`, department: IT
    }))
    server.directory.set(company, company[0]!.tcgUserId)
    expect((await server.call('/auth/me', { token: 't-coverage-full' })).status).toBe(200)
    expect(await activeCount(company[39]!.tcgUserId)).toBe(1)

    server.directory.set(company.slice(0, 2), company[0]!.tcgUserId)
    expect((await server.call('/auth/me', { token: 't-coverage-team' })).status).toBe(200)
    expect(await activeCount(company[39]!.tcgUserId)).toBe(1)
    expect((await server.call('/directory/refresh', { token: 't-coverage-team', method: 'POST' })).status).toBe(400)
    expect(await activeCount(company[39]!.tcgUserId)).toBe(1)
  })

  async function activeCount(tcgUserId: string): Promise<number> {
    const rows = await server.db.query<{ count: string }>(
      'SELECT count(*) FROM users WHERE tcg_user_id = $1 AND is_active',
      [tcgUserId]
    )
    return Number(rows[0]!.count)
  }
})

describe('the audit trail', () => {
  it('records the bootstrap grant with the request that caused it', async () => {
    const rows = await server.db.query<{ entity: string; action: string; trace_id: string | null; user_id: string | null }>(
      `SELECT entity, action, trace_id, user_id FROM audit_logs WHERE entity = 'role_assignments' ORDER BY id`
    )
    expect(rows.length).toBeGreaterThanOrEqual(1)
    expect(rows[0]).toMatchObject({ entity: 'role_assignments', action: 'INSERT' })
    expect(rows[0]!.trace_id).toMatch(/^[0-9a-f]{12}$/)
    // Nobody was signed in yet when the first administrator was granted.
    expect(rows[0]!.user_id).toBeNull()
  })
})

import { afterAll, beforeAll, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

let server: TestServer
beforeAll(async () => {
  await freshDatabase()
  server = await startServer()
  server.directory.set([
    person({ tcgUserId: 'u-support-hr', employeeCode: 'TH5002', department: 'HR Department' }),
    person({ tcgUserId: 'u-support-staff', department: 'HR Department' }),
    person({ tcgUserId: 'u-support-it', department: 'IT Department' })
  ])
})
afterAll(async () => { await server?.close() })
it('opens the real API to a signed-in employee, reserves the viewer role for IT and revokes the grant', async () => {
  const create = '/remote-support/create', join = '/remote-support/join'
  expect((await server.call(create, { method: 'POST' })).status).toBe(401)
  const created = await server.call(create, { method: 'POST', token: 't-support-staff' })
  expect(created.status).toBe(200)
  const host = created.body.data as { token: string; code: string }
  const body = { code: host.code }
  expect((await server.call(join, { method: 'POST', token: 't-support-hr', body })).status).toBe(403)
  const joined = await server.call(join, { method: 'POST', token: 't-support-it', body })
  expect(joined.status).toBe(200)
  expect((await server.call(join, { method: 'POST', token: 't-support-it', body })).status).toBe(404)
  const url = server.url + '/api/v1/remote-support/stream'
  const hostHeaders = { 'X-Support-Token': host.token }
  const viewer = (joined.body.data as { token: string }).token
  const viewerHeaders = { 'X-Support-Token': viewer, 'Content-Type': 'application/json' }
  const renew = (employee: string) => server.call('/remote-support/renew', { token: employee, method: 'POST', body: { token: viewer } })
  expect((await renew('t-support-it')).status).toBe(204)
  expect((await renew('t-support-hr')).status).toBe(403)
  const status = await fetch(url, { method: 'POST', headers: hostHeaders })
  expect(await status.json()).toMatchObject({ state: 'requested', name: 'Person u-support-it' })
  expect((await fetch(url, { method: 'DELETE', headers: hostHeaders })).status).toBe(204)
  expect((await fetch(url, { method: 'POST', headers: viewerHeaders, body: '[]' })).status).toBe(410)
})


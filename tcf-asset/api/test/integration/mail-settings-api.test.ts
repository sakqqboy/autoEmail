import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'

const transport = vi.hoisted(() => ({ verify: vi.fn().mockResolvedValue(true), close: vi.fn(), sendMail: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => transport } }))
let server: TestServer
const overrides = { CONFIG_SECRET_KEY_FILE: join(tmpdir(), `tcf-mail-settings-${randomUUID()}.key`) }
const people = [
  person({ tcgUserId: 'u-it', employeeCode: 'ITTEST', department: 'IT Department' }),
  person({ tcgUserId: 'u-hr', employeeCode: 'HRTEST', department: 'HR Department' })
]
const input = { host: 'smtp.example.test', port: 587, encryption: 'starttls',
  username: 'shared@example.test', password: 'fixture-only-password', delayMs: 1000 }
beforeAll(async () => {
  await freshDatabase()
  server = await startServer(overrides)
  server.directory.set(people)
})
afterAll(async () => { await server?.close() })
describe('shared SMTP configuration', () => {
  it('requires sign-in and permits only IT to save or verify', async () => {
    expect((await server.call('/mail-jobs/settings')).status).toBe(401)
    expect((await server.call('/mail-jobs/settings', { token: 't-hr', method: 'PUT', body: input })).status).toBe(403)
    expect((await server.call('/mail-jobs/settings/verify', { token: 't-hr', method: 'POST', body: {} })).status).toBe(403)
    expect(transport.verify).not.toHaveBeenCalled()
  })
  it('saves encrypted credentials once and shares only safe metadata', async () => {
    const saved = await server.call('/mail-jobs/settings', { token: 't-it', method: 'PUT', body: input })
    expect(saved.status).toBe(200)
    const read = await server.call('/mail-jobs/settings', { token: 't-hr' })
    expect(read.body.data).toMatchObject({ enabled: true, canManage: false, hasPassword: true,
      smtp: { host: input.host, username: input.username }, delayMs: 1000 })
    expect(JSON.stringify(read.body)).not.toContain(input.password)
    const row = await server.db.one<{ payload: string }>(
      "SELECT encrypted_payload AS payload FROM configuration_reminders WHERE configuration_key = 'central-smtp'"
    )
    expect(row?.payload).toMatch(/^v1\./)
    expect(row?.payload).not.toContain(input.password)
  })
  it('keeps settings after a restart and verifies without sending an email', async () => {
    await server.close()
    server = await startServer(overrides)
    server.directory.set(people)
    expect((await server.call('/mail-jobs/settings', { token: 't-hr' })).body.data).toMatchObject({ enabled: true })
    const checked = await server.call('/mail-jobs/settings/verify', { token: 't-it', method: 'POST', body: {} })
    expect(checked.status).toBe(200)
    expect(transport.verify).toHaveBeenCalledOnce()
    expect(transport.sendMail).not.toHaveBeenCalled()
  })
  it('retains an unchanged password but requires a new entry for a changed destination', async () => {
    const keep = await server.call('/mail-jobs/settings', { token: 't-it', method: 'PUT', body: { ...input, password: null, delayMs: 1200 } })
    expect(keep.status).toBe(200)
    const changed = await server.call('/mail-jobs/settings', { token: 't-it', method: 'PUT', body: { ...input, password: null, host: 'other.example.test' } })
    expect(changed.status).toBe(400)
    expect((await server.call('/mail-jobs/settings', { token: 't-it' })).body.data).toMatchObject({ smtp: { host: input.host } })
  })
})

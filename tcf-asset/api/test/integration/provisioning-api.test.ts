/**
 * "Email for New Employee" end to end: HR fills a batch in, checks it, runs it
 * and hands over the mailboxes it asked for.
 *
 * The mail provider is a stub. Nothing in this file may reach the vendor —
 * a test that opened a real mailbox would be a test that cannot be run twice,
 * and the address it created would belong to somebody eventually.
 *
 * What is being checked is the HR-owned workflow: HR can do every step, other
 * departments cannot supply a credential or create a mailbox, a failure is one
 * person's failure, and a password appears exactly once and is then gone.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDatabase } from '../support/db.ts'
import { person, startServer, type TestServer } from '../support/server.ts'
import type { MailboxInput, MailboxOutcome, MailboxProvider } from '../../src/modules/provisioning/thaidata.provider.ts'

interface StubProvider extends MailboxProvider {
  calls: MailboxInput[]
  /** What the vendor says about one address, instead of "created". */
  answer(address: string, outcome: MailboxOutcome): void
  /** What the vendor's own list contains, or null for "cannot be read". */
  existing: string[] | null
  reset(): void
}

function stubProvider(): StubProvider {
  const answers = new Map<string, MailboxOutcome>()
  const stub: StubProvider = {
    calls: [],
    existing: [],
    answer(address, outcome) {
      answers.set(address.toLowerCase(), outcome)
    },
    reset() {
      stub.calls = []
      answers.clear()
      stub.existing = []
    },
    async createMailbox(input) {
      stub.calls.push(input)
      return answers.get(input.address.toLowerCase()) ?? { kind: 'created' }
    },
    async listAddresses() {
      return stub.existing
    }
  }
  return stub
}

const DOMAIN = 'tokyoconsultingfirmthailand.com'
const IAPF_DOMAIN = 'iapf-auditfirm.com'
const IAPF_SERVICE = 'directadmin:iapf-auditfirm.com'
const address = (local: string): string => `${local}@${DOMAIN}`

let server: TestServer
const mail = stubProvider()
let computerCategoryId: number
let itWarehouseId: number
let hrEmployeeId: number
const registeredComputers: number[] = []
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())

async function ensureComputerCount(target: number): Promise<void> {
  const current = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
  let onHand = (current.body.data as { onHand: number }).onHand
  while (onHand < target) {
    const index = registeredComputers.length + 1
    const created = await server.call('/it-assets', { token: 't-it', method: 'POST', body: {
      name: `Test computer ${index}`, assetTag: `PROV-PC-${String(index).padStart(3, '0')}`,
      serialNo: `PROV-SERIAL-${index}`, categoryId: computerCategoryId, warehouseId: itWarehouseId,
      attributes: {}
    } })
    expect(created.status, JSON.stringify(created.body.error)).toBe(201)
    registeredComputers.push((created.body.data as { id: number }).id)
    onHand++
  }
}

async function assignAvailableComputer(): Promise<void> {
  const listed = await server.call('/it-assets', { token: 't-it' })
  const available = (listed.body.data as { id: number; status: string }[]).find(asset =>
    registeredComputers.includes(asset.id) && asset.status === 'IN_STOCK')
  expect(available).toBeDefined()
  const assigned = await server.call(`/it-assets/${available!.id}/assign`, { token: 't-it', method: 'POST',
    body: { date: today, employeeId: hrEmployeeId } })
  expect(assigned.status, JSON.stringify(assigned.body.error)).toBe(200)
}

/** One person, as HR fills the form in. */
const line = (local: string, displayName: string): Record<string, unknown> => ({
  address: address(local),
  displayName
})

async function raise(token: string, items: Record<string, unknown>[], note = 'Test intake'): Promise<number> {
  const created = await server.call('/email-provisioning/requests', { token, method: 'POST', body: { note, items } })
  expect(created.status, JSON.stringify(created.body.error)).toBe(201)
  return (created.body.data as { id: number }).id
}

/** Raised and marked ready to create, which is what the screen does. */
async function submitted(token: string, items: Record<string, unknown>[], note?: string): Promise<number> {
  const id = await raise(token, items, note)
  const sent = await server.call(`/email-provisioning/requests/${id}/submit`, { token, method: 'POST' })
  expect(sent.status, JSON.stringify(sent.body.error)).toBe(200)
  return id
}

const TOKEN = `aaaa.${Buffer.from(JSON.stringify({ exp: 4_102_444_800 })).toString('base64url')}.cccc`

beforeAll(async () => {
  await freshDatabase()
  server = await startServer({}, { mailboxes: mail })
  server.directory.set(
    [
      person({ tcgUserId: 'u-hr', employeeCode: 'EP-1', displayName: 'Hana HR', department: 'HR Department', role: 'Manager' }),
      person({ tcgUserId: 'u-hr2', employeeCode: 'EP-2', displayName: 'Hasu HR', department: 'HR Department', role: 'Junior' }),
      person({ tcgUserId: 'u-it', employeeCode: 'EP-3', displayName: 'Ittipat IT', department: 'IT Department', role: 'Senior' }),
      person({ tcgUserId: 'u-it2', employeeCode: 'EP-6', displayName: 'Junior IT', department: 'IT Department', role: 'Junior' }),
      person({ tcgUserId: 'u-it3', employeeCode: 'EP-7', displayName: 'Other IT', department: 'IT Department', role: 'Junior' }),
      person({ tcgUserId: 'u-legal', employeeCode: 'EP-4', displayName: 'Lek Legal', department: 'Legal Department', role: 'Senior' }),
      person({ tcgUserId: 'u-nowhere', employeeCode: 'EP-5', displayName: 'Nobody Nowhere', department: null, role: 'Staff' })
    ],
    'u-hr'
  )
  for (const token of ['t-hr', 't-hr2', 't-it', 't-it2', 't-it3', 't-legal', 't-nowhere']) {
    await server.call('/auth/me', { token })
  }
  const assetOptions = await server.call('/it-assets/options', { token: 't-it' })
  const assetData = assetOptions.body.data as { categories: { id: number; kind: string }[];
    warehouses: { id: number }[]; employees: { id: number; code: string }[] }
  computerCategoryId = assetData.categories.find(category => category.kind === 'COMPUTER')!.id
  itWarehouseId = assetData.warehouses[0]!.id
  hrEmployeeId = assetData.employees.find(employee => employee.code === 'EP-1')!.id
  const configured = await server.call('/configuration-reminders/thaidata-credential', {
    token: 't-it', method: 'PUT', body: { token: TOKEN }
  })
  expect(configured.status, JSON.stringify(configured.body.error)).toBe(200)
})

afterAll(async () => {
  await server?.close()
})

describe('new starter welcome feed', () => {
  it('shares only created mailboxes starting today, with a chat identity when the person exists', async () => {
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    await raise('t-hr', [{ ...line('Welcome.Draft', 'Welcome Draft'), startDate: today }])
    const id = await submitted('t-hr', [
      { ...line('Welcome.Today', 'Welcome Today'), employeeRef: 'u-legal',
        jobTitle: 'Legal Specialist', department: 'Legal', startDate: today },
      { ...line('Welcome.Future', 'Welcome Future'), startDate: tomorrow }
    ])
    const created = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: {}
    })
    expect(created.status, JSON.stringify(created.body.error)).toBe(200)
    const answer = await server.call('/email-provisioning/new-starters/today', { token: 't-it' })
    expect(answer.status).toBe(200)
    const rows = answer.body.data as { displayName: string; jobTitle: string | null;
      department: string | null; tcgUserId: string | null }[]
    expect(rows).toContainEqual(expect.objectContaining({ displayName: 'Welcome Today',
      jobTitle: 'Legal Specialist', department: 'Legal', tcgUserId: 'u-legal' }))
    expect(rows.map(row => row.displayName)).not.toContain('Welcome Future')
    expect(rows.map(row => row.displayName)).not.toContain('Welcome Draft')
    expect(JSON.stringify(rows)).not.toMatch(/emailAddress|birthDate|phone|password/i)
  })
})

describe('new employee computer requests', () => {
  const needsComputer = (local: string, name: string): Record<string, unknown> => ({
    ...line(local, name), computerChoice: 'REQUEST_IT', phone: '0812345678',
    department: 'Accounting', birthDate: '2000-02-29'
  })

  it('reads the physical count from IT Asset and keeps its inbox private', async () => {
    const forbidden = await server.call('/email-provisioning/computers/stock', {
      token: 't-hr', method: 'PUT', body: { onHand: 2 }
    })
    expect(forbidden.status).toBe(403)
    const saved = await server.call('/email-provisioning/computers/stock', {
      token: 't-it', method: 'PUT', body: { onHand: 2 }
    })
    expect(saved.status).toBe(409)
    await ensureComputerCount(2)
    expect((await server.call('/email-provisioning/computers/availability', { token: 't-hr' })).body.data)
      .toMatchObject({ onHand: 2, reserved: 0, available: 2 })
    const privateInbox = await server.call('/email-provisioning/computers/requests', { token: 't-hr' })
    expect(privateInbox.status).toBe(403)
    expect((await server.call('/email-provisioning/computers/completed-handovers', { token: 't-hr' })).status).toBe(403)
  })

  it('reserves only selected people, enforces capacity, and sends IT all five details', async () => {
    const id = await raise('t-hr', [
      needsComputer('C.One', 'One Employee'),
      { ...line('C.Two', 'Two Employee'), computerChoice: 'EXISTING' },
      needsComputer('C.Three', 'Three Employee')
    ])
    const submitted = await server.call(`/email-provisioning/requests/${id}/submit`, { token: 't-hr', method: 'POST' })
    expect(submitted.status, JSON.stringify(submitted.body.error)).toBe(200)
    const remaining = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    expect(remaining.body.data).toMatchObject({ onHand: 2, reserved: 2, available: 0 })

    const inbox = await server.call('/email-provisioning/computers/requests', { token: 't-it' })
    const rows = inbox.body.data as { id: number; emailAddress: string; employeeName: string; phone: string; department: string; birthDate: string; canPick: boolean }[]
    const ours = rows.filter((row) => [address('C.One'), address('C.Three')].includes(row.emailAddress))
    const beforeHandover = await server.call('/email-provisioning/computers/completed-handovers', { token: 't-it' })
    expect((beforeHandover.body.data as { id: number }[]).some((row) => row.id === ours[0]?.id)).toBe(false)
    expect(ours).toHaveLength(2)
    expect(ours[0]).toMatchObject({ phone: '0812345678', department: 'Accounting', birthDate: '2000-02-29' })
    expect(ours.map((row) => row.employeeName).sort()).toEqual(['One Employee', 'Three Employee'])
    expect(ours.map((row) => row.id)).toEqual([...ours.map((row) => row.id)].sort((a, b) => a - b))
    const juniorInbox = await server.call('/email-provisioning/computers/requests', { token: 't-it2' })
    expect((juniorInbox.body.data as { id: number }[]).map((row) => row.id)).toEqual(rows.map((row) => row.id))

    const blockedId = await raise('t-hr2', [needsComputer('C.Four', 'Four Employee')])
    const blocked = await server.call(`/email-provisioning/requests/${blockedId}/submit`, { token: 't-hr2', method: 'POST' })
    expect(blocked.status).toBe(409)

    // Passwords appear only after successful mailbox creation, and survive a
    // fresh IT read without exposing ciphertext, plaintext storage or HR reads.
    expect(ours[0]).toHaveProperty('initialPassword', null)
    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: {}
    })
    expect(run.status).toBe(200)
    const created = (run.body.data as { mailboxes: { address: string; password: string }[] }).mailboxes
    const refreshed = await server.call('/email-provisioning/computers/requests', { token: 't-it2' })
    expect(refreshed.headers.get('cache-control')).toBe('no-store')
    const refreshedRows = refreshed.body.data as { emailAddress: string; initialPassword: string }[]
    for (const row of ours) {
      const password = created.find((mailbox) => mailbox.address === row.emailAddress)!.password
      const visible = refreshedRows.find((entry) => entry.emailAddress === row.emailAddress)!
      expect(visible.initialPassword).toBe(password)
      expect(visible).not.toHaveProperty('encryptedPassword')
      const stored = await server.db.query<{ encrypted_email_password: string }>(
        'SELECT encrypted_email_password FROM it_computer_requests WHERE id = $1', [row.id]
      )
      expect(stored[0]!.encrypted_email_password).toMatch(/^v1\./)
      expect(stored[0]!.encrypted_email_password).not.toContain(password)
      const audit = await server.db.query('SELECT id FROM audit_logs WHERE after::text LIKE $1 OR before::text LIKE $1', [`%${password}%`])
      expect(audit).toHaveLength(0)
      const hrRead = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr' })
      expect(JSON.stringify(hrRead.body)).not.toContain(password)
    }
    for (const token of ['t-hr', 't-legal']) {
      expect((await server.call('/email-provisioning/computers/requests', { token })).status).toBe(403)
    }
    mail.reset()

    const unpickedDone = await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/fulfill`, { token: 't-it', method: 'POST' })
    expect(unpickedDone.status).toBe(409)
    const picked = await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/pick`, { token: 't-it2', method: 'POST' })
    expect(picked.body.data).toMatchObject({ canPick: false, canResolve: true, pickedBy: { displayName: 'Junior IT' } })
    const doublePick = await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/pick`, { token: 't-it3', method: 'POST' })
    expect(doublePick.status).toBe(409)
    const strangerDone = await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/fulfill`, { token: 't-it3', method: 'POST' })
    expect(strangerDone.status).toBe(403)
    expect((await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/fulfill`, { token: 't-it2', method: 'POST' })).status).toBe(409)
    const ready = await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/ready`, { token: 't-it2', method: 'POST' })
    expect(ready.body.data).toMatchObject({ status: 'READY', handledAt: null })
    expect((await server.call('/email-provisioning/computers/availability', { token: 't-hr' })).body.data).toMatchObject({ onHand: 2, reserved: 2, available: 0 })
    await assignAvailableComputer()
    const handled = await server.call(`/email-provisioning/computers/requests/${ours[0]!.id}/fulfill`, { token: 't-it2', method: 'POST' })
    expect(handled.body.data).toMatchObject({ status: 'FULFILLED' })
    const signatureSource = await server.call('/email-provisioning/computers/completed-handovers', { token: 't-it2' })
    expect(signatureSource.status).toBe(200)
    const handover = (signatureSource.body.data as Record<string, unknown>[]).find((row) => row.id === ours[0]!.id)
    expect(handover).toMatchObject({
      employeeName: 'One Employee', emailAddress: address('C.One'), mobile: '0812345678', department: 'Accounting'
    })
    expect(handover).toHaveProperty('handledAt')
    expect(handover).not.toHaveProperty('initialPassword')
    expect(JSON.stringify(signatureSource.body)).not.toContain(created[0]!.password)
    const afterFulfill = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    expect(afterFulfill.body.data).toMatchObject({ onHand: 1, reserved: 1, available: 0 })
    await server.call(`/email-provisioning/computers/requests/${ours[1]!.id}/pick`, { token: 't-it2', method: 'POST' })
    const missingReason = await server.call(`/email-provisioning/computers/requests/${ours[1]!.id}/unable`, { token: 't-it2', method: 'POST', body: { reason: ' ' } })
    expect(missingReason.status).toBe(400)
    const strangerUnable = await server.call(`/email-provisioning/computers/requests/${ours[1]!.id}/unable`, { token: 't-it3', method: 'POST', body: { reason: 'No device' } })
    expect(strangerUnable.status).toBe(403)
    const unable = await server.call(`/email-provisioning/computers/requests/${ours[1]!.id}/unable`, { token: 't-it', method: 'POST', body: { reason: 'Device failed inspection' } })
    expect(unable.body.data).toMatchObject({ status: 'UNABLE', failureReason: 'Device failed inspection' })
    const afterCancel = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    expect(afterCancel.body.data).toMatchObject({ onHand: 1, reserved: 0, available: 1 })
  })

  it('does not allocate the last computer to two HR operators', async () => {
    const first = await raise('t-hr', [needsComputer('C.Race1', 'Race One')])
    const second = await raise('t-hr2', [needsComputer('C.Race2', 'Race Two')])
    const answers = await Promise.all([
      server.call(`/email-provisioning/requests/${first}/submit`, { token: 't-hr', method: 'POST' }),
      server.call(`/email-provisioning/requests/${second}/submit`, { token: 't-hr2', method: 'POST' })
    ])
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    const remaining = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    expect(remaining.body.data).toMatchObject({ onHand: 1, reserved: 1, available: 0 })
  })

  it('does not retain generated passwords when creation fails or the mailbox already exists', async () => {
    await ensureComputerCount(3)
    mail.reset()
    mail.answer(address('C.Exists'), { kind: 'duplicate', message: 'mailbox exists' })
    mail.answer(address('C.Refused'), { kind: 'refused', message: 'creation refused' })
    const id = await submitted('t-hr', [needsComputer('C.Exists', 'Existing Mailbox'), needsComputer('C.Refused', 'Refused Mailbox')])
    const run = await server.call(`/email-provisioning/requests/${id}/provision`, { token: 't-hr', method: 'POST', body: {} })
    expect(run.status).toBe(200)
    const inbox = await server.call('/email-provisioning/computers/requests', { token: 't-it' })
    const rows = (inbox.body.data as { emailAddress: string; initialPassword: string | null }[])
      .filter((row) => [address('C.Exists'), address('C.Refused')].includes(row.emailAddress))
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.initialPassword === null)).toBe(true)
    mail.reset()
  })
})

describe('general details after mailbox creation', () => {
  it('edits a new mailbox without a directory employee and creates or cancels its IT request', async () => {
    const before = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    await ensureComputerCount((before.body.data as { reserved: number }).reserved + 3)
    const id = await submitted('t-hr', [{ ...line('Details.New', 'New Colleague'), computerChoice: 'EXISTING' }])
    const run = await server.call(`/email-provisioning/requests/${id}/provision`, { token: 't-hr', method: 'POST', body: {} })
    expect(run.status).toBe(200)
    const item = (run.body.data as { request: { items: { id: number; status: string }[] } }).request.items[0]!
    expect(item.status).toBe('CREATED')
    const path = `/email-provisioning/requests/${id}/items/${item.id}/details`
    const details = { jobTitle: 'Analyst', department: 'Finance', startDate: '2026-10-20',
      birthDate: '2000-02-29', phone: '0812345678', computerChoice: 'REQUEST_IT' }
    expect((await server.call(path, { token: 't-it', method: 'PATCH', body: details })).status).toBe(403)
    const saved = await server.call(path, { token: 't-hr', method: 'PATCH', body: details })
    expect(saved.status, JSON.stringify(saved.body.error)).toBe(200)
    expect((saved.body.data as { items: Record<string, unknown>[] }).items[0]).toMatchObject({
      ...details, status: 'CREATED', computerRequestStatus: 'REQUESTED'
    })
    const inbox = await server.call('/email-provisioning/computers/requests', { token: 't-it' })
    const computer = (inbox.body.data as { id: number; emailAddress: string; department: string; initialPassword: string | null }[])
      .find((row) => row.emailAddress === address('Details.New'))!
    expect(computer).toMatchObject({ department: 'Finance', initialPassword: null })
    const changed = await server.call(path, { token: 't-hr', method: 'PATCH', body: { ...details, department: 'Legal' } })
    expect(changed.status).toBe(200)
    const refreshed = await server.call('/email-provisioning/computers/requests', { token: 't-it' })
    expect((refreshed.body.data as { id: number; department: string }[]).find((row) => row.id === computer.id)?.department).toBe('Legal')
    const cancelled = await server.call(path, { token: 't-hr', method: 'PATCH', body: { ...details, computerChoice: 'EXISTING' } })
    expect(cancelled.status).toBe(200)
    expect((cancelled.body.data as { items: { computerRequestStatus: string }[] }).items[0]?.computerRequestStatus).toBe('CANCELLED')
    const reread = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr' })
    expect(JSON.stringify(reread.body)).not.toContain('password')
    await expect(server.db.transaction({ userId: null }, (client) => client.query(
      'UPDATE provisioning_items SET email_address = $2 WHERE id = $1', [item.id, address('Details.Other')]
    ))).rejects.toThrow()
    mail.reset()
  })

  it('does not cancel an IT request after IT has picked it', async () => {
    const before = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    await ensureComputerCount((before.body.data as { reserved: number }).reserved + 3)
    const id = await submitted('t-hr', [{ ...line('Details.Picked', 'Picked Colleague'), computerChoice: 'REQUEST_IT',
      phone: '0812345678', department: 'HR', birthDate: '2001-01-01' }])
    const run = await server.call(`/email-provisioning/requests/${id}/provision`, { token: 't-hr', method: 'POST', body: {} })
    const itemId = (run.body.data as { request: { items: { id: number }[] } }).request.items[0]!.id
    const inbox = await server.call('/email-provisioning/computers/requests', { token: 't-it' })
    const computer = (inbox.body.data as { id: number; emailAddress: string }[]).find((row) => row.emailAddress === address('Details.Picked'))!
    await server.call(`/email-provisioning/computers/requests/${computer.id}/pick`, { token: 't-it', method: 'POST' })
    const blocked = await server.call(`/email-provisioning/requests/${id}/items/${itemId}/details`, {
      token: 't-hr', method: 'PATCH', body: { computerChoice: 'EXISTING', jobTitle: 'Analyst' }
    })
    expect(blocked.status).toBe(409)
    mail.reset()
  })
})

describe('raising a request', () => {
  it('can replace a draft under the application role and preserves submitted lines', async () => {
    const id = await raise('t-hr', [line('Edit.First', 'First Person')])
    const edit = await server.call(`/email-provisioning/requests/${id}`, {
      token: 't-hr', method: 'PATCH', body: { items: [line('Edit.Second', 'Second Person')] }
    })
    expect(edit.status, JSON.stringify(edit.body.error)).toBe(200)
    expect((edit.body.data as { items: { address: string }[] }).items.map((item) => item.address)).toEqual([address('Edit.Second')])
    await server.call(`/email-provisioning/requests/${id}/submit`, { token: 't-hr', method: 'POST' })
    await expect(server.db.transaction({ userId: null }, (client) =>
      client.query('DELETE FROM provisioning_items WHERE request_id = $1', [id]))).rejects.toThrow()
  })
  it('records who asked and leaves every line waiting', async () => {
    const id = await raise('t-hr', [line('S.Marisa', 'Marisa Samakkasettakorn'), line('N.Surasak', 'Surasak Nakngam')])
    const read = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr' })
    expect(read.body.data).toMatchObject({
      status: 'DRAFT',
      requestedBy: { displayName: 'Hana HR' },
      requesterDepartment: { code: 'HR' },
      counts: { total: 2, pending: 2, created: 0 }
    })
    expect(mail.calls).toHaveLength(0)
  })

  it('refuses an address on somebody else’s domain', async () => {
    const refused = await server.call('/email-provisioning/requests', {
      token: 't-hr',
      method: 'POST',
      body: { items: [{ address: 'S.Marisa@tokyoconsultingfirm.com', displayName: 'Marisa S' }] }
    })
    expect(refused.status).toBe(400)
    expect(refused.body.error?.message).toContain(DOMAIN)
  })

  it('records the selected IAPF DirectAdmin service and enforces its domain', async () => {
    const created = await server.call('/email-provisioning/requests', {
      token: 't-hr',
      method: 'POST',
      body: {
        serviceId: IAPF_SERVICE,
        items: [{ address: `A.Anan@${IAPF_DOMAIN}`, displayName: 'Anan Aree' }]
      }
    })
    expect(created.status, JSON.stringify(created.body.error)).toBe(201)
    expect(created.body.data).toMatchObject({ serviceId: IAPF_SERVICE })

    const wrongDomain = await server.call('/email-provisioning/requests', {
      token: 't-hr',
      method: 'POST',
      body: {
        serviceId: IAPF_SERVICE,
        items: [{ address: address('A.Anan'), displayName: 'Anan Aree' }]
      }
    })
    expect(wrongDomain.status).toBe(400)
    expect(wrongDomain.body.error?.message).toContain(IAPF_DOMAIN)
  })

  it('refuses the same person twice in one request', async () => {
    const refused = await server.call('/email-provisioning/requests', {
      token: 't-hr',
      method: 'POST',
      body: { items: [line('S.Marisa', 'Marisa S'), line('s.marisa', 'Marisa S again')] }
    })
    expect(refused.status).toBe(400)
    expect(refused.body.error?.message).toMatch(/twice/i)
  })

  it('refuses somebody the directory has not placed in a department', async () => {
    const refused = await server.call('/email-provisioning/requests', {
      token: 't-nowhere',
      method: 'POST',
      body: { items: [line('X.Test', 'Test Person')] }
    })
    expect(refused.status).toBe(403)
  })

  it('keeps the HR workflow closed to other departments', async () => {
    const refused = await server.call('/email-provisioning/requests', {
      token: 't-legal',
      method: 'POST',
      body: { items: [line('X.Legal', 'Legal Person')] }
    })
    expect(refused.status).toBe(403)
    expect(refused.body.error?.message).toMatch(/department/i)
  })

  it('shows the problems before anything is sent, and creates nothing', async () => {
    const id = await raise('t-hr', [line('P.Preview', 'Preview Person')])
    mail.existing = [address('P.Preview')]

    const asHr = await server.call(`/email-provisioning/requests/${id}/preview`, { token: 't-hr', method: 'POST' })
    expect(asHr.status).toBe(200)
    expect(asHr.body.data).toMatchObject({ checkedAgainstProvider: true })

    const withCredential = await server.call(`/email-provisioning/requests/${id}/preview`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(withCredential.body.data).toMatchObject({ checkedAgainstProvider: true })
    expect((withCredential.body.data as { tokenMinutesLeft: number }).tokenMinutesLeft).toBeGreaterThan(0)
    const lines = (withCredential.body.data as { lines: { warnings: string[] }[] }).lines
    expect(lines[0]!.warnings.join(' ')).toMatch(/already exists/i)
    expect(mail.calls).toHaveLength(0)
    mail.existing = []
  })
})

describe('who may do what', () => {
  it('reads how long IT’s saved token has left, so a long batch is not started on the end of one', async () => {
    const id = await raise('t-hr', [line('E.Expiry', 'Expiry Person')])
    const checked = await server.call(`/email-provisioning/requests/${id}/preview`, {
      token: 't-hr', method: 'POST', body: {}
    })
    expect((checked.body.data as { tokenMinutesLeft: number }).tokenMinutesLeft).toBeGreaterThan(0)
  })

  it('does not let IT create the mailboxes, whatever token they paste', async () => {
    const id = await submitted('t-hr', [line('F.Forbidden', 'Forbidden Person')])
    const refused = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-it', method: 'POST', body: { token: TOKEN }
    })
    expect(refused.status).toBe(403)
    expect(refused.body.error?.message).toMatch(/department/i)
    expect(mail.calls).toHaveLength(0)
  })

  it('runs without asking HR for a token', async () => {
    mail.reset()
    const id = await submitted('t-hr', [line('T.Tokenless', 'Tokenless Person')])
    const created = await server.call(`/email-provisioning/requests/${id}/provision`, { token: 't-hr', method: 'POST', body: {} })
    expect(created.status).toBe(200)
    expect(mail.calls.map((call) => call.address)).toEqual([address('T.Tokenless')])
  })

  it('keeps one department’s request out of another department’s sight', async () => {
    const id = await submitted('t-hr', [line('H.Hidden', 'Hidden Person')])
    const outsider = await server.call(`/email-provisioning/requests/${id}`, { token: 't-legal' })
    // The department policy rejects the program before looking up the request.
    expect(outsider.status).toBe(403)

    const colleague = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr2' })
    expect(colleague.status).toBe(200)

    const it = await server.call(`/email-provisioning/requests/${id}`, { token: 't-it' })
    expect(it.status).toBe(403)
  })

  it('marks a request as the asking department’s own, and only theirs', async () => {
    const id = await submitted('t-hr', [line('M.Mine', 'Mine Person')])

    const asHr = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr' })
    expect((asHr.body.data as { mine: boolean }).mine).toBe(true)
    // A colleague in the same department counts: the request is the
    // department's, not one person's.
    const asColleague = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr2' })
    expect((asColleague.body.data as { mine: boolean }).mine).toBe(true)

    // IT is outside the HR-only workflow and cannot see or withdraw it.
    const asIt = await server.call(`/email-provisioning/requests/${id}`, { token: 't-it' })
    expect(asIt.status).toBe(403)
    const withdrawn = await server.call(`/email-provisioning/requests/${id}/cancel`, { token: 't-it', method: 'POST', body: {} })
    expect(withdrawn.status).toBe(403)
  })

  it('offers the complete workflow to HR and none of it to IT', async () => {
    const hr = await server.call('/email-provisioning/settings', { token: 't-hr' })
    expect(hr.body.data).toMatchObject({ mayRequest: true, mayProvision: true, requiresOperatorToken: false, domain: DOMAIN })
    expect((hr.body.data as { services: { domain: string }[] }).services.map((service) => service.domain)).toEqual([
      DOMAIN, IAPF_DOMAIN
    ])
    const it = await server.call('/email-provisioning/settings', { token: 't-it' })
    expect(it.status).toBe(403)
    const itList = await server.call('/email-provisioning/requests', { token: 't-it' })
    expect(itList.status).toBe(403)
  })

  it('checks a provider and returns its live mailbox list without exposing credentials', async () => {
    mail.reset()
    mail.existing = [address('Z.Last'), address('A.First')]

    const needsToken = await server.call('/email-provisioning/services/1015571/connection', {
      token: 't-hr', method: 'POST', body: {}
    })
    expect(needsToken.body.data).toMatchObject({ state: 'READY', ready: true, mailboxCount: 2 })

    const ready = await server.call('/email-provisioning/services/1015571/connection', {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(ready.status, JSON.stringify(ready.body.error)).toBe(200)
    expect(ready.body.data).toMatchObject({ state: 'READY', ready: true, mailboxCount: 2 })
    expect(JSON.stringify(ready.body.data)).not.toContain(TOKEN)

    const list = await server.call('/email-provisioning/services/1015571/mailboxes', {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(list.status, JSON.stringify(list.body.error)).toBe(200)
    expect((list.body.data as { addresses: string[] }).addresses).toEqual([address('A.First'), address('Z.Last')])
    expect(JSON.stringify(list.body.data)).not.toContain(TOKEN)

    const outsideHr = await server.call('/email-provisioning/services/1015571/mailboxes', {
      token: 't-it', method: 'POST', body: { token: TOKEN }
    })
    expect(outsideHr.status).toBe(403)
  })
})

describe('creating the mailboxes', () => {
  it('runs an IAPF request through its DirectAdmin service policy', async () => {
    mail.reset()
    const configured = await server.call('/configuration-reminders/directadmin-credential', {
      token: 't-it', method: 'PUT', body: { login: 'mailadmin', loginKey: 'key-for-test' }
    })
    expect(configured.status, JSON.stringify(configured.body.error)).toBe(200)
    const created = await server.call('/email-provisioning/requests', {
      token: 't-hr', method: 'POST', body: {
        serviceId: IAPF_SERVICE,
        items: [{ address: `I.Iapf@${IAPF_DOMAIN}`, displayName: 'Iapf Person' }]
      }
    })
    const id = (created.body.data as { id: number }).id
    await server.call(`/email-provisioning/requests/${id}/submit`, { token: 't-hr', method: 'POST' })
    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: {}
    })

    expect(run.status, JSON.stringify(run.body.error)).toBe(200)
    expect(run.body.data).toMatchObject({ passwordChangeRequired: false })
    expect(mail.calls[0]).toMatchObject({
      address: `I.Iapf@${IAPF_DOMAIN}`,
      mustChangePassword: false,
      quotaBytes: 0
    })
    expect((run.body.data as { notification: { body: string } }).notification.body).toContain('initial password')
    const leaked = await server.db.query<{ found: string }>(
      `SELECT count(*)::text AS found FROM configuration_reminders WHERE encrypted_payload LIKE '%key-for-test%'`
    )
    expect(leaked[0]!.found).toBe('0')
  })

  it('claims a request only once when two operators start together', async () => {
    mail.reset()
    const id = await submitted('t-hr', [line('Race.One', 'Race One'), line('Race.Two', 'Race Two')])
    const runs = await Promise.all([1, 2].map(() => server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })))
    expect(runs.map((run) => run.status).sort()).toEqual([200, 409])
    expect(mail.calls.map((call) => call.address)).toEqual([address('Race.One'), address('Race.Two')])
    expect(runs.find((run) => run.status === 200)!.headers.get('cache-control')).toBe('no-store')
  })
  it('opens one mailbox per person, each with its own one-time password', async () => {
    mail.reset()
    const id = await submitted('t-hr', [line('A.Anan', 'Anan Aree'), line('B.Bua', 'Bua Boon')], 'September intake')

    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(run.status, JSON.stringify(run.body.error)).toBe(200)

    const result = run.body.data as {
      request: { status: string; counts: { created: number }; reviewedBy: { displayName: string } }
      mailboxes: { address: string; status: string; password?: string }[]
      notification: { body: string; includesPasswords: boolean }
      halted: unknown
    }
    expect(result.request.status).toBe('COMPLETED')
    expect(result.request.counts.created).toBe(2)
    expect(result.request.reviewedBy.displayName).toBe('Hana HR')
    expect(result.halted).toBeNull()

    // Every payload the vendor was sent: the right address, a password that
    // meets the policy, one-time, and the customer's quota.
    expect(mail.calls.map((call) => call.address)).toEqual([address('A.Anan'), address('B.Bua')])
    for (const call of mail.calls) {
      expect(call.mustChangePassword).toBe(true)
      expect(call.quotaBytes).toBe(0)
      expect(call.password).toHaveLength(16)
    }
    expect(mail.calls[0]!.password).not.toBe(mail.calls[1]!.password)

    // The passwords come back once, here, in the note HR hands over.
    expect(result.notification.includesPasswords).toBe(true)
    for (const call of mail.calls) expect(result.notification.body).toContain(call.password)
    expect(result.mailboxes.every((mailbox) => mailbox.status === 'CREATED' && mailbox.password)).toBe(true)
  })

  it('never stores a password, anywhere', async () => {
    const password = mail.calls.at(-1)!.password
    for (const [table, column] of [
      ['provisioning_items', 'email_address'],
      ['provisioning_requests', 'note']
    ] as const) {
      const rows = await server.db.query<{ found: string }>(
        `SELECT count(*)::text AS found FROM ${table} WHERE ${table}::text LIKE $1`,
        [`%${password}%`]
      )
      expect(rows[0]!.found, `${table}.${column}`).toBe('0')
    }
    const audit = await server.db.query<{ found: string }>(
      `SELECT count(*)::text AS found FROM audit_logs WHERE after::text LIKE $1 OR before::text LIKE $1`,
      [`%${password}%`]
    )
    expect(audit[0]!.found).toBe('0')

    // And the note, read back later, does not have it either.
    const requests = await server.call('/email-provisioning/requests?status=COMPLETED', { token: 't-hr' })
    const id = (requests.body.data as { id: number }[])[0]!.id
    const note = await server.call(`/email-provisioning/requests/${id}/notification`, { token: 't-hr' })
    expect((note.body.data as { includesPasswords: boolean }).includesPasswords).toBe(false)
    expect((note.body.data as { body: string }).body).not.toContain(password)
    expect((note.body.data as { body: string }).body).toMatch(/not included in this copy/i)
  })

  it('records the run in the audit log, without the password or the token', async () => {
    const rows = await server.db.query<{ action: string; after: unknown }>(
      `SELECT action, after FROM audit_logs WHERE entity IN ('provisioning_request', 'provisioning_item') ORDER BY id`
    )
    const actions = rows.map((row) => row.action)
    expect(actions).toContain('request.submit')
    expect(actions).toContain('request.provision')
    expect(actions).not.toContain('request.approve')
    expect(actions).toContain('mailbox.create')
    expect(JSON.stringify(rows)).not.toContain(TOKEN)
  })

  it('leaves one person’s failure as one person’s failure', async () => {
    mail.reset()
    mail.answer(address('D.Duplicate'), { kind: 'duplicate', message: 'mailbox exists' })
    mail.answer(address('E.Error'), { kind: 'refused', message: 'the name is not allowed' })
    const id = await submitted('t-hr', [
      line('C.Good', 'Chai Good'),
      line('D.Duplicate', 'Duang Duplicate'),
      line('E.Error', 'Eak Error')
    ])

    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    const result = run.body.data as {
      request: { status: string; counts: Record<string, number>; items: { address: string; status: string; error: string | null }[] }
      notification: { body: string }
    }
    // All three were attempted: a refusal in the middle does not end the run.
    expect(mail.calls).toHaveLength(3)
    expect(result.request.status).toBe('PARTIAL')
    expect(result.request.counts).toMatchObject({ created: 1, skipped: 1, failed: 1, pending: 0 })
    const failed = result.request.items.find((item) => item.status === 'FAILED')!
    expect(failed.error).toContain('the name is not allowed')
    expect(result.notification.body).toContain('the name is not allowed')
  })

  it('does not create a mailbox twice, and retries the one that failed', async () => {
    const requests = await server.call('/email-provisioning/requests?status=PARTIAL', { token: 't-hr' })
    const id = (requests.body.data as { id: number }[])[0]!.id
    mail.reset()

    const again = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(again.status).toBe(200)
    // Only the failed line is attempted: the created one is left alone and so
    // is the one the vendor said already exists.
    expect(mail.calls.map((call) => call.address)).toEqual([address('E.Error')])
    expect((again.body.data as { request: { status: string } }).request.status).toBe('COMPLETED')
  })

  it('stops where it stands when the token expires, and leaves the rest to run', async () => {
    mail.reset()
    mail.answer(address('G.Gone'), { kind: 'unauthorized', message: 'The mail provider no longer accepts that token.' })
    const id = await submitted('t-hr', [line('F.First', 'First Person'), line('G.Gone', 'Gone Person'), line('H.Last', 'Last Person')])

    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(run.status).toBe(200)
    const result = run.body.data as {
      request: { status: string; counts: Record<string, number> }
      halted: { reason: string; message: string }
    }
    // The third was never attempted — that is the point of stopping.
    expect(mail.calls.map((call) => call.address)).toEqual([address('F.First'), address('G.Gone')])
    expect(result.halted.reason).toBe('UNAUTHORIZED')
    expect(result.request.status).toBe('PARTIAL')
    expect(result.request.counts).toMatchObject({ created: 1, pending: 2 })

    // A fresh token finishes it.
    mail.reset()
    const rest = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: 'dddd.eeee.ffff' }
    })
    expect(mail.calls.map((call) => call.address)).toEqual([address('G.Gone'), address('H.Last')])
    expect((rest.body.data as { request: { status: string } }).request.status).toBe('COMPLETED')
  })

  it('answers an expired token with 401 when nothing was created at all', async () => {
    mail.reset()
    mail.answer(address('Z.Zero'), { kind: 'unauthorized', message: 'The mail provider no longer accepts that token.' })
    const id = await submitted('t-hr', [line('Z.Zero', 'Zero Person')])

    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(run.status).toBe(401)

    // And the request is still runnable: nothing was consumed by the attempt.
    const read = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr' })
    expect(read.body.data).toMatchObject({ status: 'FAILED', counts: { pending: 1 } })
  })
})

describe('turning a request down', () => {
  it('lets HR close an invalid checked batch with a reason, and nothing is created', async () => {
    mail.reset()
    const id = await submitted('t-hr', [line('R.Reject', 'Reject Person')])
    const rejected = await server.call(`/email-provisioning/requests/${id}/reject`, {
      token: 't-hr', method: 'POST', body: { reason: 'This person already has a mailbox under another name.' }
    })
    expect(rejected.status).toBe(200)
    expect(rejected.body.data).toMatchObject({ status: 'REJECTED', reviewedBy: { displayName: 'Hana HR' } })

    const asHr = await server.call(`/email-provisioning/requests/${id}`, { token: 't-hr' })
    expect((asHr.body.data as { reviewNote: string }).reviewNote).toContain('already has a mailbox')

    const run = await server.call(`/email-provisioning/requests/${id}/provision`, {
      token: 't-hr', method: 'POST', body: { token: TOKEN }
    })
    expect(run.status).toBe(409)
    expect(mail.calls).toHaveLength(0)
  })

  it('does not let IT reject an HR batch, while HR can withdraw it', async () => {
    const id = await submitted('t-hr', [line('W.Withdraw', 'Withdraw Person')])
    expect(
      (await server.call(`/email-provisioning/requests/${id}/reject`, { token: 't-it', method: 'POST', body: { reason: 'no' } })).status
    ).toBe(403)
    const cancelled = await server.call(`/email-provisioning/requests/${id}/cancel`, { token: 't-hr', method: 'POST', body: {} })
    expect(cancelled.body.data).toMatchObject({ status: 'CANCELLED' })
  })

  it('will not change a request once it has been submitted', async () => {
    const id = await submitted('t-hr', [line('L.Locked', 'Locked Person')])
    const edited = await server.call(`/email-provisioning/requests/${id}`, {
      token: 't-hr', method: 'PATCH', body: { items: [line('L.Locked', 'Different Name')] }
    })
    expect(edited.status).toBe(409)
  })
})

describe('live computer request feed', () => {
  it('notifies every HR subscriber when IT marks ready, retains stock, and closes only after collection', async () => {
    const current = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    await ensureComputerCount((current.body.data as { reserved: number }).reserved + 2)
    await submitted('t-hr', [{ ...line('Ready.Pickup', 'Ready Pickup Employee'), computerChoice: 'REQUEST_IT', phone: '0000000000', department: 'Accounting', birthDate: '2000-02-29' }])
    const list = await server.call('/email-provisioning/computers/requests', { token: 't-it2' })
    const row = (list.body.data as { id: number; employeeName: string; emailAddress: string }[]).find(row => row.employeeName === 'Ready Pickup Employee')!
    const action = (name: string, token = 't-it2') => server.call(`/email-provisioning/computers/requests/${row.id}/${name}`, { token, method: 'POST' })
    expect((await action('ready')).status).toBe(409)
    expect((await action('pick')).status).toBe(200)
    expect((await action('fulfill')).status).toBe(409)
    expect((await action('ready', 't-it3')).status).toBe(403)
    expect((await action('ready', 't-hr')).status).toBe(403)
    type Feed = { revision: string; notify: boolean; notifyPickup: boolean; requests: { id: number; employeeName: string; emailAddress: string; status: string; readyAt: string }[] }
    const before = (await server.call('/email-provisioning/computers/updates', { token: 't-hr' })).body.data as Feed
    expect(before.requests.some(item => item.id === row.id)).toBe(false)
    const stock = (await server.call('/email-provisioning/computers/availability', { token: 't-hr' })).body.data as { onHand: number; reserved: number; available: number }
    const watching = ['t-hr', 't-hr2'].map(token => server.call(`/email-provisioning/computers/updates?revision=${before.revision}`, { token }))
    const racing = await Promise.all([action('ready'), action('ready')])
    expect(racing.map(answer => answer.status).sort()).toEqual([200, 409])
    for (const answer of await Promise.all(watching)) {
      expect(answer.status).toBe(200)
      const feed = answer.body.data as Feed
      expect(feed).toMatchObject({ notify: false, notifyPickup: true })
      expect(feed.requests.every(item => item.status === 'READY')).toBe(true)
      expect(feed.requests.find(item => item.id === row.id)).toMatchObject({ employeeName: row.employeeName, emailAddress: row.emailAddress, status: 'READY', readyAt: expect.any(String) })
      expect(JSON.stringify(feed)).not.toMatch(/password|Password|birthDate|phone/)
    }
    expect((await server.call('/email-provisioning/computers/availability', { token: 't-hr' })).body.data).toEqual(stock)
    // Reconnecting HR still has the pending pickup, including its email address.
    const ready = (await server.call('/email-provisioning/computers/updates', { token: 't-hr2' })).body.data as Feed
    expect(ready.requests.some(item => item.id === row.id)).toBe(true)
    expect((await action('fulfill', 't-hr')).status).toBe(403)
    expect((await action('fulfill', 't-it3')).status).toBe(403)
    const closing = server.call(`/email-provisioning/computers/updates?revision=${ready.revision}`, { token: 't-hr2' })
    await assignAvailableComputer()
    const finished = await Promise.all([action('fulfill'), action('fulfill')])
    expect(finished.map(answer => answer.status).sort()).toEqual([200, 409])
    expect(((await closing).body.data as Feed).requests.some(item => item.id === row.id)).toBe(false)
    expect((await server.call('/email-provisioning/computers/availability', { token: 't-hr' })).body.data).toEqual({ onHand: stock.onHand - 1, reserved: stock.reserved - 1, available: stock.available })
  }, 25000)

  it('wakes every IT subscriber after HR submits and after another IT employee picks', async () => {
    const current = await server.call('/email-provisioning/computers/availability', { token: 't-hr' })
    await ensureComputerCount((current.body.data as { reserved: number }).reserved + 2)
    const baseline = await server.call('/email-provisioning/computers/updates', { token: 't-it2' })
    expect(baseline.status).toBe(200)
    const previous = (baseline.body.data as { revision: string }).revision
    const listeners = ['t-it2', 't-it3'].map(token => server.call(`/email-provisioning/computers/updates?revision=${previous}`, { token }))
    await submitted('t-hr', [{ ...line('Live.Feed', 'Live Feed Employee'), computerChoice: 'REQUEST_IT', phone: '0000000000', department: 'Accounting', birthDate: '2000-02-29' }])
    const received = await Promise.all(listeners)
    type Feed = { revision: string; notify: boolean; requests: { id: number; employeeName: string; pickedBy: { displayName: string } | null }[] }
    const snapshots = received.map(answer => answer.body.data as Feed)
    expect(snapshots.every(snapshot => snapshot.notify && snapshot.revision !== previous)).toBe(true)
    expect(snapshots[0]!.revision).toBe(snapshots[1]!.revision)
    const row = snapshots[0]!.requests.find(row => row.employeeName === 'Live Feed Employee')!
    expect(row.pickedBy).toBeNull()
    for (const snapshot of snapshots) {
      expect(JSON.stringify(snapshot)).not.toMatch(/emailAddress|initialPassword|encrypted_email_password|birthDate|phone/)
    }
    const watchingB = server.call(`/email-provisioning/computers/updates?revision=${snapshots[1]!.revision}`, { token: 't-it3' })
    const picked = await server.call(`/email-provisioning/computers/requests/${row.id}/pick`, { token: 't-it2', method: 'POST' })
    expect(picked.status).toBe(200)
    const updated = (await watchingB).body.data as Feed
    expect(updated.requests.find(item => item.id === row.id)?.pickedBy?.displayName).toBe('Junior IT')
    expect((await server.call(`/email-provisioning/computers/requests/${row.id}/pick`, { token: 't-it3', method: 'POST' })).status).toBe(409)
  }, 20000)

  it('keeps the notification feed private to IT and HR', async () => {
    for (const token of ['t-legal', 't-nowhere']) {
      expect((await server.call('/email-provisioning/computers/updates', { token })).status).toBe(403)
    }
  })
})

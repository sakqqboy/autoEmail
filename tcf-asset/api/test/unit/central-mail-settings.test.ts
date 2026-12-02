import { describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  claim: vi.fn(), sent: vi.fn(), mark: vi.fn(), sending: vi.fn(), finish: vi.fn(),
  transport: vi.fn(), close: vi.fn(), send: vi.fn()
}))
vi.mock('nodemailer', () => ({ default: { createTransport: mocks.transport } }))
vi.mock('../../src/modules/mail-queue/mail-queue.repository.ts', () => ({
  claimNext: mocks.claim, wasSent: mocks.sent, markItem: mocks.mark,
  markSending: mocks.sending, finish: mocks.finish,
  cancellationRequested: async () => false, recover: async () => {}
}))
import { createCentralMailQueue } from '../../src/modules/mail-queue/mail-queue.service.ts'
describe('the shared SMTP queue', () => {
  it('loads the saved account when draining and keeps delivery sequential', async () => {
    const order: string[] = []
    const config = { enabled: true, host: 'saved.example.test', port: 587, encryption: 'starttls' as const,
      username: 'shared@example.test', password: 'fixture-only', delayMs: 0 }
    mocks.transport.mockReturnValue({ sendMail: mocks.send, close: mocks.close })
    mocks.claim.mockResolvedValueOnce({ id: 1, senderEmail: 'sender@example.test', senderName: 'Sender',
      delayMs: 0, items: [1, 2].map(id => ({ id, status: 'PENDING', attachmentStoredName: `${id}.pdf`,
        attachmentSha256: 'hash', dedupeKey: `${id}`, recipientEmail: `${id}@example.test` }))
    }).mockResolvedValue(null)
    mocks.sent.mockResolvedValue(false)
    mocks.send.mockImplementation(async (mail) => {
      order.push('start:' + mail.to)
      // This mock never reads the attachment or connects to a mail server.
      mail.attachments[0].content.on('error', () => {}).destroy()
      await new Promise(resolve => setTimeout(resolve, 5))
      order.push('end:' + mail.to)
    })
    const queue = createCentralMailQueue({ db: {} as never, smtp: { ...config, enabled: false },
      loadSmtp: async () => config, dataDir: 'test-fixture-data' })
    expect(await queue.isEnabled()).toBe(true)
    queue.kick()
    await vi.waitFor(() => expect(mocks.close).toHaveBeenCalledOnce())
    expect(mocks.transport).toHaveBeenCalledWith(expect.objectContaining({
      host: config.host, auth: { user: config.username, pass: config.password }
    }))
    expect(order).toEqual(['start:1@example.test', 'end:1@example.test', 'start:2@example.test', 'end:2@example.test'])
    expect(mocks.mark).toHaveBeenCalledTimes(2)
    expect(mocks.finish).toHaveBeenCalledWith(expect.anything(), 1, false)
  })
})

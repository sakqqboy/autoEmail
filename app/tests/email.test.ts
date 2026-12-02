import { describe, expect, it, vi } from 'vitest'
import type { Employee, MatchedRow } from '@shared/types'
import { describeMailError } from '@core/email/errors'
import {
  sendAll,
  toSendQueue,
  type MailTransport,
  type OutgoingMessage,
  type SendDeps,
  type SendEvent
} from '@core/email/send'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function employee(id: string): Employee {
  return {
    sourceRow: 2,
    employeeId: id,
    email: `${id.toLowerCase()}@example.com`,
    fullName: `${id} Person`,
    firstName: id,
    lastName: 'Person'
  }
}

function readyRow(id: string): MatchedRow {
  return {
    employee: employee(id),
    status: 'READY',
    pdf: {
      fileName: `${id}_x.pdf`,
      employeeId: id,
      descriptor: `_${id}_Person`,
      period: { start: '2026-07-21', end: '2026-08-20' }
    },
    candidates: [],
    reason: ''
  }
}

function blockedRow(id: string, status: MatchedRow['status']): MatchedRow {
  return { employee: employee(id), status, pdf: null, candidates: [], reason: 'blocked' }
}

/** A transport that records exactly when each send starts and finishes. */
function recordingTransport(behaviour: (to: string) => Promise<void> = async () => {}) {
  const log: { to: string; phase: 'start' | 'end'; at: number }[] = []
  let inFlight = 0
  let maxInFlight = 0
  let tick = 0

  const transport: MailTransport = {
    async send(message) {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      log.push({ to: message.to, phase: 'start', at: tick++ })
      try {
        await behaviour(message.to)
      } finally {
        log.push({ to: message.to, phase: 'end', at: tick++ })
        inFlight -= 1
      }
    }
  }

  return { transport, log, get maxInFlight() { return maxInFlight } }
}

function deps(
  overrides: Partial<SendDeps<MatchedRow>> & { transport: MailTransport }
): SendDeps<MatchedRow> {
  return {
    // The loop no longer knows what makes a row sendable — each tool tells it.
    // This is Attendance Mail Sender's answer, which is what these rows are.
    isSendable: (row) => row.status === 'READY' && row.pdf !== null,
    buildMessage: (row): OutgoingMessage => ({
      to: row.employee.email,
      subject: 'subject',
      html: '<p>x</p>',
      text: 'x',
      attachmentPath: `D:/pdfs/${row.pdf?.fileName}`,
      attachmentName: row.pdf?.fileName ?? ''
    }),
    verifyAttachment: async () => {},
    delay: async () => {},
    delayMs: 0,
    onEvent: () => {},
    shouldStop: () => false,
    ...overrides
  }
}

// ---------------------------------------------------------------------------
// The rule that matters most
// ---------------------------------------------------------------------------

describe('sendAll — one at a time', () => {
  it('never has two messages in flight at once', async () => {
    const rec = recordingTransport(
      // Each send takes a few turns of the event loop, so an overlapping
      // implementation would be caught here.
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    )
    const rows = ['A', 'B', 'C', 'D'].map(readyRow)

    await sendAll(rows, deps({ transport: rec.transport }))

    expect(rec.maxInFlight).toBe(1)
    // Every start is immediately followed by its own end.
    for (let i = 0; i < rec.log.length; i += 2) {
      expect(rec.log[i]?.phase).toBe('start')
      expect(rec.log[i + 1]?.phase).toBe('end')
      expect(rec.log[i]?.to).toBe(rec.log[i + 1]?.to)
    }
  })

  it('sends in the order given', async () => {
    const rec = recordingTransport()
    const rows = ['A', 'B', 'C'].map(readyRow)

    await sendAll(rows, deps({ transport: rec.transport }))

    expect(rec.log.filter((e) => e.phase === 'start').map((e) => e.to)).toEqual([
      'a@example.com',
      'b@example.com',
      'c@example.com'
    ])
  })

  it('waits between messages but not after the last one', async () => {
    const delay = vi.fn(async () => {})
    const rec = recordingTransport()

    await sendAll(
      ['A', 'B', 'C'].map(readyRow),
      deps({ transport: rec.transport, delay, delayMs: 1000 })
    )

    expect(delay).toHaveBeenCalledTimes(2)
    expect(delay).toHaveBeenCalledWith(1000)
  })
})

// ---------------------------------------------------------------------------
// Continuing past a failure
// ---------------------------------------------------------------------------

describe('sendAll — failures', () => {
  it('keeps going after one fails and reports both sides', async () => {
    const rec = recordingTransport(async (to) => {
      if (to === 'b@example.com') throw Object.assign(new Error('nope'), { responseCode: 550 })
    })

    const outcome = await sendAll(
      ['A', 'B', 'C', 'D'].map(readyRow),
      deps({ transport: rec.transport })
    )

    expect(outcome.sent.map((r) => r.employee.employeeId)).toEqual(['A', 'C', 'D'])
    expect(outcome.failed).toHaveLength(1)
    expect(outcome.failed[0]?.row.employee.employeeId).toBe('B')
    expect(outcome.failed[0]?.failure.message).toContain('rejected this address')
  })

  it('never retries a failure by itself', async () => {
    const attempts: string[] = []
    const transport: MailTransport = {
      async send(message) {
        attempts.push(message.to)
        throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' })
      }
    }

    await sendAll(['A', 'B'].map(readyRow), deps({ transport }))

    expect(attempts).toEqual(['a@example.com', 'b@example.com'])
  })

  it('fails the row rather than the run when the attachment has vanished', async () => {
    const rec = recordingTransport()
    const outcome = await sendAll(
      ['A', 'B'].map(readyRow),
      deps({
        transport: rec.transport,
        verifyAttachment: async (path) => {
          if (path.includes('A_x.pdf')) {
            throw Object.assign(new Error('missing'), { code: 'ENOENT' })
          }
        }
      })
    )

    expect(outcome.failed[0]?.failure.message).toContain('could not be found')
    expect(outcome.sent).toHaveLength(1)
    // The message for A was never handed to the transport at all.
    expect(rec.log.every((e) => e.to !== 'a@example.com')).toBe(true)
  })

  it('refuses a row that is not READY even if one reaches the queue', async () => {
    const rec = recordingTransport()
    const outcome = await sendAll(
      [blockedRow('X', 'MISSING_PDF')],
      deps({ transport: rec.transport })
    )

    expect(outcome.sent).toHaveLength(0)
    expect(outcome.failed).toHaveLength(1)
    expect(rec.log).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Stopping
// ---------------------------------------------------------------------------

describe('sendAll — stopping', () => {
  it('stops between messages and reports what was left', async () => {
    let stop = false
    const rec = recordingTransport(async (to) => {
      if (to === 'b@example.com') stop = true
    })

    const outcome = await sendAll(
      ['A', 'B', 'C', 'D'].map(readyRow),
      deps({ transport: rec.transport, shouldStop: () => stop })
    )

    expect(outcome.stopped).toBe(true)
    expect(outcome.sent.map((r) => r.employee.employeeId)).toEqual(['A', 'B'])
    expect(outcome.skipped.map((r) => r.employee.employeeId)).toEqual(['C', 'D'])
  })

  it('never abandons a message it has already started', async () => {
    let stop = false
    const rec = recordingTransport(async () => {
      stop = true
      await new Promise((resolve) => setTimeout(resolve, 5))
    })

    await sendAll(['A', 'B'].map(readyRow), deps({ transport: rec.transport, shouldStop: () => stop }))

    // A started and finished; B was never begun.
    expect(rec.log.map((e) => `${e.to}:${e.phase}`)).toEqual([
      'a@example.com:start',
      'a@example.com:end'
    ])
  })
})

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

describe('sendAll — events', () => {
  it('announces each message before it goes and reports the result after', async () => {
    const events: SendEvent<MatchedRow>[] = []
    const rec = recordingTransport(async (to) => {
      if (to === 'b@example.com') throw Object.assign(new Error('x'), { code: 'EAUTH' })
    })

    await sendAll(
      ['A', 'B'].map(readyRow),
      deps({ transport: rec.transport, onEvent: (e) => events.push(e) })
    )

    expect(events.map((e) => e.type)).toEqual(['sending', 'sent', 'sending', 'failed'])
    expect(events[0]).toMatchObject({ index: 0, total: 2 })
    expect(events[3]).toMatchObject({ index: 1, total: 2 })
  })
})

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

/** Attendance Mail Sender's definition of a row that may be sent. */
const isReady = (row: MatchedRow): boolean => row.status === 'READY' && row.pdf !== null

describe('toSendQueue', () => {
  it('lets through only rows that matched cleanly', () => {
    const rows = [
      readyRow('A'),
      blockedRow('B', 'MISSING_PDF'),
      blockedRow('C', 'NAME_MISMATCH'),
      blockedRow('D', 'DUPLICATE_PDF'),
      readyRow('E')
    ]
    expect(toSendQueue(rows, isReady).map((r) => r.employee.employeeId)).toEqual(['A', 'E'])
  })

  it('drops a READY row that somehow lost its PDF', () => {
    const broken = { ...readyRow('A'), pdf: null }
    expect(toSendQueue([broken], isReady)).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Error wording
// ---------------------------------------------------------------------------

describe('describeMailError', () => {
  const cases: [unknown, string | RegExp, boolean][] = [
    [Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), /could not reach/i, true],
    [Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), /could not reach/i, true],
    [Object.assign(new Error('x'), { code: 'EAUTH' }), /rejected the sign-in/i, false],
    [Object.assign(new Error('x'), { responseCode: 535 }), /rejected the sign-in/i, false],
    [Object.assign(new Error('x'), { responseCode: 550 }), /rejected this address/i, false],
    [Object.assign(new Error('x'), { responseCode: 552 }), /too large/i, false],
    [Object.assign(new Error('x'), { responseCode: 421 }), /temporarily refusing/i, true],
    [Object.assign(new Error('x'), { code: 'ENOENT' }), /could not be found/i, false],
    [Object.assign(new Error('x'), { code: 'EBUSY' }), /open in another program/i, true],
    [Object.assign(new Error('x'), { code: 'ENOTFOUND' }), /address could not be found/i, true]
  ]

  it.each(cases)('explains %o in plain words', (error, expected, retryable) => {
    const failure = describeMailError(error)
    expect(failure.message).toMatch(expected)
    expect(failure.retryable).toBe(retryable)
  })

  it('never shows a raw code as the message', () => {
    for (const [error] of cases) {
      const failure = describeMailError(error)
      expect(failure.message).not.toMatch(/E[A-Z]{3,}/)
    }
  })

  it('keeps the raw text for the technical details', () => {
    const failure = describeMailError(
      Object.assign(new Error('connect ECONNREFUSED 1.2.3.4:587'), { code: 'ECONNREFUSED' })
    )
    expect(failure.detail).toContain('ECONNREFUSED')
    expect(failure.detail).toContain('1.2.3.4:587')
  })

  it('falls back rather than throwing on something unrecognised', () => {
    const failure = describeMailError(new Error('something odd'))
    expect(failure.message).toBe('The email could not be sent.')
    expect(failure.detail).toContain('something odd')
  })

  it('prefers a code over words that merely mention TLS', () => {
    const failure = describeMailError(
      Object.assign(new Error('tls handshake had a problem'), { code: 'ECONNREFUSED' })
    )
    expect(failure.message).toMatch(/could not reach/i)
  })
})

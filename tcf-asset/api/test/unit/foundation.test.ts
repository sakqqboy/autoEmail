/**
 * The small pieces the whole server leans on: the error table, the redaction
 * the log does, the version comparison the gate does, and what the
 * configuration refuses to start without.
 *
 * Each of these has a failure mode that is invisible until it matters — a
 * token in a log file, a client wrongly refused, a SQLSTATE answered as a 500.
 */
import { describe, expect, it } from 'vitest'
import { compareVersions } from '../../src/auth/middleware.ts'
import { capabilitiesOf, roleCodesOf } from '../../src/auth/permissions.ts'
import { ANNOUNCE_RANK, RANKS, mayAnnounce, rankOf } from '../../src/auth/rank.ts'
import type { RoleAssignmentRow } from '../../src/auth/identity.repository.ts'
import { ApiError, ERROR_CODES, fromDatabaseError, toApiError } from '../../src/common/errors.ts'
import { createLogger, redact } from '../../src/common/log.ts'
import { loadConfig, safeDatabaseLabel } from '../../src/config.ts'

describe('errors', () => {
  it('gives every code the status the contract gives it', () => {
    const statuses = ERROR_CODES.map((code) => new ApiError(code, 'x').status)
    expect(statuses).toEqual([400, 401, 403, 404, 409, 422, 422, 422, 422, 426, 429, 500, 503])
  })

  it.each([
    ['TA010', 'INSUFFICIENT_STOCK'],
    ['TA011', 'PERIOD_LOCKED'],
    ['TA012', 'WAREHOUSE_FROZEN'],
    ['TA013', 'COUNT_VARIANCE_UNRESOLVED'],
    ['TA002', 'CONFLICT'],
    ['TA003', 'CONFLICT'],
    ['TA020', 'VALIDATION_ERROR'],
    ['23505', 'CONFLICT'],
    ['23503', 'VALIDATION_ERROR'],
    ['40P01', 'CONFLICT']
  ])('answers SQLSTATE %s as %s', (sqlstate, code) => {
    expect(fromDatabaseError({ code: sqlstate })?.code).toBe(code)
  })

  it('treats TA001 and a missing privilege as bugs here, not as the operator being wrong', () => {
    for (const sqlstate of ['TA001', '42501']) {
      const error = fromDatabaseError({ code: sqlstate, message: 'raw detail' })
      expect(error?.code).toBe('INTERNAL_ERROR')
      expect(error?.message).not.toContain('raw detail')
      expect(error?.internal).toContain('raw detail')
    }
  })

  it('keeps what went wrong out of the message and in the log', () => {
    const api = toApiError(new Error('relation "stock_ledger" does not exist'))
    expect(api.code).toBe('INTERNAL_ERROR')
    expect(api.message).not.toContain('stock_ledger')
    expect(api.internal).toContain('stock_ledger')
  })
})

describe('the log', () => {
  it('replaces a token wherever it appears', () => {
    const line = redact({
      authorization: 'Bearer eyJhbGciOi.eyJpZCI6InUtMSJ9.signature',
      note: 'token eyJhbGciOi.eyJpZCI6InUtMSJ9.signature was refused'
    }) as Record<string, string>
    expect(line['authorization']).toBe('[redacted]')
    expect(line['note']).toBe('token [token] was refused')
  })

  it('replaces the password in a connection string', () => {
    expect(redact('postgres://tcf_asset_app:hunter2@127.0.0.1:5440/tcf_asset')).toBe(
      'postgres://tcf_asset_app:[redacted]@127.0.0.1:5440/tcf_asset'
    )
  })

  it('writes one JSON object per line, and honours the level', () => {
    const lines: string[] = []
    const logger = createLogger({ logLevel: 'info' }, (line) => lines.push(line))
    logger.debug('ignored')
    logger.info('request', { status: 200 })
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 'info', event: 'request', status: 200 })
  })
})

describe('the configuration', () => {
  it('refuses to start without a database', () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/)
  })

  it('defaults to the port and the directory the architecture names', () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://user:pw@127.0.0.1:5440/db' } as NodeJS.ProcessEnv)
    expect(config.port).toBe(9060)
    expect(config.tcgBaseUrl).toBe('https://tcgworkspace.com')
    expect(config.bootstrapAdminEids).toEqual(['TH5002'])
    expect(config.directoryCacheMs).toBe(600_000)
  })

  it('will not be told to trust a token for longer than ten minutes', () => {
    expect(() =>
      loadConfig({ DATABASE_URL: 'postgres://u:p@h/db', DIRECTORY_CACHE_MS: '3600000' } as NodeJS.ProcessEnv)
    ).toThrow()
  })

  it('never puts a password in the line it prints about itself', () => {
    expect(safeDatabaseLabel('postgres://tcf_asset_app:hunter2@127.0.0.1:5440/tcf_asset')).toBe('127.0.0.1:5440/tcf_asset')
  })
})

describe('client versions', () => {
  it.each([
    ['0.5.0', '0.5.0', 0],
    ['0.4.2', '0.5.0', -1],
    ['0.10.0', '0.9.9', 1],
    ['1.0.0', '0.99.99', 1],
    ['0.5.0-beta.1', '0.5.0', 0]
  ])('%s against %s', (left, right, expected) => {
    expect(Math.sign(compareVersions(left, right))).toBe(expected)
  })
})

describe('permissions', () => {
  const assignment = (role: string, extra: Partial<RoleAssignmentRow> = {}): RoleAssignmentRow => ({
    id: 1,
    role,
    departmentId: null,
    warehouseId: null,
    assignedAt: '2026-09-20T00:00:00Z',
    department: null,
    warehouse: null,
    assignedBy: null,
    ...extra
  })

  it('gives everyone with a department the implicit STAFF role, and nobody else', () => {
    expect(roleCodesOf([], 3)).toEqual(['STAFF'])
    expect(roleCodesOf([], null)).toEqual([])
  })

  it('reads heading a department and keeping a store off the assignments', () => {
    const can = capabilitiesOf(
      [assignment('DEPT_HEAD', { departmentId: 3 }), assignment('STOCK_KEEPER', { warehouseId: 7 })],
      3
    )
    expect(can).toMatchObject({
      request: true,
      administer: false,
      audit: false,
      headOfDepartmentIds: [3],
      keeperOfWarehouseIds: [7]
    })
  })

  it('lets an auditor read and an administrator do both', () => {
    expect(capabilitiesOf([assignment('AUDITOR')], null)).toMatchObject({ audit: true, administer: false, request: false })
    expect(capabilitiesOf([assignment('SYS_ADMIN')], 3)).toMatchObject({ audit: true, administer: true })
  })
})

/**
 * The corporate ladder, which decides one thing: who may announce.
 *
 * It is free text from somebody else's directory, so the interesting cases are
 * all about what arrives looking slightly wrong.
 */
describe('rank', () => {
  it('puts the ladder in the order the company uses', () => {
    expect(Object.entries(RANKS).sort((a, b) => b[1] - a[1]).map(([name]) => name)).toEqual([
      'group head',
      'manager',
      'assistant manager',
      'senior',
      'assistant senior',
      'junior',
      'staff'
    ])
  })

  it('reads the same rank however the directory spells it', () => {
    for (const spelling of ['Assistant Senior', 'ASSISTANT_SENIOR', 'assistant-senior', '  assistant   senior  ']) {
      expect(rankOf(spelling), spelling).toBe(ANNOUNCE_RANK)
    }
  })

  it('lets Assistant Senior and above announce, and nobody below', () => {
    for (const rank of ['Group Head', 'Manager', 'Assistant Manager', 'Senior', 'Assistant Senior']) {
      expect(mayAnnounce(rank), rank).toBe(true)
    }
    for (const rank of ['Junior', 'Staff']) {
      expect(mayAnnounce(rank), rank).toBe(false)
    }
  })

  it('refuses a rank it does not recognise rather than guessing', () => {
    // Including one that *sounds* senior. Guessing from the words would let a
    // title nobody has agreed on past a rule the customer set.
    for (const unknown of [null, undefined, '', '   ', 'Chief Everything Officer', 'Senior-ish']) {
      expect(rankOf(unknown), String(unknown)).toBe(0)
      expect(mayAnnounce(unknown), String(unknown)).toBe(false)
    }
  })
})

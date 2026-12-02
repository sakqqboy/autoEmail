import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  EMAIL_DOMAIN,
  IAPF_EMAIL_DOMAIN,
  MAX_ITEMS_PER_REQUEST,
  PROVISIONING_DEPARTMENT,
  addressProblems,
  isValidAddress,
  itemWording,
  normalizeAddress,
  provisioningPaths,
  sameAddress,
  statusWording,
  suggestAddress,
  type ProvisioningItemStatus,
  type ProvisioningRequestStatus
} from '../src/shared/provisioning'

/**
 * Email for New Employee: the copy the app carries.
 *
 * The server decides everything — who may create a mailbox, whether an address
 * is allowed, and what the mail provider said. What is checked here is the copy
 * that draws the screen, and the ways it could quietly stop matching: the
 * address rules, the paths the main process will actually let through, and the
 * fact that no shape in the contract has grown a password field.
 */
describe('the address rules the form marks as you type', () => {
  it('keeps the case before the @ and lower-cases the domain', () => {
    expect(normalizeAddress('  S.Marisa@Tokyoconsultingfirmthailand.COM ')).toBe(`S.Marisa@${EMAIL_DOMAIN}`)
  })

  it('treats two spellings of one mailbox as one', () => {
    expect(sameAddress(`S.Marisa@${EMAIL_DOMAIN}`, `s.marisa@${EMAIL_DOMAIN.toUpperCase()}`)).toBe(true)
    expect(sameAddress(`S.Marisa@${EMAIL_DOMAIN}`, `S.Marisas@${EMAIL_DOMAIN}`)).toBe(false)
  })

  it('accepts what this company uses and refuses what a mail client cannot carry', () => {
    for (const local of ['S.Marisa', 'n.surasak', 'K.Pim-Ploy', 'A.Som_Chai']) {
      expect(isValidAddress(`${local}@${EMAIL_DOMAIN}`), local).toBe(true)
    }
    for (const address of [
      '',
      'S.Marisa',
      `@${EMAIL_DOMAIN}`,
      `.marisa@${EMAIL_DOMAIN}`,
      `marisa.@${EMAIL_DOMAIN}`,
      `s..marisa@${EMAIL_DOMAIN}`,
      `สุรศักดิ์@${EMAIL_DOMAIN}`
    ]) {
      expect(isValidAddress(address), address).toBe(false)
    }
  })

  it('applies the same mailbox-name rules to the IAPF domain', () => {
    expect(isValidAddress(`A.Anan@${IAPF_EMAIL_DOMAIN}`, IAPF_EMAIL_DOMAIN)).toBe(true)
    expect(addressProblems(`A.Anan@${EMAIL_DOMAIN}`, IAPF_EMAIL_DOMAIN)[0]).toContain(IAPF_EMAIL_DOMAIN)
    expect(suggestAddress('Anan Aree', IAPF_EMAIL_DOMAIN)).toBe(`A.Anan@${IAPF_EMAIL_DOMAIN}`)
  })

  it('names our own domain when somebody types the group’s', () => {
    const problems = addressProblems('S.Marisa@tokyoconsultingfirm.com')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(EMAIL_DOMAIN)
  })

  it('suggests the company’s convention, and gives nothing rather than a guess', () => {
    expect(suggestAddress('Marisa Samakkasettakorn')).toBe(`S.Marisa@${EMAIL_DOMAIN}`)
    expect(suggestAddress('Surasak Nakngam')).toBe(`N.Surasak@${EMAIL_DOMAIN}`)
    expect(suggestAddress('Pim Ploy Chaiyasit')).toBe(`C.Pim@${EMAIL_DOMAIN}`)
    expect(suggestAddress('Marisa')).toBe('')
    expect(suggestAddress('มาริสา สมัครเศรษฐกร')).toBe('')
  })
})

describe('the words on the screen', () => {
  it('presents the complete workflow as HR work', () => {
    expect(PROVISIONING_DEPARTMENT).toBe('hr')
    expect(statusWording('SUBMITTED')).toBe('Ready to create')
    expect(statusWording('APPROVED')).toBe('Ready to create')
    expect(statusWording('REJECTED')).toBe('Closed without creation')
    expect(['SUBMITTED', 'APPROVED', 'REJECTED'].map((status) =>
      statusWording(status as ProvisioningRequestStatus)).join(' ')).not.toMatch(/approv|turn down/i)
  })

  it('never shows an enum name to the operator', () => {
    const statuses: ProvisioningRequestStatus[] = [
      'DRAFT', 'SUBMITTED', 'APPROVED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED', 'REJECTED', 'CANCELLED'
    ]
    for (const status of statuses) {
      expect(statusWording(status), status).not.toMatch(/^[A-Z_]+$/)
      expect(statusWording(status)).not.toBe('')
    }
    const items: ProvisioningItemStatus[] = ['PENDING', 'CREATED', 'FAILED', 'SKIPPED']
    for (const status of items) {
      expect(itemWording(status), status).not.toMatch(/^[A-Z_]+$/)
    }
  })

  it('is in English, as every word in this application is', () => {
    const words = [
      ...(['DRAFT', 'SUBMITTED', 'APPROVED', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED', 'REJECTED', 'CANCELLED'] as ProvisioningRequestStatus[]).map(statusWording),
      ...(['PENDING', 'CREATED', 'FAILED', 'SKIPPED'] as ProvisioningItemStatus[]).map(itemWording)
    ]
    for (const word of words) {
      expect(/[฀-๿]/.test(word), word).toBe(false)
    }
  })
})

/**
 * `main/api/tcf-asset.ts` refuses anything not on its list before it reaches
 * the network. A path this file builds that the allowlist does not match is a
 * call that fails in the running application and nowhere else.
 */
describe('the paths the main process is allowed to send', () => {
  const ALLOWLIST = join(__dirname, '..', 'src', 'main', 'api', 'tcf-asset.ts')
  const allowSource = readFileSync(ALLOWLIST, 'utf8')

  const patterns = (method: string): RegExp[] =>
    [...allowSource.matchAll(/\{ method: '([A-Z]+)', path: (\/.+?\/) \}/g)]
      .filter(([, found]) => found === method)
      .map(([, , source]) => new RegExp(source.slice(1, -1)))

  it('matches every call the screen makes', () => {
    const calls: [string, string][] = [
      ['GET', provisioningPaths.settings],
      ['GET', provisioningPaths.employees],
      ['GET', provisioningPaths.requests],
      ['GET', provisioningPaths.request(12)],
      ['GET', provisioningPaths.notification(12)],
      ['POST', provisioningPaths.requests],
      ['POST', provisioningPaths.preview(12)],
      ['POST', provisioningPaths.submit(12)],
      ['POST', provisioningPaths.cancel(12)],
      ['POST', provisioningPaths.reject(12)],
      ['POST', provisioningPaths.provision(12)],
      ['PATCH', provisioningPaths.request(12)],
      ['PATCH', provisioningPaths.details(12, 34)]
    ]
    for (const [method, path] of calls) {
      expect(patterns(method).some((pattern) => pattern.test(path)), `${method} ${path}`).toBe(true)
    }
  })

  it('does not open the door to anything else under that namespace', () => {
    for (const [method, path] of [
      ['DELETE', provisioningPaths.request(12)],
      ['GET', '/email-provisioning/requests/12/provision'],
      ['POST', '/email-provisioning/requests/12/anything'],
      ['GET', '/email-provisioning']
    ] as [string, string][]) {
      expect(patterns(method).some((pattern) => pattern.test(path)), `${method} ${path}`).toBe(false)
    }
  })
})

/**
 * The rules are written down twice — here and on the server — because the form
 * has to mark a bad address as it is typed. A copy is a thing that drifts.
 *
 * The server's file is read where it is, and the check skips rather than fails
 * when the folder is missing: `app/` is packaged on its own and its build must
 * not depend on a sibling being there. Same arrangement as the rank ladder in
 * `announcements.test.ts`.
 */
const SERVER_EMAIL = join(__dirname, '..', '..', 'tcf-asset', 'api', 'src', 'modules', 'provisioning', 'email.ts')
const serverSource = existsSync(SERVER_EMAIL) ? readFileSync(SERVER_EMAIL, 'utf8').replace(/\r\n/g, '\n') : null

describe.skipIf(!serverSource)('the rules the server enforces', () => {
  it('opens mailboxes on the same domain', () => {
    const domain = /export const DEFAULT_EMAIL_DOMAIN = '([^']+)'/.exec(serverSource!)?.[1]
    expect(domain, 'DEFAULT_EMAIL_DOMAIN not found on the server').toBe(EMAIL_DOMAIN)
  })

  it('allows the same characters before the @', () => {
    const theirs = /const LOCAL_PART = (\/.+\/)\n/.exec(serverSource!)?.[1]
    const ours = /const LOCAL_PART = (\/.+\/)\n/.exec(
      readFileSync(join(__dirname, '..', 'src', 'shared', 'provisioning.ts'), 'utf8').replace(/\r\n/g, '\n')
    )?.[1]
    expect(theirs, 'LOCAL_PART not found on the server').toBeTruthy()
    expect(ours).toBe(theirs)
  })

  it('suggests the same address for the same name', () => {
    // The server's own unit test asserts these values; if the convention
    // changes on one side this is the test that notices.
    expect(serverSource).toContain("`${surname[0]!.toUpperCase()}.${given[0]!.toUpperCase()}${given.slice(1)}`")
  })
})

const SERVER_ROUTES = join(__dirname, '..', '..', 'tcf-asset', 'api', 'src', 'modules', 'provisioning', 'provisioning.routes.ts')
const routeSource = existsSync(SERVER_ROUTES) ? readFileSync(SERVER_ROUTES, 'utf8').replace(/\r\n/g, '\n') : null

describe.skipIf(!routeSource)('the endpoints the server offers', () => {
  it('answers at every path this app builds', () => {
    const declared = [...routeSource!.matchAll(/routes\.(get|post|patch)\(`\$\{base\}([^`]*)`/g)].map(
      ([, method, path]) => `${method!.toUpperCase()} /email-provisioning${path}`
    )
    const wanted = [
      'GET /email-provisioning/settings',
      'GET /email-provisioning/employees/search',
      'GET /email-provisioning/requests',
      'GET /email-provisioning/requests/:id',
      'GET /email-provisioning/requests/:id/notification',
      'POST /email-provisioning/requests',
      'PATCH /email-provisioning/requests/:id',
      'PATCH /email-provisioning/requests/:id/items/:itemId/details',
      'POST /email-provisioning/requests/:id/preview',
      'POST /email-provisioning/requests/:id/submit',
      'POST /email-provisioning/requests/:id/cancel',
      'POST /email-provisioning/requests/:id/reject',
      'POST /email-provisioning/requests/:id/provision'
    ]
    expect(wanted.filter((route) => !declared.includes(route))).toEqual([])
  })
})

/**
 * Passwords are limited to the creation answer and the explicitly requested
 * IT computer handover. General HR reads and drafts must stay password-free.
 */
describe('passwords are limited to creation and the IT computer handover', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'shared', 'provisioning.ts'), 'utf8')

  it('exposes passwords only in the creation answer and IT computer request', () => {
    const interfaces = [...source.matchAll(/export interface (\w+) \{([\s\S]*?)\n\}/g)]
    // A field actually called `password`, not a flag that mentions the word —
    // `NotificationDraft.includesPasswords` says whether the note has them in
    // it, which is a thing the screen has to know.
    const withPassword = interfaces.filter(([, , body]) => /^\s*(?:password|initialPassword)\??:/m.test(body!)).map(([, name]) => name)
    expect(withPassword).toEqual(['ProvisionedMailbox', 'ComputerRequest'])
  })

  it('keeps the batch small enough to hand over by hand', () => {
    expect(MAX_ITEMS_PER_REQUEST).toBe(50)
  })
})

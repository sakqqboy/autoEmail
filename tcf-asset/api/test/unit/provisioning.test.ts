/**
 * The pieces of "Email for New Employee" that need no database: the password,
 * the address rules, the vendor's answers, the token source and the note that
 * goes back to whoever asked.
 *
 * The password tests are the ones worth reading twice. They check the policy
 * the vendor requires *and* the two properties that are easy to lose in a
 * rewrite — that no two passwords are the same, and that the four required
 * groups are not always in the same four positions.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EMAIL_DOMAIN,
  isValidAddress,
  normalizeAddress,
  sameAddress,
  suggestAddress,
  validateAddress
} from '../../src/modules/provisioning/email.ts'
import { buildNotification } from '../../src/modules/provisioning/notification.ts'
import { PASSWORD_GROUPS, PASSWORD_LENGTH, generatePassword, meetsPolicy } from '../../src/modules/provisioning/password.ts'
import { createDirectAdminProvider } from '../../src/modules/provisioning/directadmin.provider.ts'
import { createThaiDataProvider } from '../../src/modules/provisioning/thaidata.provider.ts'
import { cleanToken, createDirectAdminCredentialSource, createTokenSource, minutesLeft } from '../../src/modules/provisioning/token.ts'

describe('the one-time password', () => {
  it('is sixteen characters with one of each required group', () => {
    for (let n = 0; n < 200; n += 1) {
      const password = generatePassword()
      expect(password).toHaveLength(PASSWORD_LENGTH)
      expect(meetsPolicy(password)).toBe(true)
      for (const group of PASSWORD_GROUPS) {
        expect([...password].some((character) => group.characters.includes(character)), `${group.name} in ${password}`).toBe(true)
      }
    }
  })

  it('leaves out the characters nobody can read off a handover sheet', () => {
    const everything = Array.from({ length: 400 }, () => generatePassword()).join('')
    for (const ambiguous of ['0', 'O', '1', 'l', 'I']) {
      expect(everything.includes(ambiguous), `${ambiguous} should not be in the alphabet`).toBe(false)
    }
  })

  it('never hands two people the same password', () => {
    const made = new Set(Array.from({ length: 500 }, () => generatePassword()))
    expect(made.size).toBe(500)
  })

  it('does not put the four groups in the same four places every time', () => {
    // Without the shuffle the first character is always lower case. This is
    // the test that fails if somebody "simplifies" the generator.
    const firsts = new Set(Array.from({ length: 200 }, () => generatePassword()[0]!))
    const lowerOnly = [...firsts].every((character) => PASSWORD_GROUPS[0]!.characters.includes(character))
    expect(lowerOnly).toBe(false)
  })

  it('refuses to make one too short to hold every group', () => {
    expect(() => generatePassword(3)).toThrow()
  })

  it('rejects a password that does not meet the policy', () => {
    expect(meetsPolicy('short1!A')).toBe(false)
    expect(meetsPolicy('abcdefghijklmnop')).toBe(false)
    expect(meetsPolicy('abcdefghIjklmn2!')).toBe(false) // capital I is not in the alphabet
  })
})

describe('the address', () => {
  it('keeps the case HR typed before the @, and lower-cases the domain', () => {
    expect(normalizeAddress('  S.Marisa@Tokyoconsultingfirmthailand.COM ')).toBe(
      'S.Marisa@tokyoconsultingfirmthailand.com'
    )
  })

  it('treats two spellings of one mailbox as one mailbox', () => {
    expect(sameAddress('S.Marisa@tokyoconsultingfirmthailand.com', 's.marisa@TOKYOCONSULTINGFIRMTHAILAND.com')).toBe(true)
    expect(sameAddress('S.Marisa@tokyoconsultingfirmthailand.com', 'S.Marisas@tokyoconsultingfirmthailand.com')).toBe(false)
  })

  it('accepts the addresses this company actually uses', () => {
    for (const address of [
      'S.Marisa@tokyoconsultingfirmthailand.com',
      'n.surasak@tokyoconsultingfirmthailand.com',
      'K.Pim-Ploy@tokyoconsultingfirmthailand.com',
      'A.Som_Chai@tokyoconsultingfirmthailand.com'
    ]) {
      expect(validateAddress(address), address).toEqual([])
    }
  })

  it('refuses another company’s domain, naming ours', () => {
    const problems = validateAddress('S.Marisa@tokyoconsultingfirm.com')
    expect(problems).toHaveLength(1)
    expect(problems[0]!.message).toContain(DEFAULT_EMAIL_DOMAIN)
  })

  it('refuses what a mail client cannot carry', () => {
    expect(isValidAddress('')).toBe(false)
    expect(isValidAddress('S.Marisa')).toBe(false)
    expect(isValidAddress('@tokyoconsultingfirmthailand.com')).toBe(false)
    expect(isValidAddress('.marisa@tokyoconsultingfirmthailand.com')).toBe(false)
    expect(isValidAddress('marisa.@tokyoconsultingfirmthailand.com')).toBe(false)
    expect(isValidAddress('s..marisa@tokyoconsultingfirmthailand.com')).toBe(false)
    expect(isValidAddress('สุรศักดิ์@tokyoconsultingfirmthailand.com')).toBe(false)
    expect(isValidAddress(`${'a'.repeat(65)}@tokyoconsultingfirmthailand.com`)).toBe(false)
  })

  it('suggests the company’s own convention, and only suggests', () => {
    expect(suggestAddress('Marisa Samakkasettakorn')).toBe('S.Marisa@tokyoconsultingfirmthailand.com')
    expect(suggestAddress('Surasak Nakngam')).toBe('N.Surasak@tokyoconsultingfirmthailand.com')
    // A middle name does not change the surname.
    expect(suggestAddress('Pim Ploy Chaiyasit')).toBe('C.Pim@tokyoconsultingfirmthailand.com')
    // Nothing to work with: no suggestion, rather than a guess.
    expect(suggestAddress('Marisa')).toBe('')
    expect(suggestAddress('มาริสา สมัครเศรษฐกร')).toBe('')
  })
})

describe('the mail provider', () => {
  const options = { baseUrl: 'https://mail.example/api/v1', serviceId: '1015571', pauseMs: 0, attempts: 3 }
  const mailbox = { address: 'a@b.com', displayName: 'A B', password: 'x', mustChangePassword: true, quotaBytes: 0 }

  const answering = (...responses: (Response | Error)[]): { fetch: typeof fetch; seen: Request[] } => {
    const seen: Request[] = []
    const queue = [...responses]
    const stub = (async (url: string, init: RequestInit) => {
      seen.push(new Request(url, { ...init, signal: undefined }))
      const next = queue.length > 1 ? queue.shift()! : queue[0]!
      if (next instanceof Error) throw next
      return next.clone()
    }) as unknown as typeof fetch
    return { fetch: stub, seen }
  }

  it('sends the payload the vendor documented, to the service in the configuration', async () => {
    const { fetch: stub, seen } = answering(new Response('{}', { status: 201 }))
    const provider = createThaiDataProvider({ ...options, fetch: stub })
    expect(await provider.createMailbox(mailbox, 'tok')).toEqual({ kind: 'created' })

    expect(seen[0]!.url).toBe('https://mail.example/api/v1/shared-email/service/1015571/mailbox')
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer tok')
    expect(await seen[0]!.json()).toEqual(mailbox)
  })

  it('tells an expired token apart from a duplicate, an outage and a refusal', async () => {
    const cases: [Response, string][] = [
      [new Response('{}', { status: 401 }), 'unauthorized'],
      [new Response(JSON.stringify({ message: 'mailbox exists' }), { status: 409 }), 'duplicate'],
      [new Response(JSON.stringify({ message: 'bad address' }), { status: 400 }), 'refused']
    ]
    for (const [response, kind] of cases) {
      const provider = createThaiDataProvider({ ...options, fetch: answering(response).fetch })
      expect((await provider.createMailbox(mailbox, 'tok')).kind, kind).toBe(kind)
    }
  })

  it('tries again on a 500 and gives up as unavailable', async () => {
    const { fetch: stub, seen } = answering(new Response('down', { status: 503 }))
    const provider = createThaiDataProvider({ ...options, fetch: stub })
    const outcome = await provider.createMailbox(mailbox, 'tok')
    expect(outcome.kind).toBe('unavailable')
    expect(seen).toHaveLength(3)
  })

  it('does not try again on a refusal — the answer would be the same', async () => {
    const { fetch: stub, seen } = answering(new Response('{"message":"no"}', { status: 422 }))
    await createThaiDataProvider({ ...options, fetch: stub }).createMailbox(mailbox, 'tok')
    expect(seen).toHaveLength(1)
  })

  it('never returns credentials echoed by an error response', async () => {
    const secret = 'Mock-password-for-test-only'
    const token = 'fake.owner.token'
    for (const status of [400, 403, 409, 429, 503]) {
      const response = new Response(JSON.stringify({ message: `Rejected ${secret} ${token}` }), { status })
      const provider = createThaiDataProvider({ ...options, fetch: answering(response).fetch })
      const result = await provider.createMailbox({ ...mailbox, password: secret }, token)
      expect(JSON.stringify(result)).not.toContain(secret)
      expect(JSON.stringify(result)).not.toContain(token)
    }
  })

  it('does not mislabel a server outage mentioning existence as a duplicate', async () => {
    const provider = createThaiDataProvider({ ...options, fetch: answering(new Response('database does not exist', { status: 503 })).fetch })
    expect((await provider.createMailbox(mailbox, 'tok')).kind).toBe('unavailable')
  })

  it('answers "not known" rather than "nothing exists" when the list cannot be read', async () => {
    const provider = createThaiDataProvider({ ...options, fetch: answering(new Response('<html>blocked</html>', { status: 403 })).fetch })
    expect(await provider.listAddresses('tok')).toBeNull()
  })

  it('reads the list in every shape the provider has returned', async () => {
    const flat = createThaiDataProvider({
      ...options,
      fetch: answering(new Response(JSON.stringify([{ address: 'a@b.com' }]))).fetch
    })
    expect(await flat.listAddresses('tok')).toEqual(['a@b.com'])

    const live = createThaiDataProvider({
      ...options,
      fetch: answering(new Response(JSON.stringify({
        items: [{ address: 'live@b.com' }], total: 1, limit: 200, page: 1
      }))).fetch
    })
    expect(await live.listAddresses('tok')).toEqual(['live@b.com'])

    const wrapped = createThaiDataProvider({
      ...options,
      fetch: answering(new Response(JSON.stringify({ data: { items: [{ email: 'c@d.com' }] } }))).fetch
    })
    expect(await wrapped.listAddresses('tok')).toEqual(['c@d.com'])
  })
})

describe('the DirectAdmin mail provider', () => {
  const options = {
    baseUrl: 'https://directadmin.example:2222',
    domain: 'iapf-auditfirm.com',
    quotaMiB: 0,
    sendLimit: 2000,
    pauseMs: 0,
    attempts: 1
  }
  const mailbox = {
    address: 'A.Anan@iapf-auditfirm.com', displayName: 'Anan Aree', password: 'Secret-For-Test-2!',
    mustChangePassword: false, quotaBytes: 0
  }

  it('posts the documented CMD_API_POP fields and Basic Login Key', async () => {
    const seen: Request[] = []
    const stub = (async (url: string, init: RequestInit) => {
      seen.push(new Request(url, { ...init, signal: undefined }))
      return new Response('error=0&text=Account+created', { status: 200 })
    }) as unknown as typeof fetch
    const provider = createDirectAdminProvider({ ...options, fetch: stub })

    expect(await provider.createMailbox(mailbox, 'mailadmin:key-for-test')).toEqual({ kind: 'created' })
    expect(seen[0]!.url).toBe('https://directadmin.example:2222/CMD_API_POP')
    expect(seen[0]!.headers.get('authorization')).toBe(`Basic ${Buffer.from('mailadmin:key-for-test').toString('base64')}`)
    const body = new URLSearchParams(await seen[0]!.text())
    expect(Object.fromEntries(body)).toMatchObject({
      action: 'create', domain: 'iapf-auditfirm.com', user: 'A.Anan',
      passwd: mailbox.password, passwd2: mailbox.password, quota: '0', limit: '2000'
    })
  })

  it('lists full addresses and distinguishes a duplicate without returning vendor text', async () => {
    const list = createDirectAdminProvider({
      ...options,
      fetch: (async () => new Response('list%5B%5D=A.Anan&list%5B%5D=B.Bua')) as unknown as typeof fetch
    })
    expect(await list.listAddresses('mailadmin:key-for-test')).toEqual([
      'A.Anan@iapf-auditfirm.com', 'B.Bua@iapf-auditfirm.com'
    ])

    const duplicate = createDirectAdminProvider({
      ...options,
      fetch: (async () => new Response('error=1&text=Cannot+create&details=Account+already+exists')) as unknown as typeof fetch
    })
    const outcome = await duplicate.createMailbox(mailbox, 'mailadmin:key-for-test')
    expect(outcome.kind).toBe('duplicate')
    expect(JSON.stringify(outcome)).not.toContain(mailbox.password)
    expect(JSON.stringify(outcome)).not.toContain('key-for-test')
  })

  it('refuses a missing Login Key before sending anything', async () => {
    let calls = 0
    const provider = createDirectAdminProvider({
      ...options,
      fetch: (async () => { calls += 1; return new Response('error=0') }) as unknown as typeof fetch
    })
    expect((await provider.createMailbox(mailbox, 'not-a-pair')).kind).toBe('unauthorized')
    expect(calls).toBe(0)
  })

  it('stops the batch when DirectAdmin reports an authentication error in a 200 response', async () => {
    const provider = createDirectAdminProvider({
      ...options,
      fetch: (async () => new Response('error=1&text=Authentication+failed')) as unknown as typeof fetch
    })
    expect((await provider.createMailbox(mailbox, 'mailadmin:wrong-key')).kind).toBe('unauthorized')
  })
})

describe('where the token comes from', () => {
  it('asks the operator for one when the server holds no official key', () => {
    const source = createTokenSource(undefined)
    expect(source.strategy).toBe('OPERATOR_TOKEN')
    expect(source.requiresOperator).toBe(true)
    expect(() => source.tokenFor(undefined)).toThrow(/paste/i)
    expect(() => source.tokenFor('not-a-token')).toThrow(/three sections|does not look/i)
    expect(source.tokenFor('aaa.bbb.ccc')).toBe('aaa.bbb.ccc')
  })

  it('uses the official key and asks for nothing when one is configured', () => {
    const source = createTokenSource('official.key.value')
    expect(source.strategy).toBe('OFFICIAL_KEY')
    expect(source.requiresOperator).toBe(false)
    expect(source.tokenFor(undefined)).toBe('official.key.value')
  })

  it('forgives a paste that brought "Bearer " or a newline with it', () => {
    expect(cleanToken('  Bearer  aaa.bbb.ccc \n')).toBe('aaa.bbb.ccc')
  })

  it('reads how long a token has left, and says nothing when it cannot', () => {
    const exp = Math.floor(Date.now() / 1000) + 3600
    const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url')
    expect(minutesLeft(`aaa.${payload}.ccc`)).toBe(60)
    expect(minutesLeft('aaa.bbb.ccc')).toBeNull()
    expect(minutesLeft('nonsense')).toBeNull()
  })

  it('accepts only login:key for an operator-run DirectAdmin request', () => {
    const source = createDirectAdminCredentialSource(undefined, undefined)
    expect(source.strategy).toBe('DIRECTADMIN_LOGIN_KEY')
    expect(source.requiresOperator).toBe(true)
    expect(source.tokenFor('mailadmin:key-for-test')).toBe('mailadmin:key-for-test')
    expect(() => source.tokenFor('key-only')).toThrow(/username:login-key/i)

    const configured = createDirectAdminCredentialSource('mailadmin', 'configured-key')
    expect(configured.requiresOperator).toBe(false)
    expect(configured.tokenFor()).toBe('mailadmin:configured-key')
  })
})

describe('the note back to whoever asked', () => {
  const mailboxes = [
    { lineNo: 1, address: 'S.Marisa@tokyoconsultingfirmthailand.com', displayName: 'Marisa S', status: 'CREATED' as const, password: 'Abc!2345678xyzQ9' },
    { lineNo: 2, address: 'N.Surasak@tokyoconsultingfirmthailand.com', displayName: 'Surasak N', status: 'SKIPPED' as const, error: 'already exists' },
    { lineNo: 3, address: 'K.Pim@tokyoconsultingfirmthailand.com', displayName: 'Pim K', status: 'FAILED' as const, error: 'refused' }
  ]
  const base = {
    requestId: 12,
    requestedBy: 'Hana HR',
    createdBy: 'Ittipat IT',
    note: 'September intake',
    mailboxes,
    webmailUrl: 'https://mail-359.thaidata.cloud/',
    passwordChangeRequired: true
  }

  it('does not claim DirectAdmin enforces a one-time password', () => {
    const draft = buildNotification({ ...base, passwordChangeRequired: false, withPasswords: true })
    expect(draft.body).toContain('initial password')
    expect(draft.body).toContain('change it immediately')
    expect(draft.body).not.toContain('Each password is one-time')
  })

  it('carries the passwords exactly once, in the answer to the run', () => {
    const draft = buildNotification({ ...base, withPasswords: true })
    expect(draft.includesPasswords).toBe(true)
    expect(draft.body).toContain('Abc!2345678xyzQ9')
    expect(draft.body).toContain('one-time')
    expect(draft.subject).toContain('1 mailbox created')
  })

  it('says the passwords are gone rather than leaving a blank', () => {
    const draft = buildNotification({ ...base, withPasswords: false })
    expect(draft.includesPasswords).toBe(false)
    expect(draft.body).not.toContain('Abc!2345678xyzQ9')
    expect(draft.body).toMatch(/not included in this copy/i)
  })

  it('separates what was skipped from what failed, and names the reason', () => {
    const draft = buildNotification({ ...base, withPasswords: true })
    expect(draft.body).toMatch(/Already existed[\s\S]*N\.Surasak/)
    expect(draft.body).toMatch(/Not created[\s\S]*K\.Pim.*refused/)
  })

  it('says so plainly when nothing was created', () => {
    const draft = buildNotification({ ...base, mailboxes: [mailboxes[2]!], withPasswords: true })
    expect(draft.subject).toContain('none created')
    expect(draft.includesPasswords).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { buildSignatureFile, suggestedFileName, uuidV5 } from '../src/core/emclient/build'
import { buildImportGuide, buildSignatureShareMessage, signatureArchiveName } from '../src/core/emclient/share'
import type { StoredEmployee } from '../src/shared/organization'
import {
  SIGNATURE_DEPARTMENTS,
  SIGNATURE_STYLES,
  signatureDepartmentForHandover,
  signatureDetailsFromDirectory,
  signatureProblems,
  type SignatureRequest
} from '../src/shared/emclient'

/**
 * The eM Client signature builder.
 *
 * These check the two things a generated file has to get right: it has to be
 * the XML eM Client expects, and it has to carry the person and the department
 * it was asked for. The colours and wording came out of six files the firm is
 * already using, so the department table is checked against them by name.
 */

const request = (over: Partial<SignatureRequest> = {}): SignatureRequest => ({
  style: 'start-emclients-2029',
  department: 'it',
  name: 'Watcharapong Homtong',
  jobTitle: 'Junior IT',
  email: 'pwatcharaphong@tokyoconsultingfirmthailand.com',
  mobile: '080-107-4818',
  ...over
})

describe('the signature request', () => {
  it('fills details from the directory and leaves missing mobile blank', () => {
    const person = {
      fullName: 'Narin Example', email: 'narin@example.test', phone: '0812345678',
      externalDepartment: 'ฝ่ายบัญชี', positionName: 'Senior Accountant'
    } as StoredEmployee
    expect(signatureDetailsFromDirectory(person)).toMatchObject({
      name: 'Narin Example', email: 'narin@example.test', mobile: '0812345678',
      department: 'accounting', jobTitle: 'Senior Accountant', departmentNeedsReview: false
    })
    expect(signatureDetailsFromDirectory({ ...person, phone: null }).mobile).toBe('')
    expect(signatureDetailsFromDirectory({ ...person, externalDepartment: 'IT Department' }).department).toBe('it')
    expect(signatureDetailsFromDirectory({ ...person, externalDepartment: 'Accounts Department' }).department).toBe('accounting')
    expect(signatureDetailsFromDirectory({ ...person, phone: null, externalDepartment: 'Research' })).toMatchObject({
      mobile: '', departmentNeedsReview: true
    })
  })
  it('maps handover departments and leaves unknown names for review', () => {
    expect(signatureDepartmentForHandover('Accounting')).toBe('accounting')
    expect(signatureDepartmentForHandover('M & A')).toBe('ma')
    expect(signatureDepartmentForHandover('ฝ่ายบุคคล')).toBe('hr')
    expect(signatureDepartmentForHandover('Research')).toBeNull()
  })
  it('accepts a complete one', () => {
    expect(signatureProblems(request())).toEqual([])
  })

  it('names what is missing rather than failing silently', () => {
    expect(signatureProblems(request({ name: '   ' }))).toContain(
      'Enter the name as it should appear.'
    )
    expect(signatureProblems(request({ jobTitle: '' }))).toEqual([])
    expect(signatureProblems(request({ mobile: '' }))).toContain('Enter the mobile number.')
    expect(signatureProblems(request({ email: 'not-an-address' }))).toContain(
      'Enter a valid email address.'
    )
  })

  it('refuses to build when anything is missing', () => {
    expect(() => buildSignatureFile(request({ email: 'nope' }))).toThrow()
  })
})

describe('safe personalized exports', () => {
  const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false })
  it('accepts the four requested fields without inventing a job title', () => {
    const xml = buildSignatureFile(request({ jobTitle: undefined }))
    expect(XMLValidator.validate(xml)).toBe(true)
    expect(xml).not.toContain('Junior IT')
    expect(xml).not.toContain('{{')
    expect(xml).not.toContain('undefined')
  })
  it('keeps quoted names and HTML-like text as literal data in XML and HTML', () => {
    const xml = buildSignatureFile(request({ name: 'A "B" & <img src=x onerror=alert(1)>', jobTitle: 'R&D', email: 'a@example.com' }))
    expect(XMLValidator.validate(xml)).toBe(true)
    const settings = parser.parse(xml).settings
    expect(settings.signatures.signature[0]['@_name']).toBe('TCF IT - A "B" & <img src=x onerror=alert(1)>')
    expect(settings.signatures.signature[0].content).toContain('&lt;img')
    expect(settings.signatures.signature[0].content).not.toContain('<img')
    expect(settings.signatures.signature[0].content).toContain('R&amp;D')
  })
  it('exports only the chosen pieces while preserving account bindings', () => {
    const signatures = parser.parse(buildSignatureFile(request({ output: 'signatures' }))).settings
    expect(signatures.signatures.signature).toHaveLength(2)
    expect(signatures.templates).toBeUndefined()
    const template = parser.parse(buildSignatureFile(request({ output: 'template' }))).settings
    expect(template.signatures).toBeUndefined()
    expect(template.templates.template.addresses.UseFor['#text']).toBe(request().email)
  })
  it('rejects malformed IPC values and invalid phone numbers', () => {
    expect(() => buildSignatureFile(null as unknown as SignatureRequest)).toThrow('signature details')
    expect(() => buildSignatureFile(request({ name: 42 as unknown as string }))).toThrow('valid text')
    expect(() => buildSignatureFile(request({ mobile: 'hello' }))).toThrow('valid mobile')
    expect(() => buildSignatureFile(request({ name: 'A\u0000B' }))).toThrow('one line')
    expect(() => buildSignatureFile(request({ style: 'missing' as SignatureRequest['style'] }))).toThrow('style')
  })
})

describe('the generated file', () => {
  const xml = buildSignatureFile(request())

  it('is the settings document eM Client imports', () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true)
    expect(xml).toContain('<format-version>15</format-version>')
    expect(xml).toContain('<crypted>no</crypted>')
    expect(xml).toContain('</settings>')
  })

  it('carries two signatures and one template', () => {
    expect(xml.match(/<signature /g)).toHaveLength(2)
    expect(xml.match(/<template /g)).toHaveLength(1)
    expect(xml).toContain('<UseFor type="New" position="BeforeQuotedText">')
    expect(xml).toContain('<UseFor type="Reply" position="BeforeQuotedText">')
    expect(xml).toContain('<UseFor type="Forward" position="BeforeQuotedText">')
  })

  it('names the entries the way the supplied files do', () => {
    expect(xml).toContain('name="TCF IT - Watcharapong Homtong"')
    expect(xml).toContain('name="TCF IT - Watcharapong Homtong (Reply)"')
    expect(xml).toContain('name="TCF IT"')
  })

  it('puts the address on every rule that decides where a signature is used', () => {
    const addresses = xml.match(/pwatcharaphong@tokyoconsultingfirmthailand\.com/g) ?? []
    // three `UseFor` rules, plus the address printed in each of the two
    // signatures and the mailto that goes with them
    expect(addresses.length).toBeGreaterThanOrEqual(6)
  })

  /*
   * The HTML lives inside an XML text node, so it is escaped once as HTML and
   * once as XML. `&nbsp;` therefore has to arrive as `&amp;nbsp;` — exactly
   * what the supplied files contain — and a raw `<` must never appear inside a
   * `<content>` element.
   */
  it('escapes the HTML the way the supplied files do', () => {
    expect(xml).toContain('&amp;nbsp;')
    expect(xml).toContain('&lt;table role="presentation"')
    const contents = xml.match(/<content>([\s\S]*?)<\/content>/g) ?? []
    expect(contents).toHaveLength(3)
    for (const content of contents) {
      const inner = content.slice('<content>'.length, -'</content>'.length)
      expect(inner).not.toMatch(/<[a-zA-Z/]/)
    }
  })

  it('keeps eM Client from repainting it in a dark theme', () => {
    // The same defence `core/template/compose.ts` records: a background stated
    // three ways, and text colours stated twice.
    expect(xml).toContain('color-scheme:only light')
    expect(xml).toContain('-webkit-text-fill-color')
    expect(xml).toContain('background-image:linear-gradient')
  })
})

describe('each department', () => {
  it('is set in its own colour and wording', () => {
    const expected: Record<string, { accent: string; label: string; company: string }> = {
      accounting: { accent: '#1B7A5E', label: 'ACCOUNTING', company: 'TOKYO CONSULTING FIRM CO., LTD.' },
      hr: { accent: '#C25F41', label: 'HUMAN RESOURCES', company: 'TOKYO CONSULTING FIRM CO., LTD.' },
      it: { accent: '#5A4CAE', label: 'INFORMATION TECHNOLOGY', company: 'TOKYO CONSULTING FIRM CO., LTD.' },
      legal: { accent: '#2E5F9E', label: 'LEGAL', company: 'TCF LEGAL FIRM CO., LTD.' },
      ma: { accent: '#247F89', label: 'MERGERS AND ACQUISITIONS', company: 'TOKYO CONSULTING FIRM CO., LTD.' },
      management: { accent: '#C0983F', label: 'MANAGEMENT', company: 'TOKYO CONSULTING FIRM CO., LTD.' }
    }

    for (const department of SIGNATURE_DEPARTMENTS) {
      const xml = buildSignatureFile(request({ department: department.id }))
      const want = expected[department.id]!
      expect(xml).toContain(want.accent)
      expect(xml).toContain(want.label)
      expect(xml).toContain(want.company)
    }
  })

  // Legal is the one that is a different company at a different room, and the
  // one a template written for "the firm" would quietly get wrong.
  it('sends Legal to its own company, room and wordmark', () => {
    const xml = buildSignatureFile(request({ department: 'legal' }))
    expect(xml).toContain('TCF LEGAL FIRM CO., LTD.')
    expect(xml).toContain('Room 183')
    expect(xml).not.toContain('Room 184')
    expect(xml).not.toContain('TOKYO CONSULTING FIRM CO., LTD.')
  })

  it('leaves every other department at Room 184', () => {
    for (const department of SIGNATURE_DEPARTMENTS.filter((d) => d.id !== 'legal')) {
      expect(buildSignatureFile(request({ department: department.id }))).toContain('Room 184')
    }
  })
})

describe('the uids', () => {
  it('are version 5, so eM Client replaces a signature rather than doubling it', () => {
    const xml = buildSignatureFile(request())
    const uids = [...xml.matchAll(/uid="([0-9a-f-]{36})"/g)].map((match) => match[1]!)
    expect(uids).toHaveLength(3)
    for (const uid of uids) {
      expect(uid[14]).toBe('5')
      expect('89ab').toContain(uid[19])
    }
    expect(new Set(uids).size).toBe(3)
  })

  it('are the same every time for the same person', () => {
    const first = buildSignatureFile(request())
    expect(buildSignatureFile(request())).toBe(first)
    // A new job title is the same signature, corrected — not a second one.
    const retitled = buildSignatureFile(request({ jobTitle: 'Senior IT' }))
    const uidsOf = (xml: string): string[] =>
      [...xml.matchAll(/uid="([0-9a-f-]{36})"/g)].map((match) => match[1]!)
    expect(uidsOf(retitled)).toEqual(uidsOf(first))
    expect(retitled).not.toBe(first)
  })

  it('differ once the address or the department does', () => {
    const uidOf = (xml: string): string => /uid="([0-9a-f-]{36})"/.exec(xml)![1]!
    const mine = uidOf(buildSignatureFile(request()))
    expect(uidOf(buildSignatureFile(request({ email: 'someone.else@example.com' })))).not.toBe(mine)
    expect(uidOf(buildSignatureFile(request({ department: 'hr' })))).not.toBe(mine)
  })

  it('matches the published vector for a version-5 uuid', () => {
    // RFC 4122's DNS namespace and "python.org", the worked example everybody
    // checks an implementation against.
    expect(uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'python.org')).toBe(
      '886313e1-3b8a-5372-9b90-0c9aee199e5d'
    )
  })
})

describe('the suggested file name', () => {
  it('names the department and the person', () => {
    expect(suggestedFileName(request())).toBe('IT - Watcharapong Homtong.xml')
    expect(suggestedFileName(request({ department: 'ma', name: 'Thanat Baisopon' }))).toBe(
      'MA - Thanat Baisopon.xml'
    )
  })

  it('drops what Windows will not accept in a file name', () => {
    expect(suggestedFileName(request({ name: 'A/B:C*D?E"F<G>H|I' }))).toBe(
      'IT - A B C D E F G H I.xml'
    )
  })
})

describe('the style catalogue', () => {
  it('offers the set the customer supplied', () => {
    expect(SIGNATURE_STYLES.map((style) => style.id)).toEqual(['start-emclients-2029'])
    expect(SIGNATURE_STYLES[0]!.name).toBe('Start Emclients 2029')
  })

  it('covers all six signatures the firm issues', () => {
    expect(SIGNATURE_DEPARTMENTS.map((department) => department.id)).toEqual([
      'accounting',
      'hr',
      'it',
      'legal',
      'ma',
      'management'
    ])
  })
})

describe('sharing the complete set', () => {
  const template = {
    signatureName: 'TCF IT (Surasak Nakngam)',
    accent: null,
    html: '<table><tr><td style="color:#000"><!-- ▼▼▼ body ▼▼▼ --><div>old</div><!-- ▲▲▲ end ▲▲▲ --></td></tr></table>'
  }

  it('builds the requested welcome email inside the current IT template', () => {
    const message = buildSignatureShareMessage(template, request())
    expect(message.subject).toBe('Email template for new employee (Watcharapong Homtong)')
    expect(message.html).toContain('Dear Watcharapong Homtong,')
    expect(message.html).toContain('Welcome to Tokyo Consulting Firm.')
    expect(message.html).toContain('The IT Department is pleased to provide your email template and signature.')
    expect(message.html).not.toContain('<div>old</div>')
    expect(message.text).toContain('extract it, and follow the instructions in the included guide')
  })

  it('writes an import guide for the recipient and always names a ZIP', () => {
    const xmlName = suggestedFileName({ ...request(), output: 'all' })
    const guide = buildImportGuide(request(), xmlName)
    expect(guide).toContain(xmlName)
    expect(guide).toContain(request().email)
    expect(guide).toContain('Menu > Settings > Import')
    expect(signatureArchiveName(request())).toBe('eM Client - Watcharapong Homtong.zip')
  })
})

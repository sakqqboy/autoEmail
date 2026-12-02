import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseTemplateXml, TemplateError } from '@core/template/load'
import { accentOf, asEmailDocument, compose, HR_ACCENT, injectBody } from '@core/template/compose'
import { buildDepartmentMailTemplate } from '@core/emclient/build'

/**
 * These run against the real signature files that were supplied, not against a
 * fixture — the whole point of Phase 6 is that the template is somebody else's
 * artefact and must be taken as it is.
 */
const TEMPLATES = join(__dirname, '..', 'templates')
const PERIOD = { start: '2026-07-21', end: '2026-08-20' }
const RECIPIENT = 'Suda Wanyee'
const OPTIONS = { logoSrc: 'cid:tcgworkspace-logo' }

async function realTemplate(file: string) {
  return parseTemplateXml(await readFile(join(TEMPLATES, file), 'utf-8'))
}

describe('parseTemplateXml, on the real files', () => {
  it('reads the Lalmisa signature', async () => {
    const template = await realTemplate('HR-Attendance_Lalmisa.xml')
    expect(template.signatureName).toContain('Lalmisa Phacharahemwong')
  })

  it('reads the Janissata signature', async () => {
    const template = await realTemplate('HR-Attendance_Janissata.xml')
    expect(template.signatureName).toContain('Janissata Siangpho')
  })

  it('reads the Surasak signature', async () => {
    const template = await realTemplate('TCF-IT_Surasak.xml')
    expect(template.signatureName).toContain('Surasak Nakngam')
  })

  /*
   * Surasak sends on the IT department's own eM Client template, not the HR
   * one the other two use — it was supplied separately and is the whole reason
   * a profile's template is a per-profile file rather than one shared asset.
   *
   * The export it came from held the frame and the signature card as two
   * separate things, the way eM Client stores them. `TCF-IT_Surasak.xml` is
   * those two put back together in the order a sent message shows them, with
   * the body markers cut into the frame's empty middle. The original export is
   * kept at `template/TCF_IT_Surasak_Nakngam.xml`.
   */
  it('carries the IT frame, the body slot and the signature, in that order', async () => {
    const { html } = await realTemplate('TCF-IT_Surasak.xml')

    const masthead = html.indexOf('TOKYO CONSULTING FIRM')
    const slot = html.indexOf('▼▼▼')
    const signature = html.indexOf('Senior IT')

    expect(masthead).toBeGreaterThan(-1)
    expect(slot).toBeGreaterThan(masthead)
    expect(signature).toBeGreaterThan(slot)
  })

  it('holds no pure white, which eM Client repaints black', async () => {
    // Same reason `paper.ts` exists. The supplied export was #FFFFFF
    // throughout; the shipped copy is off it before `forceLightBody` runs, so
    // the template's own !important hardening survives untouched.
    const { html } = await realTemplate('TCF-IT_Surasak.xml')
    expect(html).not.toContain('#FFFFFF')
  })

  it('lets the composed body keep its own colours', async () => {
    // The frame's body cell declared -webkit-text-fill-color, which is
    // inherited and beats a child's own `color`. Left in, it flattened the
    // navy heading to the same grey as everything around it.
    const { html } = await realTemplate('TCF-IT_Surasak.xml')
    const bodyCell = /<td[^>]*>\s*<!--\s*▼▼▼/.exec(html)

    expect(bodyCell).not.toBeNull()
    expect(bodyCell?.[0]).not.toContain('-webkit-text-fill-color')
  })

  it('un-escapes the HTML rather than returning entities', async () => {
    const { html } = await realTemplate('HR-Attendance_Lalmisa.xml')
    expect(html).toContain('<table')
    expect(html).not.toContain('&lt;table')
  })

  it('keeps the Thai in the signature intact', async () => {
    const { html } = await realTemplate('HR-Attendance_Lalmisa.xml')
    expect(html).toContain('ฝ่ายทรัพยากรบุคคล')
    expect(html).toContain('สรุปตารางการเข้างาน')
  })

  it('still carries the body markers it needs', async () => {
    const { html } = await realTemplate('HR-Attendance_Lalmisa.xml')
    expect(html).toContain('▼▼▼')
    expect(html).toContain('▲▲▲')
  })

  it('refuses a file that is not a settings export', () => {
    expect(() => parseTemplateXml('<hello>world</hello>')).toThrow(TemplateError)
  })

  it('refuses a settings file with no signature in it', () => {
    expect(() => parseTemplateXml('<settings><format-version>15</format-version></settings>')).toThrow(
      /no signature/i
    )
  })
})

describe('injectBody', () => {
  const wrap = (middle: string) =>
    `<td><!-- ▼▼▼ type here ▼▼▼ -->${middle}<!-- ▲▲▲ end body ▲▲▲ --></td>`

  it('replaces what sits between the markers', () => {
    const result = injectBody(wrap('<div>&nbsp;</div>'), '<p>HELLO</p>')
    expect(result).toContain('<p>HELLO</p>')
    expect(result).not.toContain('<div>&nbsp;</div>')
  })

  it('leaves everything outside the markers untouched', () => {
    const result = injectBody(`<header>KEEP</header>${wrap('x')}<footer>KEEP</footer>`, 'Y')
    expect(result).toContain('<header>KEEP</header>')
    expect(result).toContain('<footer>KEEP</footer>')
  })

  it('keeps both markers so the template can be filled again', () => {
    const result = injectBody(wrap('x'), 'Y')
    expect(result).toContain('▼▼▼')
    expect(result).toContain('▲▲▲')
  })

  it('fails loudly rather than sending an empty body when a marker is gone', () => {
    expect(() => injectBody('<td><div>&nbsp;</div></td>', 'Y')).toThrow(/message area is missing/)
  })

  it('fails when the markers are the wrong way round', () => {
    const upsideDown = '<!-- ▲▲▲ end body ▲▲▲ --><!-- ▼▼▼ type here ▼▼▼ -->'
    expect(() => injectBody(upsideDown, 'Y')).toThrow(/upside down/)
  })
})

describe('compose, against the real template', () => {
  it('produces the confirmed subject line', async () => {
    const message = compose(await realTemplate('HR-Attendance_Lalmisa.xml'), PERIOD, RECIPIENT, OPTIONS)
    expect(message.subject).toBe('บันทึกเวลา เข้า-ออก งาน สิงหาคม 2569')
  })

  it('builds the body the client specified, greeting the recipient by name', async () => {
    const message = compose(await realTemplate('HR-Attendance_Lalmisa.xml'), PERIOD, RECIPIENT, OPTIONS)

    expect(message.greeting).toBe('เรียนคุณ Suda Wanyee')
    expect(message.heading).toBe('สรุปตารางเวลาการเข้า-ออกงาน ประจำเดือนสิงหาคม 2569')

    for (const piece of [
      'เรียนคุณ Suda Wanyee',
      'ฝ่ายทรัพยากรบุคคลขอนำส่ง',
      'สรุปตารางเวลาการเข้า-ออกงาน ประจำเดือนสิงหาคม 2569',
      'โปรดดูไฟล์สรุปตารางการเข้างานที่แนบมาพร้อมอีเมลนี้'
    ]) {
      expect(message.html).toContain(piece)
    }

    // The placeholder the template shipped with is gone.
    expect(message.html).not.toContain('min-height:70px')
  })

  it('does not include the removed Link Vault section or its logo', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    expect(message.html).not.toContain('tcgworkspace.com/link-vault')
    expect(message.html).not.toContain('tcgworkspace-logo')
  })

  it('drops the template summary strip that said the same thing twice', async () => {
    const template = await realTemplate('HR-Attendance_Lalmisa.xml')
    // It is in the file as delivered...
    expect(template.html).toContain('Attendance Schedule Summary')

    const message = compose(template, PERIOD, RECIPIENT, OPTIONS)
    // ...and gone from what is actually sent.
    expect(message.html).not.toContain('Attendance Schedule Summary')
    expect(message.html).not.toContain('สรุปตารางการเข้างาน /')
  })

  it('leaves the header and the signature untouched', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    // header
    expect(message.html).toContain('Human Resources Department')
    expect(message.html).toContain('ฝ่ายทรัพยากรบุคคล')
    // footer and signature
    expect(message.html).toContain('Lalmisa Phacharahemwong')
    expect(message.html).toContain('TOKYO CONSULTING FIRM CO., LTD.')
    expect(message.html).toContain('Room 184, 18th Floor')
  })

  it('carries an English translation under each Thai line', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    for (const line of [
      'Dear Suda Wanyee',
      'The Human Resources Department is pleased to send you',
      'Attendance Summary for August 2026',
      'Please see the attendance summary attached to this email'
    ]) {
      expect(message.html).toContain(line)
    }
  })

  it('greets each recipient differently', async () => {
    const template = await realTemplate('HR-Attendance_Lalmisa.xml')
    const one = compose(template, PERIOD, 'Suda Wanyee', OPTIONS)
    const two = compose(template, PERIOD, 'Surasak Nakngam', OPTIONS)

    expect(one.html).toContain('เรียนคุณ Suda Wanyee')
    expect(two.html).toContain('เรียนคุณ Surasak Nakngam')
    expect(one.html).not.toContain('Surasak Nakngam')
  })

  it('escapes a name rather than letting it become markup', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      '<script>x</script>',
      OPTIONS
    )
    expect(message.html).not.toContain('<script>x</script>')
    expect(message.html).toContain('&lt;script&gt;')
  })

  it('keeps the signature around the message', async () => {
    const message = compose(await realTemplate('HR-Attendance_Lalmisa.xml'), PERIOD, RECIPIENT, OPTIONS)
    expect(message.html).toContain('Lalmisa Phacharahemwong')
    expect(message.html).toContain('TOKYO CONSULTING FIRM CO., LTD.')
    expect(message.html).toContain('Human Resources Department')
  })

  it('uses the right signature for the right sender', async () => {
    const message = compose(await realTemplate('HR-Attendance_Janissata.xml'), PERIOD, RECIPIENT, OPTIONS)
    expect(message.html).toContain('Janissata Siangpho')
    expect(message.html).not.toContain('Lalmisa')
  })

  it('composes for every configured sender', async () => {
    // Read from the catalogue rather than listed here, so a sender who moves
    // to a different template — as Surasak did — cannot fall out of this.
    const { profiles } = JSON.parse(await readFile(join(TEMPLATES, 'profiles.json'), 'utf-8')) as {
      profiles: { file: string }[]
    }

    for (const { file } of profiles) {
      const message = compose(await realTemplate(file), PERIOD, RECIPIENT, OPTIONS)
      expect(message.subject).toBe('บันทึกเวลา เข้า-ออก งาน สิงหาคม 2569')
      expect(message.html).toContain(message.heading)
      expect(message.html).toContain(message.greeting)
      expect(message.html).toContain('TOKYO CONSULTING FIRM CO., LTD.')
    }
  })

  it('follows the period rather than hard-coding a month', async () => {
    const template = await realTemplate('HR-Attendance_Lalmisa.xml')
    const december = compose(template, { start: '2026-12-21', end: '2027-01-20' }, RECIPIENT, OPTIONS)
    expect(december.subject).toBe('บันทึกเวลา เข้า-ออก งาน มกราคม 2570')
    expect(december.html).toContain('ประจำเดือนมกราคม 2570')
  })

  it('offers a plain-text alternative as well as HTML', async () => {
    const message = compose(await realTemplate('HR-Attendance_Lalmisa.xml'), PERIOD, RECIPIENT, OPTIONS)
    expect(message.text).toContain('เรียนคุณ Suda Wanyee')
    expect(message.text).not.toContain('tcgworkspace.com/link-vault')
    expect(message.text).not.toContain('<')
  })
})

describe('attendance uses the current Signature Builder collection', () => {
  it.each([
    ['hr' as const, 'HUMAN RESOURCES', '#C25F41'],
    ['it' as const, 'INFORMATION TECHNOLOGY', '#5A4CAE']
  ])('uses the %s department design with the sender signature', (department, label, accent) => {
    const template = buildDepartmentMailTemplate({
      style: 'start-emclients-2029',
      department,
      name: 'Example Sender',
      jobTitle: department === 'it' ? 'Senior IT' : '',
      email: 'sender@example.com',
      mobile: '080-123-4567',
      output: 'all'
    })
    const message = compose(template, PERIOD, RECIPIENT, OPTIONS)
    expect(message.html).toContain(label)
    expect(message.html).toContain(accent)
    expect(message.html).toContain('Example Sender')
    expect(message.html).toContain('sender@example.com')
    expect(message.html).toContain('เรียนคุณ Suda Wanyee')
    expect(message.html).not.toContain('TCF_MESSAGE_BODY_START -->\n<div>&nbsp;</div>')
    expect(message.html).not.toContain('tcgworkspace.com/link-vault')
  })
})

describe('staying light in a dark-mode mail client', () => {
  it('declares that it renders in either colour scheme', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    // Not 'light only'. The area around the card is the mail client's, and in
    // dark mode it is meant to go dark like every other message; holding the
    // whole document light made the entire page white instead.
    expect(message.html).toContain('name="color-scheme" content="light dark"')
    expect(message.html).toContain('name="supported-color-schemes" content="light dark"')
  })

  it('states a white background on the cell that holds the message', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    // The bug this guards: eM Client in dark mode inverted the body because
    // nothing had said what colour it was, so the message came through black.
    const bodyCell = /<td[^>]*background:#FDFBF7[^>]*>\s*<!--\s*▼▼▼/i
    expect(bodyCell.test(message.html)).toBe(true)
    // And with the tiled pixel, which no dark theme repaints.
    expect(message.html).toMatch(/<td[^>]*background="data:image[/]png/i)
  })

  it('states it again on the wrapper around the message itself', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    const afterMarker = message.html.slice(message.html.indexOf('▼▼▼'))
    const upToGreeting = afterMarker.slice(0, afterMarker.indexOf('เรียนคุณ'))
    expect(upToGreeting).toContain('background:#FDFBF7')
  })

  it('uses no pure white anywhere, which is the colour that gets inverted', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    // The template ships #FFFFFF on its outer card. In eM Client's dark theme
    // that value is re-mapped to black while #FFF7F0 and #0E2A47 survive, so
    // every white in the message must be the off-white instead.
    expect(message.html).not.toMatch(/#FFFFFF/i)
    expect(message.html).toMatch(/#FDFBF7/i)
    // The colours that already survived are untouched.
    expect(message.html).toContain('#FFF7F0')
    expect(message.html).toContain('#0E2A47')
  })

  it('leaves the area around the card to the mail client', async () => {
    const message = compose(
      await realTemplate('HR-Attendance_Lalmisa.xml'),
      PERIOD,
      RECIPIENT,
      OPTIONS
    )
    // The body must carry no colour of its own. Painting it is what made the
    // surround white in dark mode, which is not what a dark theme should do.
    const body = /<body[^>]*>/i.exec(message.html)?.[0] ?? ''
    expect(body).not.toMatch(/background/i)
    expect(body).not.toMatch(/bgcolor/i)
    // The card, however, still paints itself.
    expect(message.html).toMatch(/width="640"[^>]*background:#FDFBF7/i)
  })
})

describe('asEmailDocument', () => {
  it('declares UTF-8, which is what keeps Thai from arriving as question marks', () => {
    const document = asEmailDocument('<p>สวัสดี</p>')
    expect(document).toContain('charset="utf-8"')
    expect(document).toContain('<p>สวัสดี</p>')
  })
})


// ---------------------------------------------------------------------------
// The link card's colours
// ---------------------------------------------------------------------------

/*
 * The link card is the one thing the application draws that the template does
 * not, so it is the one thing that can be in the wrong department's colours.
 * Cream and orange inside the purple IT template read as a fragment of
 * somebody else's email.
 *
 * The palette is per template file, not per tool and not global, and a file
 * that says nothing gets exactly what it got before any of this existed —
 * which is what these first two tests are for.
 */
describe('legacy template accent metadata', () => {
  it('leaves a template that states no accent on the HR palette', async () => {
    for (const file of ['HR-Attendance_Lalmisa.xml', 'HR-Attendance_Janissata.xml']) {
      const template = await realTemplate(file)
      expect(template.accent).toBeNull()
      expect(accentOf(template)).toEqual(HR_ACCENT)

    }
  })

  it('draws Surasak’s card in the IT template’s purple instead', async () => {
    const template = await realTemplate('TCF-IT_Surasak.xml')
    expect(template.accent).toEqual({
      card: '#F4F2FB',
      edge: '#DDD7F2',
      rule: '#5A4CAE',
      link: '#4B3F91',
      logo: 'tcg-workspace-logo-it.png'
    })

  })

  it('ignores a half-filled accent rather than merging it with the default', () => {
    // Half a palette is how a purple card ends up with an orange rule down its
    // side, and it would be a file nobody had looked at.
    const half =
      '<settings><signatures><signature name="x">' +
      '<accent card="#F4F2FB" rule="#5A4CAE" />' +
      '<content>&lt;p&gt;hi&lt;/p&gt;</content>' +
      '</signature></signatures></settings>'
    expect(parseTemplateXml(half).accent).toBeNull()
  })

  it('ships a logo rendered on every card colour in use', async () => {
    // The PNG has no alpha — an offscreen capture of a transparent window comes
    // back empty — so its ground is baked in. A card of a different colour that
    // reused the cream file would show a cream rectangle behind the logo.
    const raw = await readFile(join(TEMPLATES, 'profiles.json'), 'utf-8')
    const { profiles } = JSON.parse(raw) as { profiles: { file: string }[] }

    const logos = new Set([HR_ACCENT.logo])
    for (const { file } of profiles) {
      logos.add(accentOf(await realTemplate(file)).logo)
    }

    expect(logos.size).toBeGreaterThan(1)
    for (const logo of logos) {
      await expect(readFile(join(TEMPLATES, logo))).resolves.toBeTruthy()
    }
  })
})

// ---------------------------------------------------------------------------
// The sender catalogue
// ---------------------------------------------------------------------------

describe('profiles.json', () => {
  it('lists every sender, each pointing at a signature that exists', async () => {
    const raw = await readFile(join(TEMPLATES, 'profiles.json'), 'utf-8')
    const catalogue = JSON.parse(raw) as {
      defaultProfileId: string
      profiles: { id: string; file: string; email: string; displayName: string; department: string; mobile: string }[]
    }

    expect(catalogue.profiles.map((p) => p.id)).toEqual(['lalmisa', 'janissata', 'surasak'])
    expect(catalogue.profiles.some((p) => p.id === catalogue.defaultProfileId)).toBe(true)

    for (const profile of catalogue.profiles) {
      // The file is there and is a signature the application can actually read.
      const template = parseTemplateXml(await readFile(join(TEMPLATES, profile.file), 'utf-8'))
      expect(template.signatureName).toContain(profile.displayName)
      expect(profile.email).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)
      expect(['accounting', 'hr', 'it', 'legal', 'ma', 'management']).toContain(profile.department)
      expect(profile.mobile.replace(/\D/g, '').length).toBeGreaterThanOrEqual(7)
    }
  })

  it('has no duplicate ids or addresses', async () => {
    const raw = await readFile(join(TEMPLATES, 'profiles.json'), 'utf-8')
    const { profiles } = JSON.parse(raw) as { profiles: { id: string; email: string }[] }

    expect(new Set(profiles.map((p) => p.id)).size).toBe(profiles.length)
    expect(new Set(profiles.map((p) => p.email.toLowerCase())).size).toBe(profiles.length)
  })
})

import { XMLParser } from 'fast-xml-parser'

/**
 * Reading the supplied email template.
 *
 * What exists is not an email template in the usual sense. It is an **eM
 * Client settings export** (`format-version 15`) holding a *signature*: the
 * whole email lives HTML-escaped inside one `<content>` element, there are no
 * placeholders anywhere in it, and there is no subject.
 *
 * So this module does one job — pull the HTML back out — and `compose.ts`
 * fills in the one thing the template deliberately leaves blank.
 */

export class TemplateError extends Error {
  constructor(
    message: string,
    readonly detail?: string
  ) {
    super(message)
    this.name = 'TemplateError'
  }
}

/**
 * The colours the generated body borrows from the template around it.
 *
 * Only the link card uses them, and only because it is the one thing the
 * application draws that the template does not: everything else in a message
 * is either the template's own markup or plain text on its paper.
 *
 * A template says this only when it needs to. The HR signatures do not, and
 * nothing about them changed when this arrived — the default below is the
 * palette they were already drawn in, moved out of `compose.ts` unaltered.
 * Surasak's IT template says it because its accent is purple, and a cream and
 * orange card in the middle of it read as somebody else's email.
 *
 * `logo` is here rather than derived because the logo PNG has no alpha — an
 * offscreen capture of a transparent window comes back empty, see
 * `scripts/render-logo.cjs`. Its background is baked in, so a card of a
 * different colour needs its own copy of the file.
 */
export interface TemplateAccent {
  /** The card's fill. Must match the ground its logo was rendered on. */
  card: string
  /** The card's hairline border. */
  edge: string
  /** The thick rule down the card's left edge. */
  rule: string
  /** The link text. */
  link: string
  /** File name of the logo, relative to the templates folder. */
  logo: string
}

export interface LoadedTemplate {
  /** The `name` attribute, e.g. `HR – Attendance Schedule (Lalmisa …)`. */
  signatureName: string
  /** The signature's HTML, un-escaped and ready to have a body put into it. */
  html: string
  /** What the file states, or null — in which case the HR palette applies. */
  accent: TemplateAccent | null
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  // The payload is HTML wrapped in entities; without this it comes back as
  // `&lt;table …` and every downstream step sees text instead of markup.
  processEntities: true,
  htmlEntities: true,
  trimValues: false
})

export function parseTemplateXml(xml: string): LoadedTemplate {
  let document: unknown
  try {
    document = parser.parse(xml)
  } catch (error) {
    throw new TemplateError(
      'The email template file could not be read. It may not be a valid settings file.',
      error instanceof Error ? error.message : undefined
    )
  }

  const signature = findSignature(document)
  if (!signature) {
    throw new TemplateError(
      'The email template file contains no signature. Export it again from eM Client, ' +
        'ticking only Signatures.'
    )
  }

  const html = signature.content
  if (typeof html !== 'string' || html.trim() === '') {
    throw new TemplateError('The email template contains no content.')
  }

  return {
    signatureName: typeof signature.name === 'string' ? signature.name : 'Unnamed signature',
    html,
    accent: readAccent(signature.accent)
  }
}

/**
 * Reads `<accent card=… edge=… rule=… link=… logo=… />`, all or nothing.
 *
 * A half-filled element is treated as absent rather than merged with the
 * default. Half a palette is how a purple card ends up with an orange rule
 * down its side, and it would be a file nobody had looked at.
 */
function readAccent(value: unknown): TemplateAccent | null {
  if (!isRecord(value)) return null

  const read = (key: string): string | null => {
    const raw = value[`@${key}`]
    return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null
  }

  const card = read('card')
  const edge = read('edge')
  const rule = read('rule')
  const link = read('link')
  const logo = read('logo')

  if (!card || !edge || !rule || !link || !logo) return null
  return { card, edge, rule, link, logo }
}

interface RawSignature {
  name?: unknown
  content?: unknown
  accent?: unknown
}

/** Walks `settings > signatures > signature`, tolerating one or many. */
function findSignature(document: unknown): RawSignature | null {
  if (!isRecord(document)) return null

  const settings = document['settings']
  if (!isRecord(settings)) return null

  const signatures = settings['signatures']
  if (!isRecord(signatures)) return null

  const signature = signatures['signature']
  const first = Array.isArray(signature) ? signature[0] : signature
  if (!isRecord(first)) return null

  return { name: first['@name'], content: first['content'], accent: first['accent'] }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

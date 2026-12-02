import type { AttendancePeriod } from '@shared/types'
import {
  CLOSING_LINE,
  CLOSING_LINE_EN,
  INTRO_LINE,
  INTRO_LINE_EN,
  greetingFor,
  greetingForEn,
  headingFor,
  headingForEn,
  subjectFor
} from '@shared/thai'
import { TemplateError, type LoadedTemplate, type TemplateAccent } from './load'
import {
  closePaper,
  escapeHtml,
  FONT,
  GRAY,
  NAVY,
  openPaper,
  ORANGE,
  PAPER,
  TEXT,
  WHITE,
  WHITE_PIXEL
} from './paper'

/**
 * Putting the message into the template.
 *
 * The signature leaves its body area empty, fenced by two comment markers,
 * because in eM Client a person types there. Nobody is typing here, so the
 * application supplies the content — Thai first, English underneath, matching
 * the bilingual style of the surrounding template.
 *
 * The header (the navy HR bar) and the footer (the signature and company
 * block) are never touched. The one thing removed besides the placeholder is
 * the template's own "Attendance Schedule Summary" strip, which sat between
 * them and said the same thing the new body now says.
 *
 * Since 2026-08-22 the body greets the recipient by name, so **every message
 * is different**.
 */

/** The sentinels are matched, not the words, so the wording can change. */
const BODY_START = /<!--(?:\s*TCF_MESSAGE_BODY_START\s*|\s*▼▼▼[\s\S]*?▼▼▼\s*)-->/
const BODY_END = /<!--(?:\s*TCF_MESSAGE_BODY_END\s*|\s*▲▲▲[\s\S]*?▲▲▲\s*)-->/

/**
 * The template's old summary strip: one table row between the orange rule and
 * the body slot. Removed wholesale, comment and all.
 */
const OLD_SUMMARY_SECTION =
  /<!--\s*=+\s*SUBJECT LINE[\s\S]*?-->\s*<tr>[\s\S]*?<\/tr>\s*(?=<!--\s*=+\s*BODY)/i

/*
 * The paper, the ink, and the dark-mode defences now live in `paper.ts`,
 * unchanged, because Document Mail Sender needs exactly the same ones. The
 * reasoning behind each value moved with it.
 */

/** Referenced from the HTML; the sender attaches the file under this id. */
export const LOGO_CID = 'tcgworkspace-logo'
export const LOGO_FILE = 'tcg-workspace-logo.png'

/**
 * The link card's colours when a template does not state its own.
 *
 * These are the values the card has always had, lifted here verbatim so that
 * the two HR templates — which say nothing about accents — keep producing
 * byte-for-byte the message they produced before templates could.
 */
export const HR_ACCENT: TemplateAccent = {
  card: '#FFF7F0',
  edge: '#E6EAF1',
  rule: ORANGE,
  link: '#123C6B',
  logo: LOGO_FILE
}

/** The palette this template draws the link card in. */
export function accentOf(template: LoadedTemplate): TemplateAccent {
  return template.accent ?? HR_ACCENT
}

export interface ComposedMessage {
  subject: string
  /** The large line naming the month, for showing in the review screen. */
  heading: string
  /** The greeting, so the review screen can say whose copy is on show. */
  greeting: string
  html: string
  /** A plain-text alternative, so the message is not HTML-only. */
  text: string
}

export interface ComposeOptions {
  /**
   * What the logo's `src` should be.
   *
   * Sending uses `cid:` and attaches the file, which is the only form every
   * mail client renders. The review screen uses a `data:` URI, because an
   * iframe cannot resolve a cid.
   */
  logoSrc: string
}

export function compose(
  template: LoadedTemplate,
  period: AttendancePeriod,
  recipientName: string,
  _options: ComposeOptions
): ComposedMessage {
  const subject = subjectFor(period)
  const heading = headingFor(period)
  const greeting = greetingFor(recipientName)

  const body = bodyHtml({
    greeting,
    greetingEn: greetingForEn(recipientName),
    heading,
    headingEn: headingForEn(period)
  })

  return {
    subject,
    heading,
    greeting,
    html: asEmailDocument(injectBody(forceLightBody(removeOldSummary(template.html)), body)),
    text: [
      greeting,
      INTRO_LINE,
      heading,
      CLOSING_LINE,
      '',
      greetingForEn(recipientName),
      INTRO_LINE_EN,
      headingForEn(period),
      CLOSING_LINE_EN
    ].join('\n')
  }
}

/**
 * The message that goes into the blank slot.
 *
 * Built from tables and inline styles rather than modern CSS, because Outlook
 * ignores most of the latter — the same reason the surrounding signature is
 * built that way.
 */
function bodyHtml(parts: {
  greeting: string
  greetingEn: string
  heading: string
  headingEn: string
}): string {
  // Wrapped in the table from `paper.ts`, which states its own background. A
  // mail client in dark mode inverts anything that has not said what colour it
  // is, which is what turned the body black in eM Client.
  return `
${openPaper()}
<div style="font-family:${FONT};font-size:13px;color:${TEXT};line-height:1.7;${PAPER}">

  <div>${escapeHtml(parts.greeting)}</div>
  <div style="color:${GRAY};font-size:12.5px;">${escapeHtml(parts.greetingEn)}</div>

  <div style="padding:8px 0 0 28px;">${escapeHtml(INTRO_LINE)}</div>
  <div style="padding:0 0 0 28px;color:${GRAY};font-size:12.5px;">${escapeHtml(INTRO_LINE_EN)}</div>

  <div style="font-size:20px;font-weight:bold;color:${NAVY};line-height:1.45;padding:14px 0 2px 0;">${escapeHtml(parts.heading)}</div>
  <div style="font-size:14px;font-weight:bold;color:${GRAY};line-height:1.45;padding:0 0 12px 0;">${escapeHtml(parts.headingEn)}</div>

  <div>${escapeHtml(CLOSING_LINE)}</div>
  <div style="color:${GRAY};font-size:12.5px;">${escapeHtml(CLOSING_LINE_EN)}</div>

</div>
${closePaper()}`
}

/**
 * Drops the template's own summary strip.
 *
 * It said "สรุปตารางการเข้างาน / Attendance Schedule Summary" and asked the
 * reader to look at the attachment — both of which the new body now says, so
 * leaving it in printed the same instruction twice.
 *
 * Absent from a future template, this quietly does nothing: the body slot is
 * what the message actually depends on.
 */
export function removeOldSummary(templateHtml: string): string {
  return templateHtml.replace(OLD_SUMMARY_SECTION, '')
}

/**
 * Makes the message keep a white background in a dark-mode mail client.
 *
 * eM Client, Outlook and Apple Mail all invert colours they were not told
 * about. The header, the link card and the signature each declare their own
 * background and survive; the cell holding the message did not, so in dark
 * mode it came through black with pale text.
 *
 * The fix is to say the colour out loud on the cell that wraps the body.
 */
export function forceLightBody(templateHtml: string): string {
  // The template's own white card gets the full treatment: colour, tiled
  // pixel and color-scheme together. That card is the one whose interior
  // came back black, so it is the one that matters most.
  const painted = templateHtml
    .replace(/background:\s*#FFFFFF/gi, PAPER.replace(/;$/, ''))
    // Anything still saying pure white — the header's white lettering —
    // moves off white too, so no value anywhere in the message is the one
    // being repainted.
    .replace(/#FFFFFF/gi, WHITE)

  // And the cell that wraps the message says its colour out loud, which the
  // template never did.
  return painted.replace(
    /<td([^>]*?)style="([^">]*)"([^>]*)>(\s*<!--(?:\s*TCF_MESSAGE_BODY_START|\s*▼▼▼))/,
    (_match, before, style, after, marker) =>
      `<td${before}bgcolor="${WHITE}" background="${WHITE_PIXEL}" style="${PAPER}${style}"${after}>${marker}`
  )
}

/**
 * Replaces everything between the two markers.
 *
 * If the markers are gone — someone regenerated the signature from a modified
 * `generate.py` — this fails loudly. Sending an email with a silently empty
 * body would be worse than not sending at all.
 */
export function injectBody(templateHtml: string, bodyContent: string): string {
  const start = BODY_START.exec(templateHtml)
  const end = BODY_END.exec(templateHtml)

  if (!start || !end) {
    throw new TemplateError(
      'The email template could not be prepared: its message area is missing.',
      'expected the ▼▼▼ / ▲▲▲ marker comments around the body slot'
    )
  }

  const from = start.index + start[0].length
  const to = end.index

  if (to < from) {
    throw new TemplateError(
      'The email template could not be prepared: its message area is upside down.',
      'the ▲▲▲ end marker appears before the ▼▼▼ start marker'
    )
  }

  return templateHtml.slice(0, from) + `\n${bodyContent}\n` + templateHtml.slice(to)
}

/**
 * Wraps the composed HTML in a minimal document.
 *
 * The signature is a fragment starting at `<table>`. Mail clients cope with
 * that, but declaring UTF-8 explicitly is what keeps Thai from arriving as
 * question marks in the ones that guess.
 */
export function asEmailDocument(html: string): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    // Both schemes, deliberately. Everything outside the card belongs to the
    // mail client: in dark mode that surround should go dark like every other
    // message in the list. Only the card insists on staying light, and it says
    // so on its own tags rather than by holding the whole document light.
    '<meta name="color-scheme" content="light dark">' +
    '<meta name="supported-color-schemes" content="light dark">' +
    // No background on the body. Painting it is what turned the entire page
    // white in dark mode, card and surround alike.
    '</head><body style="margin:0;padding:0;">' +
    html +
    '</body></html>'
  )
}

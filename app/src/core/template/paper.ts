/**
 * The paper an outgoing message is printed on, and the ink used on it.
 *
 * Lifted out of `compose.ts` unchanged when Document Mail Sender arrived and
 * needed the same defences. Nothing here is a preference — every value is the
 * outcome of a message that came back wrong, and the notes say which.
 */

/**
 * The colour the message paper is painted, and the pixel it is painted with.
 *
 * eM Client's dark theme repaints backgrounds it reads as white. The proof
 * came back in two messages: the template’s one pure-white card was
 * repainted black both times, while the cream #FFF7F0 card two lines away
 * survived — same property, same syntax, only the colour differing. Moving to
 * #FFFFFE was not enough, so the test is a tolerance around white rather than
 * an exact match.
 *
 * Hence two defences rather than another guess at where that tolerance ends:
 *
 *   1. A colour offset from white by roughly half of what the cream cards are
 *      offset by. Far enough to read as a chosen colour, near enough that the
 *      eye sees white.
 *   2. A two-pixel PNG of that same colour, tiled. Dark-mode engines repaint
 *      colours; none of them repaint images. If the colour is repainted
 *      anyway, the image still covers it.
 *
 * color-scheme:light rides along, which the Chromium-based clients honour
 * directly. Any client that drops the image falls back to the colour.
 */
export const WHITE = '#FDFBF7'

/** Two pixels of {@link WHITE}, inline so it needs no attachment. */
export const WHITE_PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR42mP4+/v739/fGSAUAFJKC70vsNJBAAAAAElFTkSuQmCC'

/** All three defences as one declaration, ready to paste into a style. */
export const PAPER = `background:${WHITE} url('${WHITE_PIXEL}') repeat;color-scheme:light;`

export const FONT = "Tahoma, 'Segoe UI', Arial, sans-serif"
export const NAVY = '#0E2A47'
export const ORANGE = '#FF7A1A'
export const TEXT = '#25313F'

/**
 * The English lines, and the small print under them.
 *
 * Darker than the template's own grey. That grey sits at about 6.6:1 against
 * the card and was reported as washed out and hard to read; this is nearer
 * 8.5:1, which is legible at 12px while still reading as secondary to the
 * Thai above it.
 */
export const GRAY = '#434E5E'

/** The body is generated, not user HTML, but escaping it costs nothing. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * Opens the table every message body is wrapped in.
 *
 * A mail client in dark mode inverts anything that has not said what colour it
 * is, which is what turned the body black in eM Client. Both tools' bodies go
 * inside this, so neither can forget it.
 */
export function openPaper(): string {
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" ` +
    `bgcolor="${WHITE}" style="width:100%;${PAPER}">\n` +
    `<tr><td bgcolor="${WHITE}" background="${WHITE_PIXEL}" style="${PAPER}padding:0;">`
  )
}

export function closePaper(): string {
  return '</td></tr>\n</table>'
}

import { bodyParagraphs, documentGreeting, type DocumentMessageDraft } from '@shared/documents'
import { TemplateError, type LoadedTemplate } from '../template/load'
import {
  asEmailDocument,
  forceLightBody,
  injectBody,
  removeOldSummary
} from '../template/compose'
import { closePaper, escapeHtml, FONT, openPaper, PAPER, TEXT } from '../template/paper'

/**
 * The Document Mail Sender message.
 *
 * Same envelope as the attendance one — the real eM Client signature, its navy
 * HR bar above and its signature block below, both untouched — and in the slot
 * between them, the greeting followed by whatever the operator wrote:
 *
 *     เรียนคุณ Surasak Nakngam
 *     [the body, as typed, blank lines and all]
 *
 * Only the greeting differs between recipients. The subject and the body are
 * written once per run and go to everybody identically, which is what makes
 * one preview an honest preview of all of them.
 *
 * Two things it deliberately does not have, both of which the attendance
 * message does:
 *
 *   - **No English half.** That message is bilingual because the template it
 *     came from is. This wording was specified in Thai alone, and writing an
 *     English line to sit under it would be inventing words for the department.
 *   - **No TCG Workspace link card.** That card points at the attendance
 *     records. What this tool sends is not known to it, so a link claiming to
 *     lead somewhere relevant would be a guess.
 */

export interface ComposedDocumentMessage {
  subject: string
  /** The greeting, so the review screen can say whose copy is on show. */
  greeting: string
  html: string
  /** A plain-text alternative, so the message is not HTML-only. */
  text: string
}

export function composeDocument(
  template: LoadedTemplate,
  recipientName: string,
  draft: DocumentMessageDraft
): ComposedDocumentMessage {
  const subject = draft.subject.trim()
  const paragraphs = bodyParagraphs(draft.body)

  if (subject === '') {
    throw new TemplateError('The email has no subject line, so no message could be built.')
  }
  if (paragraphs.length === 0) {
    throw new TemplateError('The email has no message in it, so nothing could be built.')
  }

  const greeting = documentGreeting(recipientName)

  return {
    subject,
    greeting,
    html: asEmailDocument(
      injectBody(
        forceLightBody(removeOldSummary(template.html)),
        bodyHtml(greeting, paragraphs)
      )
    ),
    text: [greeting, '', ...paragraphs.map((lines) => lines.join('\n'))].join('\n')
  }
}

/**
 * Built from a table and inline styles rather than modern CSS, for the same
 * reason the signature around it is: Outlook ignores most of the latter.
 *
 * The operator's text is escaped, then their line breaks are put back as
 * `<br>` — which is the only way a mail client keeps them. Typing HTML into
 * the field therefore sends HTML as text, which is the right way round: this
 * is a message box, not a template editor.
 */
function bodyHtml(greeting: string, paragraphs: string[][]): string {
  const written = paragraphs
    .map(
      (lines) =>
        `  <div style="padding:0 0 10px 0;">${lines.map(escapeHtml).join('<br>')}</div>`
    )
    .join('\n')

  return `
${openPaper()}
<div style="font-family:${FONT};font-size:13px;color:${TEXT};line-height:1.7;${PAPER}">

  <div style="padding:0 0 10px 0;">${escapeHtml(greeting)}</div>
${written}

</div>
${closePaper()}`
}

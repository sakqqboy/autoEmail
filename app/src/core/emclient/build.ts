import { createHash } from 'node:crypto'
import { findSignatureDepartment, signatureProblems, type SignatureRequest } from '../../shared/emclient'
import type { LoadedTemplate } from '../template/load'
import originals from './start-emclients-2029.json'

/** HTML imported from the six supplied XML files. Replace only personal fields.
 * Escape HTML before XML; department artwork and dark-mode overrides stay intact. */
const NAMESPACE = '6f1d6e5a-6b2f-4e0c-9a3c-2b9a5f7d81c4'
function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}
function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
export function uuidV5(namespace: string, name: string): string {
  const bytes = Buffer.from(createHash('sha1').update(Buffer.from(namespace.replace(/-/g, ''), 'hex'))
    .update(Buffer.from(name, 'utf8')).digest().subarray(0, 16))
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
function uidFor(request: SignatureRequest, piece: string): string {
  return uuidV5(NAMESPACE, `${request.style}|${request.department}|${request.email.trim().toLowerCase()}|${piece}`)
}
export function suggestedFileName(request: SignatureRequest): string {
  const department = findSignatureDepartment(request.department)
  const parts = [department?.entryName ?? request.department, request.name.trim()]
  if (request.output && request.output !== 'all') parts.push(request.output)
  return `${parts.filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180).replace(/[. ]+$/, '')}.xml`
}
function personalize(html: string, request: SignatureRequest): string {
  const fields = { name: request.name.trim(), jobTitle: request.jobTitle?.trim() ?? '', email: request.email.trim(), mobile: request.mobile.trim() }
  if (!fields.jobTitle) {
    html = html.replace(/<div\b[^>]*>\{\{jobTitle\}\}<\/div>/g, '')
      .replace(/<span\b[^>]*>(?:&nbsp;|&middot;|\s)*\{\{jobTitle\}\}<\/span>/g, '')
  }
  return html.replace(/\{\{(name|jobTitle|email|mobile)\}\}/g, (_match, key: keyof typeof fields) => escape(fields[key]))
}

const CURRENT_BODY_SLOT = /(<td\b[^>]*\bheight="96"[^>]*>)[\s\S]*?(<\/td>)/i

/**
 * Builds the same current department template and personal signature shown by
 * Email Template & Signature Builder, but leaves a stable slot for an
 * application-generated message body.
 */
export function buildDepartmentMailTemplate(request: SignatureRequest): LoadedTemplate {
  const problems = signatureProblems(request)
  if (problems.length) throw new Error(problems.join(' '))
  const department = findSignatureDepartment(request.department)!
  const source = originals[request.department]
  if (!CURRENT_BODY_SLOT.test(source.template)) {
    throw new Error('The current email template has no message area.')
  }
  const template = source.template.replace(
    CURRENT_BODY_SLOT,
    '$1\n<!-- TCF_MESSAGE_BODY_START -->\n<div>&nbsp;</div>\n<!-- TCF_MESSAGE_BODY_END -->\n$2'
  )
  return {
    signatureName: `TCF ${department.entryName} - ${request.name.trim()}`,
    html: `${template}\n${personalize(source.new, request)}`,
    accent: null
  }
}
export function buildSignatureFile(request: SignatureRequest): string {
  const problems = signatureProblems(request)
  if (problems.length) throw new Error(problems.join(' '))
  const department = findSignatureDepartment(request.department)!
  const source = originals[request.department]
  const entry = `TCF ${department.entryName} - ${request.name.trim()}`
  const email = escape(request.email.trim())
  const output = request.output ?? 'all'
  const signatures = output === 'template' ? '' : `
  <signatures>
    <signature uid="${uidFor(request, 'signature-new')}" name="${escape(entry)}" allow-edit="true" overwrite="false">
      <UseFor type="New" position="BeforeQuotedText">${email}</UseFor>
      <content>${escapeText(personalize(source.new, request))}</content>
    </signature>
    <signature uid="${uidFor(request, 'signature-reply')}" name="${escape(`${entry} (Reply)`)}" allow-edit="true" overwrite="false">
      <UseFor type="Reply" position="BeforeQuotedText">${email}</UseFor>
      <UseFor type="Forward" position="BeforeQuotedText">${email}</UseFor>
      <content>${escapeText(personalize(source.reply, request))}</content>
    </signature>
  </signatures>`
  const templates = output === 'signatures' ? '' : `
  <templates>
    <template uid="${uidFor(request, 'template')}" name="${escape(`TCF ${department.entryName}`)}" priority="8" allow-edit="true" overwrite="false">
      <content>${escapeText(source.template)}</content>
      <fontFamily>Segoe UI</fontFamily>
      <fontIsBold>false</fontIsBold>
      <fontIsItalic>false</fontIsItalic>
      <fontSize>12</fontSize>
      <addresses><UseFor type="New">${email}</UseFor></addresses>
    </template>
  </templates>`
  return `<?xml version="1.0" encoding="utf-8"?>
<settings>
  <format-version>15</format-version>
  <crypted>no</crypted>${signatures}${templates}
</settings>
`
}

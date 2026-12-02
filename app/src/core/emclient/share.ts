import type { LoadedTemplate } from '../template/load'
import { asEmailDocument, forceLightBody, injectBody, removeOldSummary } from '../template/compose'
import { escapeHtml, FONT, GRAY, NAVY, TEXT } from '../template/paper'
import { suggestedFileName } from './build'
import type { SignatureRequest } from '../../shared/emclient'

/** The email and instructions sent with a new employee's eM Client bundle. */
export interface SignatureShareMessage {
  subject: string
  html: string
  text: string
}

export function buildSignatureShareMessage(
  template: LoadedTemplate,
  request: SignatureRequest
): SignatureShareMessage {
  const name = request.name.trim()
  const subject = `Email template for new employee (${name})`
  const greeting = `Dear ${name},`
  const lines = [
    'Welcome to Tokyo Consulting Firm.',
    'The IT Department is pleased to provide your email template and signature.',
    'Please download the attached ZIP file, extract it, and follow the instructions in the included guide.'
  ]
  const body = `
<div style="font-family:${FONT};font-size:13px;color:${TEXT};line-height:1.8;">
  <div style="color:${NAVY};font-size:15px;font-weight:700;">${escapeHtml(greeting)}</div>
  <div style="margin-top:14px;">${escapeHtml(lines[0]!)}</div>
  <div style="margin-top:8px;">${escapeHtml(lines[1]!)}</div>
  <div style="margin-top:8px;color:${GRAY};">${escapeHtml(lines[2]!)}</div>
</div>`

  return {
    subject,
    html: asEmailDocument(
      injectBody(forceLightBody(removeOldSummary(template.html)), body)
    ),
    text: [greeting, '', ...lines].join('\n')
  }
}

export function buildImportGuide(request: SignatureRequest, xmlFileName: string): string {
  return [
    'คู่มือการนำเข้า Email Template และ Signature ใน eM Client',
    '========================================================',
    '',
    `สำหรับ: ${request.name.trim()} <${request.email.trim()}>`,
    '',
    '1. แตกไฟล์ ZIP ที่ได้รับจากอีเมล',
    `2. เปิดโปรแกรม eM Client แล้วไปที่ Menu > Settings > Import`,
    `3. เลือกไฟล์ “${xmlFileName}” จากโฟลเดอร์ที่แตกไฟล์ไว้`,
    '4. ดำเนินการตามหน้าจอ Import จนเสร็จ',
    '5. ไปที่ Mail > Templates and Signatures',
    `6. ตรวจสอบว่า Email Template, New email signature และ Reply / forward ผูกกับ ${request.email.trim()}`,
    '7. ทดลองสร้างอีเมลใหม่และตอบกลับอีเมลหนึ่งครั้ง เพื่อตรวจสอบรูปแบบก่อนใช้งานจริง',
    '',
    'หากพบปัญหา กรุณาติดต่อฝ่าย IT'
  ].join('\r\n')
}

export function signatureArchiveName(request: SignatureRequest): string {
  return suggestedFileName({ ...request, output: 'all' })
    .replace(/^[^-]+-\s*/, 'eM Client - ')
    .replace(/\.xml$/i, '.zip')
}

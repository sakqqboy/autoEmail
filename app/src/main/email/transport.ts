import { requireOfficeFile, requireOfficeHost } from '../network-monitor/office-target'
import { createReadStream } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import nodemailer, { type Transporter } from 'nodemailer'
import type SMTPTransport from 'nodemailer/lib/smtp-transport'
import type { SmtpSettings } from '../../shared/types'
import type { MailTransport, OutgoingMessage } from '../../core/email/send'

/**
 * The real SMTP transport.
 *
 * Everything nodemailer-specific lives here so that `core/email/send.ts` stays
 * a plain loop over an interface and can be tested without a network.
 */

export interface TransportIdentity {
  /** Display name shown to the recipient. */
  name: string
  /** Address the message comes from. */
  address: string
}

export function createTransporter(settings: SmtpSettings, password: string): Transporter {
  const options: SMTPTransport.Options = {
    host: settings.host,
    port: settings.port,
    // `secure` means TLS from the first byte, which is port 465. On 587 the
    // connection starts plain and is upgraded, so `requireTLS` is what matters
    // — without it a server that offers STARTTLS could still be used in clear.
    secure: settings.encryption === 'tls',
    requireTLS: settings.encryption === 'starttls',
    // Without this, "None" would not mean none: nodemailer upgrades to
    // STARTTLS whenever the server advertises it, so the setting has to say
    // explicitly that the upgrade is not wanted.
    ignoreTLS: settings.encryption === 'none',
    auth: settings.username ? { user: settings.username, pass: password } : undefined,
    // Pooling is deliberately not enabled. It exists to send in parallel,
    // which is exactly what this application must never do — and nodemailer
    // only pools when given SMTPPool options, so leaving it out is the choice.
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 60_000
  }

  return nodemailer.createTransport(options)
}

/** Wraps a transporter in the interface the sending loop expects. */
export function toMailTransport(
  transporter: Transporter,
  from: TransportIdentity
): MailTransport {
  return {
    async send(message: OutgoingMessage): Promise<void> {
      await transporter.sendMail({
        from: { name: from.name, address: from.address },
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: [
          {
            filename: message.attachmentName,
            // Streamed rather than read into memory: the process never holds
            // a copy of somebody's attendance record longer than it must.
            content: createReadStream(message.attachmentPath),
            contentType: 'application/pdf'
          },
          // Images the body refers to by cid. Sent inline rather than linked,
          // because a remote image is blocked by default in most mail clients.
          ...(message.inlineImages ?? []).map((image) => ({
            filename: image.fileName,
            path: image.path,
            cid: image.cid,
            contentDisposition: 'inline' as const
          }))
        ]
      })
    }
  }
}

/**
 * Checks the server answers and the sign-in is accepted.
 *
 * This sends no email. It is a connection check, not the "test email" feature
 * the brief rules out — nothing reaches a recipient.
 */
export async function verifyConnection(
  settings: SmtpSettings,
  password: string
): Promise<void> {
  await requireOfficeHost(settings.host)
  const transporter = createTransporter(settings, password)
  try {
    await transporter.verify()
  } finally {
    transporter.close()
  }
}

/**
 * Confirms the PDF is still present and readable, immediately before its
 * message is built. Files move between the scan and the run.
 */
export async function verifyAttachment(path: string): Promise<void> {
  await requireOfficeFile(path)
  await access(path, constants.R_OK)
  const info = await stat(path)
  if (!info.isFile()) {
    throw Object.assign(new Error(`${path} is not a file`), { code: 'EISDIR' })
  }
  if (info.size === 0) {
    throw Object.assign(new Error(`${path} is empty`), { code: 'ENOENT' })
  }
}

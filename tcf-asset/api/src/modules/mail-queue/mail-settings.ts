import { programAllowed } from '../app-control/program-access.ts'
import nodemailer from 'nodemailer'
import { z } from 'zod'
import { isAdmin } from '../../auth/guard.ts'
import { ApiError } from '../../common/errors.ts'
import type { RequestContext } from '../../common/context.ts'
import type { SecretVault } from '../../common/secret-vault.ts'
import type { CentralSmtpConfig } from '../../config.ts'
import type { Database } from '../../db/pool.ts'

export const mailSettingsInput = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[a-zA-Z0-9.-]+$/),
  port: z.number().int().min(1).max(65535),
  encryption: z.enum(['starttls', 'tls']),
  username: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(4096).nullable(),
  delayMs: z.number().int().min(0).max(60_000)
}).strict()

const canManage = (context: RequestContext): boolean =>
  context.caller.programAccess ? programAllowed(context.caller,'configuration-reminders',true) : isAdmin(context.caller) || context.caller.department?.portalDepartment === 'it'

function requireIt(context: RequestContext): void {
  if (!canManage(context)) throw ApiError.forbidden('Only IT can manage the shared mail server.')
}

export function createMailSettings(db: Database, vault: SecretVault, fallback: CentralSmtpConfig) {
  // Keep the complete connection in the existing encrypted configuration vault.
  // A restart reads the same value; every workstation receives only metadata.
  async function load(): Promise<CentralSmtpConfig> {
    const row = await db.one<{ payload: string }>(
      `SELECT encrypted_payload AS payload FROM configuration_reminders
       WHERE configuration_key = 'central-smtp' AND encrypted_payload IS NOT NULL`
    )
    if (!row) return { ...fallback }
    const stored = mailSettingsInput.parse(JSON.parse(await vault.open(row.payload)))
    if (!stored.password) throw new Error('The shared mail password is missing.')
    return { ...stored, password: stored.password, enabled: true }
  }

  async function status(context: RequestContext) {
    const config = await load()
    return {
      enabled: config.enabled && Boolean(config.host && (!config.username || config.password)),
      maxAttachmentBytes: 50 * 1024 * 1024,
      canManage: canManage(context),
      smtp: { host: config.host || 'mail-359.thaidata.cloud', port: config.port,
        encryption: config.encryption, username: config.username },
      hasPassword: Boolean(config.password),
      delayMs: config.delayMs
    }
  }

  async function save(context: RequestContext, input: z.infer<typeof mailSettingsInput>) {
    requireIt(context)
    const previous = await load()
    // Do not silently send an existing credential to a changed server/account.
    const sameAccount = previous.host === input.host && previous.port === input.port &&
      previous.encryption === input.encryption && previous.username === input.username
    if (!input.password && !sameAccount) {
      throw ApiError.validation('Enter the password when setting or changing the mail server account.')
    }
    const password = input.password ?? previous.password
    if (!password) throw ApiError.validation('Enter the shared mail account password first.')
    const encrypted = await vault.seal(JSON.stringify({ ...input, password }))
    await db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
      await client.query(
        `INSERT INTO configuration_reminders
          (kind, configuration_key, program_name, configuration_name, details, encrypted_payload,
           created_by, updated_by, updated_at)
         VALUES ('PERMANENT', 'central-smtp', 'Shared Mail Delivery', 'Central SMTP Account',
           'IT manages this account in Mail Sender Settings. Used by all workstations.', $1, $2, $2, now())
         ON CONFLICT (configuration_key) DO UPDATE SET
           encrypted_payload = excluded.encrypted_payload, updated_by = excluded.updated_by,
           updated_at = now(), status = 'ACTIVE', completed_by = NULL, completed_at = NULL`,
        [encrypted, context.caller.user.id]
      )
    })
    return status(context)
  }

  async function verify(context: RequestContext): Promise<{ verifiedAt: string }> {
    requireIt(context)
    const config = await load()
    if (!config.enabled) throw ApiError.validation('Configure the shared mail server first.')
    const transport = nodemailer.createTransport({
      host: config.host, port: config.port, secure: config.encryption === 'tls',
      requireTLS: config.encryption === 'starttls',
      auth: config.username ? { user: config.username, pass: config.password } : undefined,
      connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 20_000
    })
    try {
      await transport.verify()
      return { verifiedAt: new Date().toISOString() }
    } catch {
      // SMTP libraries can include server responses or credentials in errors.
      throw ApiError.validation('The shared mail connection failed. Check the server, encryption and account password.')
    } finally {
      transport.close()
    }
  }
  return { load, status, save, verify }
}

export type MailSettings = ReturnType<typeof createMailSettings>

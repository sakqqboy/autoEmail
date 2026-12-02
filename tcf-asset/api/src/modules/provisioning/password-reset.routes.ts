import { programAllowed, requireProgram } from '../app-control/program-access.ts'
import { Router } from 'express'
import { z } from 'zod'
import { isAdmin } from '../../auth/guard.ts'
import { requestContext, type RequestContext } from '../../common/context.ts'
import { ApiError } from '../../common/errors.ts'
import { sendData } from '../../common/http.ts'
import { parse } from '../../common/validate.ts'
import type { Database } from '../../db/pool.ts'
import type { ProvisioningDeps } from './provisioning.service.ts'
import type { PasswordResetOutcome } from './thaidata.provider.ts'
import { normalizeAddress, sameAddress, validateAddress } from './email.ts'
import { generatePassword } from './password.ts'

const addressInput = z.object({ address: z.string().trim().min(3).max(254) }).strict()
const resetInput = z.object({
  address: z.string().trim().min(3).max(254), operationId: z.string().uuid(),
  mode: z.enum(['random', 'manual']), password: z.string().max(128).optional()
}).strict().superRefine((input, context) => {
  if (input.mode === 'manual' && (!input.password || !/^[!-~]{12,128}$/.test(input.password) ||
      !/[a-z]/.test(input.password) || !/[A-Z]/.test(input.password) || !/[0-9]/.test(input.password) || !/[^a-zA-Z0-9]/.test(input.password))) {
    context.addIssue({ code: 'custom', path: ['password'], message: 'Use 12–128 characters with uppercase, lowercase, a number and a symbol, without spaces.' })
  }
  if (input.mode === 'random' && input.password !== undefined) context.addIssue({ code: 'custom', path: ['password'], message: 'Do not send a password in random mode.' })
})

function requireIt(context: RequestContext): void {
  if (context.caller.programAccess) return requireProgram(context.caller, 'reset-email-password', false)
  if (context.caller.department?.portalDepartment !== 'it' && !isAdmin(context.caller)) {
    throw ApiError.forbidden('Only IT or a system administrator can reset email passwords.')
  }
}

async function verify(context: RequestContext, deps: ProvisioningDeps, input: string) {
  requireIt(context)
  const address = normalizeAddress(input)
  const domain = address.slice(address.lastIndexOf('@') + 1)
  const matches = deps.services.filter((entry) => entry.domain.toLowerCase() === domain)
  if (matches.length !== 1) throw ApiError.validation('This email domain does not have a unique configured provider.')
  const service = matches[0]!
  if (validateAddress(address, service.domain).length) throw ApiError.validation('Enter a valid company email address.')
  if (!service.provider.resetPassword) throw ApiError.validation('Password reset is not available for this provider.')
  if (!service.serverCredential) throw ApiError.validation('IT must configure this provider in Configuration Reminders.')
  const credential = await service.serverCredential.token(context.caller.user.id)
  let addresses: string[] | null
  try { addresses = await service.provider.listAddresses(credential) }
  catch { addresses = null }
  if (addresses === null) throw new ApiError('DIRECTORY_UNAVAILABLE', 'The provider mailbox list could not be verified. Check Configuration Reminders.')
  const canonical = addresses.find((entry) => sameAddress(entry, address))
  if (!canonical) throw ApiError.notFound('This email address is not a mailbox at the detected provider.')
  return { service, credential, address: canonical }
}

export function passwordResetRoutes(db: Database, deps: ProvisioningDeps): Router {
  const routes = Router()
  routes.use('/email-password-reset', (_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next() })
  routes.post('/email-password-reset/check', async (request, response) => {
    const context = requestContext(db, request)
    requireIt(context)
    const input = parse(addressInput, request.body)
    const { service, address } = await verify(context, deps, input.address)
    sendData(response, { address, providerName: service.providerName, domain: service.domain, simulated: service.simulated })
  })
  routes.post('/email-password-reset/reset', async (request, response) => {
    const context = requestContext(db, request)
    requireIt(context)
    const input = parse(resetInput, request.body)
    const { service, credential, address } = await verify(context, deps, input.address)
    const audit = { ...context.audit, userId: context.caller.user.id }
    await db.transaction(audit, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`email-reset:${address.toLowerCase()}`])
      // After a process crash, the outcome is unknown; a new deliberate operation
      // may proceed after the bounded provider requests have certainly ended.
      await client.query("UPDATE email_password_resets SET status = 'UNKNOWN', completed_at = now() WHERE lower(address) = lower($1) AND status = 'STARTED' AND started_at < now() - interval '5 minutes'", [address])
      const claim = await client.query(`INSERT INTO email_password_resets (operation_id, address, provider_name, actor_id, status)
        VALUES ($1, $2, $3, $4, 'STARTED') ON CONFLICT DO NOTHING RETURNING operation_id`,
      [input.operationId, address, service.providerName, context.caller.user.id])
      if (!claim.rowCount) throw ApiError.conflict('This reset was already submitted or another reset is in progress. Check the mailbox before starting a new reset.')
      await client.query('SELECT record_audit($1, $2, $3, $4::jsonb)', ['email_password_reset', input.operationId, 'password.reset.started', JSON.stringify({ address, provider: service.providerName })])
    })
    const password = input.mode === 'manual' ? input.password! : generatePassword()
    let outcome: PasswordResetOutcome
    try { outcome = await service.provider.resetPassword!(address, password, credential) }
    catch { outcome = { kind: 'unknown', message: 'The provider did not confirm the result. Check the mailbox before starting another reset.' } }
    const status = outcome.kind === 'changed' ? 'CHANGED' : outcome.kind === 'unknown' ? 'UNKNOWN' : 'REFUSED'
    // Never store the response: it contains the password shown once to IT.
    try {
      await db.transaction(audit, async (client) => {
        await client.query('UPDATE email_password_resets SET status = $2, completed_at = now() WHERE operation_id = $1', [input.operationId, status])
        await client.query('SELECT record_audit($1, $2, $3, $4::jsonb)', ['email_password_reset', input.operationId, 'password.reset.result', JSON.stringify({ address, provider: service.providerName, status })])
      })
    } catch { /* Preserve the one-time handover even if final audit storage fails. The durable STARTED claim remains. */ }
    sendData(response, { address, providerName: service.providerName, simulated: service.simulated, ...outcome,
      ...(outcome.kind === 'changed' ? { password } : {}) })
  })
  return routes
}

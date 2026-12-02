import { programAllowed } from '../app-control/program-access.ts'
/**
 * Mailboxes for new employees: the rules, in the order a request meets them.
 *
 * HR fills in who has joined, checks the address and creates the mailboxes
 * here — **one person at a
 * time**, with a generated password each, and with one person's failure left
 * as one person's failure.
 *
 * ── The four rules ────────────────────────────────────────────────────────
 *
 *  1. **HR owns the whole workflow.** `requireProvisioner` in `auth/guard.ts`
 *     checks that the operator belongs to HR (or is the break-glass system
 *     administrator). Both providers read IT's encrypted configuration
 *     server-side; HR never enters or receives either credential.
 *
 *  2. **One at a time, and one failure is one failure.** The loop below is the
 *     same shape as the send loop in TCF Connect's HR tools and for the same
 *     reason: a batch that fans out is a batch where nobody can say what
 *     happened to whom. Each outcome is written before the next person is
 *     attempted, so a server that dies mid-run leaves a truthful record.
 *
 *  3. **A created mailbox is never created twice.** A re-run attempts the
 *     lines that are still PENDING or FAILED and leaves CREATED and SKIPPED
 *     alone. Migration 030 keeps the mailbox identity and creation outcome
 *     immutable while allowing HR to complete general details afterward.
 *
 *  4. **Passwords stay out of logs and general HR reads.** The creation answer
 *     hands the initial password to HR. Since 19 Oct 2026, computer requests
 *     also retain it encrypted for the IT-only computer inbox. Other mailbox
 *     passwords are discarded after the creation answer.
 *
 * ── Stopping on an expired token ──────────────────────────────────────────
 *
 * Their token lasts about five hours and a batch can outlive one. A 401 part
 * way through triggers one server-side renewal and retries that mailbox once.
 * If renewal needs IT or the provider still refuses, the run stops with the
 * remaining rows PENDING and preserves the one-time passwords already created.
 */
import { requireProvisioner, requireRequester, isAuditor, isProvisioner } from '../../auth/guard.ts'
import type { RequestContext } from '../../common/context.ts'
import type { SecretVault } from '../../common/secret-vault.ts'
import { ApiError } from '../../common/errors.ts'
import type { Client } from '../../db/pool.ts'
import { normalizeAddress, sameAddress, validateAddress } from './email.ts'
import { buildNotification, type NotificationDraft } from './notification.ts'
import { generatePassword } from './password.ts'
import * as repository from './provisioning.repository.ts'
import type { ItemStatus, RequestRow, RequestStatus } from './provisioning.repository.ts'
import { pause, type MailboxProvider } from './thaidata.provider.ts'
import { minutesLeft, type TokenSource } from './token.ts'
import { availability, reserveComputerRequests, cancelComputerRequests } from './computers.ts'

export interface ProvisioningSettings {
  serviceId: string
  domain: string
  webmailUrl: string
  quotaBytes: number
  /** Milliseconds between one mailbox and the next. */
  pauseMs: number
  /** True when no real mailbox is opened — the simulated provider is in place. */
  simulated: boolean
  providerName: string
  /** The generated password must be changed by the provider at first sign-in. */
  passwordChangeRequired: boolean
  credentialLabel: string
  credentialPlaceholder: string
  credentialHint: string
}

export interface ProvisioningService extends ProvisioningSettings {
  provider: MailboxProvider
  tokens: TokenSource
  /** Server-managed encrypted credential, used instead of an operator field. */
  serverCredential?: {
    configured(): Promise<boolean>
    token(actorId?: number): Promise<string>
    renew?(rejectedToken: string, actorId?: number): Promise<string>
  }
}

export interface ProvisioningDeps {
  secretVault: SecretVault
  /** First is the default used by older clients that do not send serviceId. */
  services: ProvisioningService[]
}

/** A PROCESSING request older than this was abandoned by a server that died. */
const STALE_RUN_MS = 15 * 60 * 1000

export interface ItemInput {
  employeeRef?: string | null
  employeeUserId?: number | null
  address: string
  displayName: string
  jobTitle?: string | null
  department?: string | null
  computerChoice?: 'EXISTING' | 'REQUEST_IT' | null
  phone?: string | null
  birthDate?: string | null
  startDate?: string | null
  note?: string | null
}

export interface RequestInput {
  note?: string | null
  /** The mailbox service/domain chosen on the request form. */
  serviceId?: string | null
  items: ItemInput[]
}

/** One line of the answer to the call that created the mailboxes. */
export interface ProvisionedMailbox {
  lineNo: number
  address: string
  displayName: string
  status: ItemStatus
  /** Present once, for a mailbox created in this call. Never stored. */
  password?: string
  error?: string | null
}

export interface ProvisionResult {
  request: RequestRow
  mailboxes: ProvisionedMailbox[]
  /** Why the run stopped early, when it did. */
  halted: { reason: 'UNAUTHORIZED' | 'UNAVAILABLE'; message: string } | null
  /** The note to send on, with the passwords in it. Shown once. */
  notification: NotificationDraft
  passwordChangeRequired: boolean
}

// ── reading ───────────────────────────────────────────────────────────────

export async function settingsFor(context: RequestContext, deps: ProvisioningDeps): Promise<Record<string, unknown>> {
  const fallback = defaultService(deps)
  const services = await Promise.all(deps.services.map(async (service) => ({
    serviceId: service.serviceId,
    domain: service.domain,
    webmailUrl: service.webmailUrl,
    providerName: service.providerName,
    simulated: service.simulated,
    requiresOperatorCredential: !service.serverCredential && service.tokens.requiresOperator,
    credentialConfigured: service.serverCredential ? await service.serverCredential.configured() : true,
    credentialStrategy: service.serverCredential ? 'STORED_CONFIGURATION' : service.tokens.strategy,
    credentialLabel: service.credentialLabel,
    credentialPlaceholder: service.credentialPlaceholder,
    credentialHint: service.credentialHint,
    passwordChangeRequired: service.passwordChangeRequired
  })))
  return {
    // Keep the original fields for installed clients during the update. New
    // clients use `services` and record the selected service on the request.
    serviceId: fallback.serviceId,
    domain: fallback.domain,
    webmailUrl: fallback.webmailUrl,
    simulated: deps.services.every((service) => service.simulated),
    defaultServiceId: fallback.serviceId,
    services,
    // What the screen may offer. The server checks all of it again.
    mayRequest: context.caller.programAccess ? programAllowed(context.caller,'new-employee-email',true) : isProvisioner(context.caller),
    mayProvision: context.caller.programAccess ? programAllowed(context.caller,'new-employee-email',true) : isProvisioner(context.caller),
    requiresOperatorToken: !fallback.serverCredential && fallback.tokens.requiresOperator,
    tokenStrategy: fallback.serverCredential ? 'STORED_CONFIGURATION' : fallback.tokens.strategy
  }
}

export interface ServiceConnection {
  serviceId: string
  domain: string
  state: 'READY' | 'FAILED' | 'CREDENTIAL_REQUIRED'
  ready: boolean
  requiresOperatorCredential: boolean
  mailboxCount: number | null
  checkedAt: string
  message: string
}

/** Checks provider readiness on entry and domain selection, renewing expired stored tokens. */
export async function serviceConnection(
  context: RequestContext,
  deps: ProvisioningDeps,
  serviceId: string,
  operatorToken?: string
): Promise<ServiceConnection> {
  requireProvisioner(context.caller, 'check the mail provider')
  const service = serviceById(deps, serviceId)
  const checkedAt = new Date().toISOString()
  const requiresOperatorCredential = !service.serverCredential && service.tokens.requiresOperator

  if (service.serverCredential && !(await service.serverCredential.configured())) {
    return { serviceId, domain: service.domain, state: 'FAILED', ready: false, requiresOperatorCredential: false,
      mailboxCount: null, checkedAt, message: 'The stored provider configuration is missing. Contact IT.' }
  }
  if (requiresOperatorCredential && !operatorToken) {
    return { serviceId, domain: service.domain, state: 'CREDENTIAL_REQUIRED', ready: false, requiresOperatorCredential: true,
      mailboxCount: null, checkedAt, message: 'Enter a current mail provider token to test this domain.' }
  }

  try {
    const token = service.serverCredential
      ? await service.serverCredential.token(context.caller.user.id)
      : service.tokens.tokenFor(operatorToken)
    const addresses = await service.provider.listAddresses(token)
    if (addresses === null) {
      return { serviceId, domain: service.domain, state: 'FAILED', ready: false, requiresOperatorCredential,
        mailboxCount: null, checkedAt, message: 'The mail provider did not accept the connection. Contact IT.' }
    }
    return { serviceId, domain: service.domain, state: 'READY', ready: true, requiresOperatorCredential,
      mailboxCount: addresses.length, checkedAt, message: 'The provider connection is ready.' }
  } catch {
    return { serviceId, domain: service.domain, state: 'FAILED', ready: false, requiresOperatorCredential,
      mailboxCount: null, checkedAt, message: 'The mail provider connection could not be verified. Contact IT.' }
  }
}

/** Complete live mailbox list for the selected provider; credentials never leave this service. */
export async function providerMailboxes(
  context: RequestContext,
  deps: ProvisioningDeps,
  serviceId: string,
  operatorToken?: string
): Promise<{ serviceId: string; domain: string; addresses: string[]; checkedAt: string }> {
  requireProvisioner(context.caller, 'view mailboxes at the mail provider')
  const service = serviceById(deps, serviceId)
  if (service.serverCredential && !(await service.serverCredential.configured())) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'The stored provider configuration is missing. Contact IT.')
  }
  if (!service.serverCredential && service.tokens.requiresOperator && !operatorToken) {
    throw ApiError.validation('Enter a current mail provider token to view every mailbox for this domain.')
  }
  const token = service.serverCredential
    ? await service.serverCredential.token(context.caller.user.id)
    : service.tokens.tokenFor(operatorToken)
  const addresses = await service.provider.listAddresses(token)
  if (addresses === null) {
    throw new ApiError('DIRECTORY_UNAVAILABLE', 'The mail provider did not return its mailbox list. Contact IT.')
  }
  return {
    serviceId,
    domain: service.domain,
    addresses: [...new Set(addresses.map((address) => address.trim()).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, 'en', { sensitivity: 'base' })),
    checkedAt: new Date().toISOString()
  }
}

export async function searchEmployees(
  context: RequestContext,
  q: string,
  limit = 20
): Promise<repository.DirectoryMatch[]> {
  requireRequester(context.caller)
  return repository.searchDirectory(context.db, q, Math.min(limit, 50))
}

export interface ListFilter {
  status?: RequestStatus
  outstanding?: boolean
  mine?: boolean
  q?: string
  page: number
  pageSize: number
  sort?: string
}

/**
 * What the caller may see.
 *
 * HR and the administrator see every request because HR owns the workflow from
 * start to finish. An auditor sees them for the same reason they see the
 * ledger. Everybody else is outside this HR-only program.
 */
export async function list(
  context: RequestContext,
  filter: ListFilter
): Promise<{ rows: RequestRow[]; total: number }> {
  const seesEverything = isProvisioner(context.caller) || isAuditor(context.caller)
  if (!seesEverything) {
    throw ApiError.forbidden('Only HR can view new-employee mailbox batches.')
  }
  const scope: repository.RequestFilter = {
    status: filter.status,
    outstanding: filter.outstanding,
    q: filter.q,
    page: filter.page,
    pageSize: filter.pageSize,
    sort: filter.sort
  }
  if (filter.mine) {
    scope.requestedBy = context.caller.user.id
  }
  return repository.listRequests(context.db, viewerOf(context), scope)
}

export async function get(context: RequestContext, id: number): Promise<RequestRow> {
  const request = await repository.requestById(context.db, viewerOf(context), id)
  if (!request) throw ApiError.notFound('That request is not here.')
  assertMayRead(context, request)
  return request
}

// ── writing ───────────────────────────────────────────────────────────────

export async function create(
  context: RequestContext,
  deps: ProvisioningDeps,
  input: RequestInput
): Promise<RequestRow> {
  requireRequester(context.caller)
  const service = serviceByInput(deps, input.serviceId)
  const items = checkedItems(input.items, service.domain)

  const id = await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, (client) =>
    repository.insertRequest(
      client,
      {
        serviceId: service.serviceId,
        requestedBy: context.caller.user.id,
        requesterDepartmentId: context.caller.user.departmentId,
        note: trimmed(input.note)
      },
      items
    )
  )
  return readBack(context, id)
}

/** Changing a request while it is still a draft. Nothing else may be edited. */
export async function update(
  context: RequestContext,
  deps: ProvisioningDeps,
  id: number,
  input: RequestInput
): Promise<RequestRow> {
  const request = await get(context, id)
  assertOwner(context, request)
  if (request.status !== 'DRAFT') {
    throw ApiError.conflict('This request is ready to create and can no longer be edited. Withdraw it and start again if the details are wrong.')
  }
  const service = serviceById(deps, request.serviceId)
  if (input.serviceId && input.serviceId !== request.serviceId) {
    throw ApiError.conflict('The mail domain on a saved draft cannot be changed. Withdraw it and start a new request.')
  }
  const items = checkedItems(input.items, service.domain)

  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    const current = await lockedRequest(context, client, id)
    assertOwner(context, current)
    if (current.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be edited.')
    await repository.setRequestNote(client, id, trimmed(input.note))
    await repository.replaceItems(client, id, items)
  })
  return readBack(context, id)
}

export interface CreatedDetailsInput {
  jobTitle: string | null
  department: string | null
  startDate: string | null
  birthDate: string | null
  phone: string | null
  computerChoice: 'EXISTING' | 'REQUEST_IT'
}

/** HR edits intake details for a created mailbox without changing its identity or outcome. */
export async function updateCreatedDetails(
  context: RequestContext, requestId: number, itemId: number, input: CreatedDetailsInput
): Promise<RequestRow> {
  requireProvisioner(context.caller)
  const request = await get(context, requestId)
  assertOwner(context, request)
  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    const current = await lockedRequest(context, client, requestId)
    assertOwner(context, current)
    const item = current.items.find((entry) => entry.id === itemId)
    if (!item) throw ApiError.notFound('That mailbox is not in this request.')
    if (item.status !== 'CREATED') throw ApiError.conflict('General details can be edited after the mailbox is created.')

    const jobTitle = trimmed(input.jobTitle)
    const department = trimmed(input.department)
    const startDate = trimmed(input.startDate)
    const birthDate = trimmed(input.birthDate)
    const phone = trimmed(input.phone)

    // Lock the stock row before reading the IT request, matching IT's lock order.
    await client.query('SELECT id FROM it_computer_stock WHERE id = 1 FOR UPDATE')
    const { rows: computerRows } = await client.query<{
      id: number; status: string; picked_by: number | null
    }>('SELECT id::int, status, picked_by FROM it_computer_requests WHERE provisioning_item_id = $1 FOR UPDATE', [itemId])
    const computer = computerRows[0]

    if (input.computerChoice === 'REQUEST_IT') {
      if (!phone || !department || !birthDate) {
        throw ApiError.validation('A computer request needs a phone number, department and date of birth.')
      }
      if (!computer) {
        const stock = await availability(client)
        if (stock.available < 1) throw ApiError.conflict('IT Asset has no unreserved computers available. Ask IT to register or return a computer.')
        await client.query(
          `INSERT INTO it_computer_requests
             (provisioning_item_id, email_address, employee_name, phone, department, birth_date, requested_by)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7)`,
          [itemId, item.address, item.displayName, phone, department, birthDate, context.caller.user.id]
        )
        await auditItem(client, 'computer.request.create', itemId, { requestId })
      } else if (computer.status === 'REQUESTED' || computer.status === 'READY') {
        await client.query(
          'UPDATE it_computer_requests SET phone = $2, department = $3, birth_date = $4::date WHERE id = $1',
          [computer.id, phone, department, birthDate]
        )
      } else if (computer.status === 'CANCELLED') {
        throw ApiError.conflict('This computer request was cancelled. Contact IT before requesting one again.')
      }
    } else if (computer && item.computerChoice === 'REQUEST_IT') {
      if (computer.status !== 'REQUESTED' || computer.picked_by !== null) {
        throw ApiError.conflict('IT has already started this computer request. Contact IT before changing the choice.')
      }
      await client.query(
        "UPDATE it_computer_requests SET status = 'CANCELLED', handled_by = $2, handled_at = now() WHERE id = $1",
        [computer.id, context.caller.user.id]
      )
      await auditItem(client, 'computer.request.cancel', itemId, { requestId })
    }

    await client.query(
      `UPDATE provisioning_items SET job_title = $2, department = $3, start_date = $4::date,
         birth_date = $5::date, phone = $6, computer_choice = $7 WHERE id = $1`,
      [itemId, jobTitle, department, startDate, birthDate, phone, input.computerChoice]
    )
    await auditItem(client, 'details.update', itemId, { requestId, computerChoice: input.computerChoice })
  })
  return readBack(context, requestId)
}

export interface PreviewLine {
  lineNo: number
  address: string
  displayName: string
  /** Reasons this line cannot be run. */
  problems: string[]
  /** Reasons to look again before running it. */
  warnings: string[]
  willCreate: boolean
}

export interface Preview {
  lines: PreviewLine[]
  ready: boolean
  /**
   * Whether the vendor's own list of mailboxes was consulted. False when
   * saved provider configuration was unavailable — the check is then the
   * addresses this server has created, which is not the same thing.
   */
  checkedAgainstProvider: boolean
  /**
   * How long the saved token has left, from its own `exp` claim, so a long
   * batch is not started on the last minute of one. `null` where a credential
   * does not expire. It warns and never refuses: the vendor decides
   * whether a token is still good, and a clock on this side has no standing to
   * say otherwise.
   */
  tokenMinutesLeft: number | null
}

/**
 * The dry run: everything that can be known without creating anything.
 *
 * Format, domain, the same address twice in one request, and an address this
 * server has already opened. With valid saved configuration it also asks the
 * vendor for its own list, which is the only authority on what exists.
 */
export async function preview(
  context: RequestContext,
  deps: ProvisioningDeps,
  id: number,
  operatorToken?: string
): Promise<Preview> {
  const request = await get(context, id)
  const service = serviceById(deps, request.serviceId)

  let existing: string[] | null = null
  let tokenMinutesLeft: number | null = null
  const storedCredentialReady = service.serverCredential ? await service.serverCredential.configured() : false
  if (operatorToken || (isProvisioner(context.caller) && (storedCredentialReady || !service.tokens.requiresOperator))) {
    requireProvisioner(context.caller, 'check the mail provider')
    const token = service.serverCredential ? await service.serverCredential.token(context.caller.user.id) : service.tokens.tokenFor(operatorToken)
    tokenMinutesLeft = service.tokens.strategy === 'OPERATOR_TOKEN' ? minutesLeft(token) : null
    existing = await service.provider.listAddresses(token)
  }
  const alreadyCreatedHere = await repository.addressesAlreadyCreated(
    context.db,
    request.items.map((item) => item.address)
  )

  const lines: PreviewLine[] = request.items.map((item) => {
    const problems = validateAddress(item.address, service.domain).map((problem) => problem.message)
    const warnings: string[] = []

    const twice = request.items.filter((other) => sameAddress(other.address, item.address)).length > 1
    if (twice) problems.push('This address appears twice in this request.')

    if (item.status === 'CREATED') {
      warnings.push('Already created by this request — it will be left alone.')
    } else if (item.status === 'SKIPPED') {
      warnings.push('The mail provider said this address already exists.')
    } else {
      if (alreadyCreatedHere.some((address) => sameAddress(address, item.address))) {
        warnings.push('A mailbox at this address was already created through another request.')
      }
      if (existing?.some((address) => sameAddress(address, item.address))) {
        warnings.push('This address already exists on the mail service. It will be reported as already there.')
      }
    }
    if (!item.displayName.trim()) problems.push('This line has no name to put on the mailbox.')

    return {
      lineNo: item.lineNo,
      address: item.address,
      displayName: item.displayName,
      problems,
      warnings,
      willCreate: problems.length === 0 && (item.status === 'PENDING' || item.status === 'FAILED')
    }
  })

  return {
    lines,
    ready: lines.length > 0 && lines.every((line) => line.problems.length === 0),
    checkedAgainstProvider: existing !== null,
    tokenMinutesLeft
  }
}

export async function submit(context: RequestContext, deps: ProvisioningDeps, id: number): Promise<RequestRow> {
  const request = await get(context, id)
  const service = serviceById(deps, request.serviceId)
  assertOwner(context, request)
  if (request.status !== 'DRAFT') {
    throw ApiError.conflict(`This request is already ${wording(request.status)}.`)
  }
  if (request.items.length === 0) {
    throw ApiError.validation('Add at least one person before continuing to mailbox creation.')
  }
  for (const item of request.items) {
    const problems = validateAddress(item.address, service.domain)
    if (problems.length > 0) {
      throw ApiError.validation(`Line ${item.lineNo} (${item.address}): ${problems[0]!.message}`, [
        { field: `items.${item.lineNo}.address`, message: problems[0]!.message }
      ])
    }
  }

  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    const current = await lockedRequest(context, client, id)
    assertOwner(context, current)
    if (current.status !== 'DRAFT') throw ApiError.conflict('Only a draft can be submitted.')
    await reserveComputerRequests(client, id, context.caller.user.id)
    await repository.setStatus(client, id, 'SUBMITTED')
    await audit(client, 'request.submit', id, { items: request.items.length })
  })
  return readBack(context, id)
}

/** HR withdrawing a request before any mailbox has been created. */
export async function cancel(context: RequestContext, id: number, reason: string | null): Promise<RequestRow> {
  const request = await get(context, id)
  assertOwner(context, request)
  if (!['DRAFT', 'SUBMITTED'].includes(request.status)) {
    throw ApiError.conflict(`This request is ${wording(request.status)} and can no longer be withdrawn.`)
  }
  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    const current = await lockedRequest(context, client, id)
    assertOwner(context, current)
    if (!['DRAFT', 'SUBMITTED'].includes(current.status)) throw ApiError.conflict('This request can no longer be withdrawn.')
    await cancelComputerRequests(client, id, context.caller.user.id)
    await repository.setStatus(client, id, 'CANCELLED')
    if (reason) await repository.setRequestNote(client, id, reason)
    await audit(client, 'request.cancel', id, {})
  })
  return readBack(context, id)
}

export async function reject(context: RequestContext, id: number, reason: string): Promise<RequestRow> {
  requireProvisioner(context.caller, 'turn a mailbox request down')
  const request = await get(context, id)
  if (request.status !== 'SUBMITTED') {
    throw ApiError.conflict(`This request is ${wording(request.status)}, not waiting for a decision.`)
  }
  await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
    const current = await lockedRequest(context, client, id)
    if (current.status !== 'SUBMITTED') throw ApiError.conflict('This request is no longer waiting for a decision.')
    await repository.setReview(client, id, 'REJECTED', context.caller.user.id, reason)
    await audit(client, 'request.reject', id, { reason })
  })
  return readBack(context, id)
}

/**
 * HR confirming the checked batch and creating the mailboxes, in one call.
 *
 * There is no IT approval. `reviewed_by` and `reviewed_at` are legacy column
 * names; they now record the HR operator who started creation, so a run that
 * dies half way still says who performed it.
 */
export async function provision(
  context: RequestContext,
  deps: ProvisioningDeps,
  id: number,
  input: { token?: string; note?: string | null }
): Promise<ProvisionResult> {
  requireProvisioner(context.caller)

  const request = await get(context, id)
  const service = serviceById(deps, request.serviceId)
  let token = service.serverCredential ? await service.serverCredential.token(context.caller.user.id) : service.tokens.tokenFor(input.token)
  if (!['SUBMITTED', 'APPROVED', 'PARTIAL', 'FAILED', 'PROCESSING'].includes(request.status)) {
    throw ApiError.conflict(`This request is ${wording(request.status)}; there is nothing to create.`)
  }
  if (request.status === 'PROCESSING' && Date.now() - Date.parse(request.updatedAt) < STALE_RUN_MS) {
    throw ApiError.conflict('Somebody is running this request right now. Open it again in a moment to see how it went.')
  }

  const runnable = await context.db.transaction(
    { ...context.audit, userId: context.caller.user.id },
    async (client) => {
      const current = await lockedRequest(context, client, id)
      if (current.serviceId !== service.serviceId) throw ApiError.conflict('This request belongs to a different mail service. Ask the system administrator to check the server configuration.')
      if (!['SUBMITTED', 'APPROVED', 'PARTIAL', 'FAILED', 'PROCESSING'].includes(current.status)) {
        throw ApiError.conflict('This request is no longer ready to run.')
      }
      if (current.status === 'PROCESSING' && Date.now() - Date.parse(current.updatedAt) < STALE_RUN_MS) {
        throw ApiError.conflict('Somebody is running this request right now.')
      }
      const lines = await repository.itemsToRun(client, id)
      await repository.setReview(client, id, 'PROCESSING', context.caller.user.id, trimmed(input.note))
      await audit(client, 'request.provision', id, { lines: lines.length })
      return lines
    }
  )

  const done = new Map<number, ProvisionedMailbox>()
  let halted: ProvisionResult['halted'] = null

  try {
    for (const line of runnable) {
      const password = generatePassword()
      // Prepare encryption before contacting the provider so a key failure
      // cannot leave a newly created mailbox without its IT handover.
      const encryptedPassword = line.computerChoice === 'REQUEST_IT'
        ? await deps.secretVault.seal(password) : null
      const mailbox = {
        address: line.address,
        displayName: line.displayName,
        password,
        // THAI DATA can force a first-sign-in change; DirectAdmin's POP API
        // cannot. IT computer requests retain the initial handover encrypted.
        mustChangePassword: service.passwordChangeRequired,
        quotaBytes: service.quotaBytes
      }
      let outcome = await service.provider.createMailbox(mailbox, token)
      if (outcome.kind === 'unauthorized' && service.serverCredential?.renew) {
        try {
          token = await service.serverCredential.renew(token, context.caller.user.id)
          outcome = await service.provider.createMailbox(mailbox, token)
        } catch {
          halted = { reason: 'UNAUTHORIZED', message: 'THAI DATA token renewal needs IT attention. Contact IT.' }
          break
        }
      }

      if (outcome.kind === 'unauthorized' || outcome.kind === 'unavailable') {
        // Everything not yet attempted stays PENDING, including this one.
        halted = { reason: outcome.kind === 'unauthorized' ? 'UNAUTHORIZED' : 'UNAVAILABLE', message: outcome.message }
        break
      }

      const status: ItemStatus = outcome.kind === 'created' ? 'CREATED' : outcome.kind === 'duplicate' ? 'SKIPPED' : 'FAILED'
      await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
        // Heartbeat prevents a long, healthy batch being claimed as abandoned.
        await repository.setStatus(client, id, 'PROCESSING')
        if (outcome.kind === 'created') {
          await repository.markItemCreated(client, line.id)
          if (encryptedPassword) {
            await client.query(
              'UPDATE it_computer_requests SET encrypted_email_password = $2 WHERE provisioning_item_id = $1',
              [line.id, encryptedPassword]
            )
          }
        } else {
          await repository.markItemOutcome(client, line.id, status as 'SKIPPED' | 'FAILED', outcome.message)
        }
        // The address and the outcome, never the password and never the token.
        await auditItem(client, outcome.kind === 'created' ? 'mailbox.create' : 'mailbox.refused', line.id, {
          requestId: id,
          address: line.address,
          status
        })
      })

      done.set(line.id, {
        lineNo: line.lineNo,
        address: line.address,
        displayName: line.displayName,
        status,
        ...(outcome.kind === 'created' ? { password } : { error: outcome.message })
      })

      // One at a time, with a breath between: their side is a shared service
      // and a burst from one office is how an address ends up rate limited.
      if (service.pauseMs > 0) await pause(service.pauseMs)
    }
  } finally {
    await context.db.transaction({ ...context.audit, userId: context.caller.user.id }, async (client) => {
      const after = await repository.requestById(client, viewerOf(context), id)
      await repository.setStatus(client, id, finalStatus(after))
    })
  }

  const after = await repository.requestById(context.db, viewerOf(context), id)
  if (!after) throw ApiError.internal('a provisioning request vanished while it was being run')

  // Nothing was created and the token was the reason: the operator needs a new
  // one, and there is no result worth reading. Anything else comes back as a
  // result, because work was done and it has to be reported.
  if (halted?.reason === 'UNAUTHORIZED' && done.size === 0) {
    throw ApiError.unauthorized(halted.message)
  }

  const mailboxes: ProvisionedMailbox[] = after.items.map((item) => {
    const ran = done.get(item.id)
    return ran ?? {
      lineNo: item.lineNo,
      address: item.address,
      displayName: item.displayName,
      status: item.status,
      error: item.error
    }
  })

  return {
    request: after,
    mailboxes,
    halted,
    notification: buildNotification({
      requestId: id,
      requestedBy: after.requestedBy.displayName,
      createdBy: context.caller.user.displayName,
      note: after.note,
      mailboxes,
      webmailUrl: service.webmailUrl,
      passwordChangeRequired: service.passwordChangeRequired,
      withPasswords: true
    }),
    passwordChangeRequired: service.passwordChangeRequired
  }
}

/**
 * The note again, later, without the passwords.
 *
 * They are not stored, so they cannot be here. The draft says so in a sentence
 * rather than leaving the line blank, because a blank reads as a bug and sends
 * somebody looking for a setting that does not exist.
 */
export async function notification(
  context: RequestContext,
  deps: ProvisioningDeps,
  id: number
): Promise<NotificationDraft> {
  const request = await get(context, id)
  const service = serviceById(deps, request.serviceId)
  return buildNotification({
    requestId: id,
    requestedBy: request.requestedBy.displayName,
    createdBy: request.reviewedBy?.displayName ?? null,
    note: request.note,
    mailboxes: request.items.map((item) => ({
      lineNo: item.lineNo,
      address: item.address,
      displayName: item.displayName,
      status: item.status,
      error: item.error
    })),
    webmailUrl: service.webmailUrl,
    passwordChangeRequired: service.passwordChangeRequired,
    withPasswords: false
  })
}

// ── the small print ───────────────────────────────────────────────────────

function finalStatus(request: RequestRow | undefined): RequestStatus {
  if (!request) return 'FAILED'
  const { created, skipped, failed, pending } = request.counts
  const outstanding = failed + pending
  if (outstanding === 0) return 'COMPLETED'
  return created + skipped > 0 ? 'PARTIAL' : 'FAILED'
}

function checkedItems(items: ItemInput[], domain: string): repository.NewItem[] {
  if (items.length === 0) throw ApiError.validation('Add at least one person.')
  const seen: string[] = []
  return items.map((item, index) => {
    const address = normalizeAddress(item.address)
    const problems = validateAddress(address, domain)
    if (problems.length > 0) {
      throw ApiError.validation(`Line ${index + 1}: ${problems[0]!.message}`, [
        { field: `items.${index}.address`, message: problems[0]!.message }
      ])
    }
    if (seen.some((other) => sameAddress(other, address))) {
      throw ApiError.validation(`Line ${index + 1}: ${address} is in this request twice.`, [
        { field: `items.${index}.address`, message: 'This address is already on another line.' }
      ])
    }
    seen.push(address)
    if (!item.displayName.trim()) {
      throw ApiError.validation(`Line ${index + 1}: the mailbox needs a name on it.`, [
        { field: `items.${index}.displayName`, message: 'This is required.' }
      ])
    }
    return {
      employeeRef: trimmed(item.employeeRef),
      employeeUserId: item.employeeUserId ?? null,
      address,
      displayName: item.displayName.trim(),
      jobTitle: trimmed(item.jobTitle),
      department: trimmed(item.department),
      computerChoice: item.computerChoice ?? null,
      phone: trimmed(item.phone),
      birthDate: trimmed(item.birthDate),
      startDate: trimmed(item.startDate),
      note: trimmed(item.note)
    }
  })
}

function defaultService(deps: ProvisioningDeps): ProvisioningService {
  const service = deps.services[0]
  if (!service) throw ApiError.internal('No mailbox service is configured.')
  return service
}

function serviceByInput(deps: ProvisioningDeps, serviceId: string | null | undefined): ProvisioningService {
  return serviceId ? serviceById(deps, serviceId) : defaultService(deps)
}

function serviceById(deps: ProvisioningDeps, serviceId: string): ProvisioningService {
  const service = deps.services.find((entry) => entry.serviceId === serviceId)
  if (!service) {
    throw ApiError.conflict('This request belongs to a mail service that is not configured on this server. Ask the system administrator to check the server configuration.')
  }
  return service
}

function assertMayRead(context: RequestContext, request: RequestRow): void {
  if (isProvisioner(context.caller) || isAuditor(context.caller)) return
  // Not a 403: somebody who may not read a request should not learn it exists.
  throw ApiError.notFound('That request is not here.')
}

/**
 * Changing or withdrawing a request: the department that raised it.
 *
 * `mine` is the row's own answer to "is this yours", worked out in the same
 * SELECT the screen reads — so the button the screen offers and the rule the
 * server applies cannot come apart.
 */
function assertOwner(_context: RequestContext, request: RequestRow): void {
  if (request.mine) return
  throw ApiError.forbidden('Only the department that raised this request can change it.')
}

async function readBack(context: RequestContext, id: number): Promise<RequestRow> {
  const written = await repository.requestById(context.db, viewerOf(context), id)
  if (!written) throw ApiError.internal('a provisioning request was written but could not be read back')
  return written
}

async function lockedRequest(context: RequestContext, client: Client, id: number): Promise<RequestRow> {
  const request = await repository.lockRequest(client, viewerOf(context), id)
  if (!request) throw ApiError.notFound('That request is not here.')
  assertMayRead(context, request)
  return request
}

function audit(client: Client, action: string, id: number, detail: Record<string, unknown>): Promise<unknown> {
  return client.query('SELECT record_audit($1, $2, $3, $4::jsonb)', [
    'provisioning_request',
    String(id),
    action,
    JSON.stringify(detail)
  ])
}

function auditItem(client: Client, action: string, id: number, detail: Record<string, unknown>): Promise<unknown> {
  return client.query('SELECT record_audit($1, $2, $3, $4::jsonb)', [
    'provisioning_item',
    String(id),
    action,
    JSON.stringify(detail)
  ])
}

/** Who is reading, for the `mine` flag every row carries. */
function viewerOf(context: RequestContext): repository.Viewer {
  return { userId: context.caller.user.id, departmentId: context.caller.user.departmentId }
}

function trimmed(value: string | null | undefined): string | null {
  const text = value?.trim()
  return text ? text : null
}

/** A status in the words the operator sees it in on the screen. */
function wording(status: RequestStatus): string {
  switch (status) {
    case 'DRAFT': return 'still a draft'
    case 'SUBMITTED': return 'ready to create'
    case 'APPROVED': return 'ready to create'
    case 'PROCESSING': return 'being run'
    case 'COMPLETED': return 'finished'
    case 'PARTIAL': return 'part done'
    case 'FAILED': return 'failed'
    case 'REJECTED': return 'closed without creation'
    case 'CANCELLED': return 'withdrawn'
  }
}

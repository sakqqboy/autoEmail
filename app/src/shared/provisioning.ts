import type { DepartmentId } from './departments'

/**
 * What TCF Connect knows about "Email for New Employee".
 *
 * HR records who has joined, checks the addresses and opens the mailboxes
 * against the company's mail provider. The request, the work list and the
 * creating all live on the TCF ASSET server so HR colleagues on two machines
 * see the same truthful record.
 *
 * Passwords never belong in HR request reads or drafts. The creation answer
 * hands them to HR once. Since 19 Oct 2026, ComputerRequest.initialPassword is
 * the explicit exception: the server retains it encrypted for the IT inbox.
 *
 * ── Why the address rules are here as well as on the server ───────────────
 *
 * So the form can say "that is the group's domain, not ours" as it is typed,
 * rather than after a round trip. The server checks all of it again and its
 * answer is the one that counts — the same arrangement, and the same reason,
 * as the rank ladder in `announcements.ts`. `tests/provisioning.test.ts` reads
 * the server's `email.ts` and fails if the two have drifted apart.
 */

/** The original/default domain. The server's `settings.services` is authoritative. */
export const EMAIL_DOMAIN = 'tokyoconsultingfirmthailand.com'
export const IAPF_EMAIL_DOMAIN = 'iapf-auditfirm.com'

/** What `password.ts` on the server generates. Shown to the operator, never chosen. */
export const PASSWORD_LENGTH = 16

const LOCAL_PART = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/

/**
 * Trim, drop stray spaces, lower-case the domain — and leave the part before
 * the @ exactly as it was typed. `S.Marisa` is what goes on the business card;
 * lower-casing it to "normalise" would quietly change what was asked for.
 */
export function normalizeAddress(input: string): string {
  const text = input.trim().replace(/\s+/g, '')
  const at = text.lastIndexOf('@')
  if (at < 1) return text
  return `${text.slice(0, at)}@${text.slice(at + 1).toLowerCase()}`
}

/** Whether two addresses name one mailbox. Case-insensitive, both parts. */
export function sameAddress(a: string, b: string): boolean {
  return normalizeAddress(a).toLowerCase() === normalizeAddress(b).toLowerCase()
}

/** Everything wrong with an address, in the order a person would notice it. */
export function addressProblems(input: string, domain: string = EMAIL_DOMAIN): string[] {
  const address = normalizeAddress(input)
  if (address === '') return ['Type the email address to create.']

  const at = address.lastIndexOf('@')
  if (at < 0) return [`An address needs the domain: name@${domain}`]

  const local = address.slice(0, at)
  const host = address.slice(at + 1)
  const problems: string[] = []

  if (host !== domain.toLowerCase()) problems.push(`Mailboxes can only be created on @${domain}.`)
  if (local.length === 0) {
    problems.push('There is nothing before the @.')
  } else if (local.length > 64) {
    problems.push('The part before the @ is longer than 64 characters.')
  } else if (!LOCAL_PART.test(local)) {
    problems.push(
      'The part before the @ can use letters, digits, a dot, a hyphen and an underscore, and must start and end with a letter or digit.'
    )
  } else if (local.includes('..')) {
    problems.push('The part before the @ has two dots together.')
  }
  if (address.length > 254) problems.push('The address is longer than 254 characters.')
  return problems
}

export function isValidAddress(input: string, domain: string = EMAIL_DOMAIN): boolean {
  return addressProblems(input, domain).length === 0
}

/**
 * The address the company would ordinarily give somebody: the surname's
 * initial, a dot, the given name — `Marisa Samakkasettakorn` → `S.Marisa@…`.
 *
 * Offered, never applied. The convention belongs to HR, including its
 * exceptions, and a program that renamed somebody's mailbox on their behalf
 * would be wrong in a way nobody notices until the mail bounces. An empty
 * string means "no suggestion", and the field is then left alone.
 */
export function suggestAddress(displayName: string, domain: string = EMAIL_DOMAIN): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[^A-Za-z0-9-]/g, ''))
    .filter(Boolean)
  if (parts.length < 2) return ''
  const given = parts[0]!
  const surname = parts[parts.length - 1]!
  const suggested = `${surname[0]!.toUpperCase()}.${given[0]!.toUpperCase()}${given.slice(1)}@${domain}`
  return isValidAddress(suggested, domain) ? suggested : ''
}

// ── what the server sends ─────────────────────────────────────────────────

export type ProvisioningRequestStatus =
  | 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PROCESSING'
  | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'REJECTED' | 'CANCELLED'

export type ProvisioningItemStatus = 'PENDING' | 'CREATED' | 'FAILED' | 'SKIPPED'

export interface ProvisioningPerson {
  id: number
  displayName: string
  employeeCode: string | null
}

/** Public welcome details for created mailboxes starting today in Bangkok. */
export interface NewStarter {
  id: number
  displayName: string
  jobTitle: string | null
  department: string | null
  startDate: string
  tcgUserId: string | null
  photoId: string | null
}

export interface ProvisioningItem {
  id: number
  lineNo: number
  employeeRef: string | null
  address: string
  displayName: string
  jobTitle: string | null
  department: string | null
  computerChoice: 'EXISTING' | 'REQUEST_IT' | null
  computerRequestStatus: 'REQUESTED' | 'READY' | 'FULFILLED' | 'UNABLE' | 'CANCELLED' | null
  computerRequestPicked: boolean
  phone: string | null
  birthDate: string | null
  /** `YYYY-MM-DD`, a Bangkok calendar day rather than an instant. */
  startDate: string | null
  note: string | null
  status: ProvisioningItemStatus
  error: string | null
  provisionedAt: string | null
}

export interface ProvisioningRequest {
  id: number
  serviceId: string
  status: ProvisioningRequestStatus
  note: string | null
  requestedBy: ProvisioningPerson
  requesterDepartment: { id: number; code: string; nameEn: string } | null
  reviewedBy: ProvisioningPerson | null
  reviewedAt: string | null
  reviewNote: string | null
  createdAt: string
  updatedAt: string
  counts: { total: number; created: number; failed: number; skipped: number; pending: number }
  items: ProvisioningItem[]
  /**
   * Whether this request belongs to the reader — theirs, or their
   * department's. The server's answer, not the screen's: HR sees every mailbox
   * request and another department cannot take ownership of one.
   */
  mine: boolean
}

/** `GET /email-provisioning/settings` — what this person may be offered. */
export interface ProvisioningSettings {
  /** Legacy/default service fields, kept while installed clients update. */
  serviceId: string
  domain: string
  webmailUrl: string
  /** True where no mailbox is really opened. Said plainly on the screen. */
  simulated: boolean
  mayRequest: boolean
  mayProvision: boolean
  /** Legacy capability flag; installed services use IT-managed configuration. */
  requiresOperatorToken: boolean
  tokenStrategy: 'OPERATOR_TOKEN' | 'OFFICIAL_KEY' | 'DIRECTADMIN_LOGIN_KEY' | 'STORED_CONFIGURATION'
  defaultServiceId: string
  services: ProvisioningServiceSettings[]
}

export interface ProvisioningServiceSettings {
  serviceId: string
  domain: string
  webmailUrl: string
  providerName: string
  simulated: boolean
  requiresOperatorCredential: boolean
  credentialConfigured: boolean
  credentialStrategy: 'OPERATOR_TOKEN' | 'OFFICIAL_KEY' | 'DIRECTADMIN_LOGIN_KEY' | 'STORED_CONFIGURATION'
  credentialLabel: string
  credentialPlaceholder: string
  credentialHint: string
  passwordChangeRequired: boolean
}

export interface ProvisioningServiceConnection {
  serviceId: string
  domain: string
  state: 'READY' | 'FAILED' | 'CREDENTIAL_REQUIRED'
  ready: boolean
  requiresOperatorCredential: boolean
  mailboxCount: number | null
  checkedAt: string
  message: string
}

export interface ProviderMailboxList {
  serviceId: string
  domain: string
  addresses: string[]
  checkedAt: string
}

export interface ProvisioningEmployee {
  userId: number
  tcgUserId: string
  employeeCode: string | null
  displayName: string
  department: string | null
  tcgRole: string | null
}

export interface ProvisioningPreviewLine {
  lineNo: number
  address: string
  displayName: string
  /** Reasons this line cannot be run. */
  problems: string[]
  /** Reasons to look again before running it. */
  warnings: string[]
  willCreate: boolean
}

export interface ProvisioningPreview {
  lines: ProvisioningPreviewLine[]
  ready: boolean
  /**
   * Whether the provider's own list was consulted. False when the saved
   * configuration was unavailable, and the screen says which check it made.
   */
  checkedAgainstProvider: boolean
  /**
   * Minutes left on the saved expiring token, read from the token itself. Null
   * for credentials without an expiry. It is a warning, never a refusal.
   */
  tokenMinutesLeft: number | null
}

export interface NotificationDraft {
  subject: string
  body: string
  includesPasswords: boolean
}

/** One line of the creation answer, including the initial password for HR. */
export interface ProvisionedMailbox {
  lineNo: number
  address: string
  displayName: string
  status: ProvisioningItemStatus
  password?: string
  error?: string | null
}

export interface ProvisionResult {
  request: ProvisioningRequest
  mailboxes: ProvisionedMailbox[]
  halted: { reason: 'UNAUTHORIZED' | 'UNAVAILABLE'; message: string } | null
  notification: NotificationDraft
  passwordChangeRequired: boolean
}

/** What the form sends for one new employee. */
export interface NewProvisioningItem {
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

export interface NewProvisioningRequest {
  note?: string | null
  serviceId?: string | null
  items: NewProvisioningItem[]
}

export interface CreatedMailboxDetails {
  jobTitle: string | null
  department: string | null
  startDate: string | null
  birthDate: string | null
  phone: string | null
  computerChoice: 'EXISTING' | 'REQUEST_IT'
}

/** The department that owns and operates this program from start to finish. */
export const PROVISIONING_DEPARTMENT: DepartmentId = 'hr'

export const MAX_ITEMS_PER_REQUEST = 50

export interface ComputerAvailability {
  onHand: number
  reserved: number
  available: number
}

export interface ComputerRequest {
  id: number
  emailAddress: string
  /** HR-created initial password; unavailable for historical/uncreated mailboxes. */
  initialPassword: string | null
  employeeName: string
  phone: string
  department: string
  birthDate: string
  status: 'REQUESTED' | 'READY' | 'FULFILLED' | 'UNABLE' | 'CANCELLED'
  requestedAt: string
  pickedBy: { id: number; displayName: string } | null
  pickedAt: string | null
  readyAt?: string | null
  handledAt: string | null
  failureReason: string | null
  canPick: boolean
  canResolve: boolean
}

/** Password-free details from an IT computer handover for the signature builder. */
export interface CompletedComputerHandover {
  id: number
  employeeName: string
  emailAddress: string
  mobile: string
  department: string
  handledAt: string
}

export const provisioningPaths = {
  newStartersToday: '/email-provisioning/new-starters/today',
  settings: '/email-provisioning/settings',
  employees: '/email-provisioning/employees/search',
  requests: '/email-provisioning/requests',
  request: (id: number): string => `/email-provisioning/requests/${id}`,
  details: (requestId: number, itemId: number): string => `/email-provisioning/requests/${requestId}/items/${itemId}/details`,
  preview: (id: number): string => `/email-provisioning/requests/${id}/preview`,
  submit: (id: number): string => `/email-provisioning/requests/${id}/submit`,
  cancel: (id: number): string => `/email-provisioning/requests/${id}/cancel`,
  reject: (id: number): string => `/email-provisioning/requests/${id}/reject`,
  provision: (id: number): string => `/email-provisioning/requests/${id}/provision`,
  notification: (id: number): string => `/email-provisioning/requests/${id}/notification`,
  connection: (serviceId: string): string => `/email-provisioning/services/${encodeURIComponent(serviceId)}/connection`,
  mailboxes: (serviceId: string): string => `/email-provisioning/services/${encodeURIComponent(serviceId)}/mailboxes`,
  computerAvailability: '/email-provisioning/computers/availability',
  computerStock: '/email-provisioning/computers/stock',
  computerRequests: '/email-provisioning/computers/requests',
  completedComputerHandovers: '/email-provisioning/computers/completed-handovers',
  computerRequestAction: (id: number, action: 'pick' | 'ready' | 'fulfill' | 'unable'): string => `/email-provisioning/computers/requests/${id}/${action}`
} as const

/** A status in the words the screen shows it in. */
export function statusWording(status: ProvisioningRequestStatus): string {
  switch (status) {
    case 'DRAFT': return 'Draft'
    case 'SUBMITTED': return 'Ready to create'
    // Kept only for records written by the retired IT-approval workflow.
    case 'APPROVED': return 'Ready to create'
    case 'PROCESSING': return 'Being run'
    case 'COMPLETED': return 'Done'
    case 'PARTIAL': return 'Part done'
    case 'FAILED': return 'Failed'
    case 'REJECTED': return 'Closed without creation'
    case 'CANCELLED': return 'Withdrawn'
  }
}

export function itemWording(status: ProvisioningItemStatus): string {
  switch (status) {
    case 'PENDING': return 'Waiting'
    case 'CREATED': return 'Created'
    case 'FAILED': return 'Failed'
    case 'SKIPPED': return 'Already there'
  }
}

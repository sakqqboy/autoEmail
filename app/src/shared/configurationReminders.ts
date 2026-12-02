/** Shared contract for permanent and expiring IT-managed configuration. */
export interface ConfigurationReminder {
  id: number
  kind: 'PERMANENT' | 'EXPIRING'
  configurationKey: string | null
  programName: string
  configurationName: string
  expiresOn: string | null
  remindOn: string | null
  details: string | null
  status: 'ACTIVE' | 'COMPLETED'
  isDue: boolean
  secretConfigured: boolean
  createdBy: { id: number; displayName: string; employeeCode: string | null }
  completedBy: { id: number; displayName: string; employeeCode: string | null } | null
  updatedBy: { id: number; displayName: string; employeeCode: string | null } | null
  createdAt: string
  completedAt: string | null
  updatedAt: string | null
}

export interface NewConfigurationReminder {
  kind: 'PERMANENT' | 'EXPIRING'
  programName: string
  configurationName: string
  expiresOn?: string | null
  details?: string | null
}

export interface DirectAdminCredentialStatus {
  configured: boolean
  login: string | null
  loginKeyHint: string | null
  updatedAt: string | null
  updatedBy: { id: number; displayName: string; employeeCode: string | null } | null
}

export interface DirectAdminCredentialInput {
  login: string
  loginKey: string
}

export interface DirectAdminConnectionResult {
  connected: boolean
  mailboxCount: number | null
  checkedAt: string
  message: string
}

export interface ThaiDataCredentialStatus {
  configured: boolean
  tokenHint: string | null
  expiresAt: string | null
  expiresOn: string | null
  remindOn: string | null
  minutesLeft: number | null
  expired: boolean
  updatedAt: string | null
  updatedBy: { id: number; displayName: string; employeeCode: string | null } | null
}

export interface ThaiDataCredentialInput {
  token: string
}

export interface ThaiDataRenewalAccountStatus {
  configured: boolean
  email: string | null
  updatedAt: string | null
  updatedBy: { id: number; displayName: string; employeeCode: string | null } | null
}

export interface ThaiDataRenewalAccountInput {
  email: string
  password: string
}

export interface ThaiDataRenewedResult {
  status: 'connected'
  credential: ThaiDataCredentialStatus
  connection: DirectAdminConnectionResult
}

export interface ThaiDataVerificationRequiredResult {
  status: 'verification_required'
  challengeId: string
  referenceCode: string
  expiresAt: string
}

export type ThaiDataRenewalResult = ThaiDataRenewedResult | ThaiDataVerificationRequiredResult

export interface ThaiDataRenewalConfirmationInput {
  challengeId: string
  code: string
}

/** The one vendor page IT needs when the saved THAI DATA token must be replaced. */
export const THAI_DATA_MAILBOXES_URL =
  'https://enterprise.thaidata.cloud/shared-email-hosting/1015571?tab=mailboxes'

/**
 * A saved, unexpired token is checked before sending IT to the provider.
 * Missing, expired or provider-rejected configuration goes straight to renewal.
 */
export function shouldOpenThaiDataPortal(
  status: ThaiDataCredentialStatus | null,
  connection?: Pick<DirectAdminConnectionResult, 'connected'> | null
): boolean {
  return !status?.configured || status.expired || connection?.connected === false
}

export const configurationReminderPaths = {
  list: '/configuration-reminders',
  forMe: '/configuration-reminders/for-me',
  directAdminCredential: '/configuration-reminders/directadmin-credential',
  testDirectAdminCredential: '/configuration-reminders/directadmin-credential/test',
  thaiDataCredential: '/configuration-reminders/thaidata-credential',
  testThaiDataCredential: '/configuration-reminders/thaidata-credential/test',
  renewThaiDataCredential: '/configuration-reminders/thaidata-credential/renew',
  confirmThaiDataRenewal: '/configuration-reminders/thaidata-credential/renew/confirm',
  thaiDataRenewalAccount: '/configuration-reminders/thaidata-renewal-account',
  reminder: (id: number): string => `/configuration-reminders/${id}`
} as const

/** One day before expiry, expressed as a local calendar date. */
export function previousCalendarDay(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`)
  if (!Number.isFinite(parsed.valueOf())) return ''
  parsed.setUTCDate(parsed.getUTCDate() - 1)
  return parsed.toISOString().slice(0, 10)
}

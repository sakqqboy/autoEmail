export interface EmailPasswordCheck {
  address: string
  providerName: string
  domain: string
  simulated: boolean
}
export interface EmailPasswordResetInput {
  address: string
  operationId: string
  mode: 'random' | 'manual'
  password?: string
}
export type EmailPasswordResetResult = {
  address: string
  providerName: string
  simulated: boolean
} & (
  | { kind: 'changed'; password: string; passwordChangeRequired: boolean; warning?: string }
  | { kind: 'refused' | 'unauthorized' | 'unknown'; message: string }
)

export function validResetPassword(password: string): boolean {
  return /^[!-~]{12,128}$/.test(password) && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password) && /[^a-zA-Z0-9]/.test(password)
}

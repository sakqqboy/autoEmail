import { describe, expect, it } from 'vitest'
import {
  configurationReminderPaths,
  previousCalendarDay,
  shouldOpenThaiDataPortal,
  THAI_DATA_MAILBOXES_URL,
  type ThaiDataCredentialStatus
} from '../src/shared/configurationReminders'

describe('configuration reminder dates', () => {
  it('defaults to the calendar day before expiry', () => {
    expect(previousCalendarDay('2026-10-05')).toBe('2026-10-04')
  })

  it('crosses month and year boundaries without using the computer timezone', () => {
    expect(previousCalendarDay('2027-01-01')).toBe('2026-12-31')
    expect(previousCalendarDay('2028-03-01')).toBe('2028-02-29')
  })

  it('does not invent a date from invalid input', () => {
    expect(previousCalendarDay('')).toBe('')
  })
})

describe('THAI DATA one-button renewal', () => {
  const current: ThaiDataCredentialStatus = {
    configured: true,
    tokenHint: '••••current',
    expiresAt: '2026-10-02T14:00:00.000Z',
    expiresOn: '2026-10-02',
    remindOn: '2026-10-01',
    minutesLeft: 120,
    expired: false,
    updatedAt: '2026-10-02T07:00:00.000Z',
    updatedBy: null
  }

  it('opens the exact mailbox-management page supplied for this service', () => {
    expect(THAI_DATA_MAILBOXES_URL).toBe(
      'https://enterprise.thaidata.cloud/shared-email-hosting/1015571?tab=mailboxes'
    )
  })

  it('uses dedicated IT-only paths for the encrypted renewal account and one-click action', () => {
    expect(configurationReminderPaths.thaiDataRenewalAccount)
      .toBe('/configuration-reminders/thaidata-renewal-account')
    expect(configurationReminderPaths.renewThaiDataCredential)
      .toBe('/configuration-reminders/thaidata-credential/renew')
    expect(configurationReminderPaths.confirmThaiDataRenewal)
      .toBe('/configuration-reminders/thaidata-credential/renew/confirm')
  })

  it('checks current configuration before opening the portal', () => {
    expect(shouldOpenThaiDataPortal(current)).toBe(false)
    expect(shouldOpenThaiDataPortal(current, { connected: true })).toBe(false)
  })

  it('opens renewal for missing, expired or provider-rejected configuration', () => {
    expect(shouldOpenThaiDataPortal(null)).toBe(true)
    expect(shouldOpenThaiDataPortal({ ...current, expired: true })).toBe(true)
    expect(shouldOpenThaiDataPortal(current, { connected: false })).toBe(true)
  })
})

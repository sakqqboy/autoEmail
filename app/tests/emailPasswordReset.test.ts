import { describe, expect, it } from 'vitest'
import { validResetPassword } from '../src/shared/emailPasswordReset'
describe('custom email reset password', () => {
  it('accepts a strong password without changing it', () => { expect(validResetPassword('Manual-Test42!')).toBe(true) })
  it.each(['short', 'abcdefghijklmnop', 'UPPERCASE123!', 'NoNumbersHere!', 'NoSymbolsHere123', 'Space Password42!', 'ตัวอย่างPassword42!'])('rejects a password outside the provider policy', (value) => {
    expect(validResetPassword(value)).toBe(false)
  })
})

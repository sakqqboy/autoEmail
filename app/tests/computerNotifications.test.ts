import { describe, expect, it } from 'vitest'
import { newComputerRequests, readyComputerRequests, pickupMessage, type ComputerNotice } from '../src/shared/computerUpdates'
const row = (id: number, status = 'REQUESTED'): ComputerNotice => ({ id, employeeName: 'Demo Employee', department: 'IT', status, pickedBy: null })
describe('computer request notifications', () => {
  it('announces pending HR pickups on first login and once after a reconnect', () => {
    const ready = { ...row(1, 'READY'), emailAddress: 'new.employee@example.invalid' }
    expect(readyComputerRequests([ready, row(2), row(3, 'FULFILLED')], new Set())).toEqual([ready])
    expect(readyComputerRequests([ready], new Set([1]))).toEqual([])
    expect(pickupMessage(ready)).toContain('(new.employee@example.invalid) is ready for pickup. Please collect it from the IT department.')
  })
  it('does not announce old requests at first login, or repeat them after a reconnect', () => {
    expect(newComputerRequests([row(1)], null)).toEqual([])
    expect(newComputerRequests([row(1)], new Set([1]))).toEqual([])
  })
  it('finds arrivals during a disconnection including transactions that commit out of ID order', () => {
    expect(newComputerRequests([row(1), row(2), row(3)], new Set([1, 3])).map(item => item.id)).toEqual([2])
  })
  it('does not announce a cancelled or completed request after reconnecting', () => {
    expect(newComputerRequests([row(2, 'CANCELLED'), row(3, 'FULFILLED'), row(4, 'UNABLE')], new Set([1]))).toEqual([])
  })
})

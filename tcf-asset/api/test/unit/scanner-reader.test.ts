import { describe, expect, it } from 'vitest'
import { scannerTime } from '../../src/modules/workforce/scanner-reader.ts'
import { employeesByScanId, matchEmployee } from '../../src/modules/workforce/workforce.service.ts'
import type { WorkspaceEmployee } from '../../src/modules/workspace/workspace.repository.ts'

describe('native scan identity and time', () => {
  it('preserves the SDK clock fields regardless of the API host timezone', () => {
    expect(scannerTime(new Date(2026, 9, 27, 8, 15, 30))).toBe('2026-10-27T08:15:30+07:00')
    expect(scannerTime('2026-10-27T08:15:30')).toBe('2026-10-27T08:15:30+07:00')
    expect(() => scannerTime(new Date(NaN))).toThrow(/Invalid/)
  })
  it('refuses ambiguous terminal IDs and never falls back to a different employee code when a binding exists', () => {
    const alice = { externalId: 'alice', employeeCode: 'TH100', deviceUserId: '17' } as WorkspaceEmployee
    const bob = { externalId: 'bob', employeeCode: 'TH200', deviceUserId: '17' } as WorkspaceEmployee
    expect(matchEmployee('17', employeesByScanId([alice, bob]))).toBeNull()
    expect(matchEmployee('100', employeesByScanId([alice]))).toBeNull()
    expect(matchEmployee('17', employeesByScanId([alice]))?.externalId).toBe('alice')
  })
  it('preserves an explicit alphanumeric device ID instead of applying employee-code aliases', () => {
    const employee = { externalId: 'person', employeeCode: 'TH100', deviceUserId: 'TH_17' } as WorkspaceEmployee
    expect(matchEmployee('17', employeesByScanId([employee]))).toBeNull()
    expect(matchEmployee('TH_17', employeesByScanId([employee]))?.externalId).toBe('person')
  })
  it('does not infer a scanner binding by stripping an organization-specific employee-code prefix', () => {
    const employee = { externalId: 'person', employeeCode: 'TH17', deviceUserId: null } as WorkspaceEmployee
    expect(matchEmployee('17', employeesByScanId([employee]))).toBeNull()
    expect(matchEmployee('TH17', employeesByScanId([employee]))?.externalId).toBe('person')
  })
})

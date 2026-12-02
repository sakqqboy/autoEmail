import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkforceScannerConfig } from '../../src/config.ts'
const fixture = vi.hoisted(() => ({ fail: true, connections: 0 }))
vi.mock('../../src/modules/workforce/hip-reader.ts',()=>({readHipScanner:async()=>{fixture.connections++;if(fixture.fail)throw Error('Connection timeout');return []}}))
vi.mock('@graphland/zkteco', () => ({ ZKTecoClient: class {
  async connect() { fixture.connections++; if (fixture.fail) throw Error('Connection timeout') }
  async getAttendances() { return [] }
  async disconnect() {}
} }))
import { readScanner } from '../../src/modules/workforce/scanner-reader.ts'
const scanner = (id: WorkforceScannerConfig['id']): WorkforceScannerConfig => ({ id, name:id, entityId:'entity-'+id, privateIp:'fixture', publicIp:'', port:4370, udpPort:0, commKey:0 })
beforeEach(() => { fixture.fail=true; fixture.connections=0; vi.useFakeTimers({ toFake:['Date'] }); vi.setSystemTime(new Date('2026-10-27T00:00:00Z')) })
afterEach(() => vi.useRealTimers())
describe('unavailable scanner retry', () => {
  it('shares a recent failure instead of reconnecting for every metadata or attendance request', async () => {
    const endpoint=scanner('tcf')
    await expect(readScanner(endpoint)).rejects.toThrow('Connection timeout')
    await expect(readScanner(endpoint)).rejects.toThrow('Connection timeout')
    expect(fixture.connections).toBe(1)
    fixture.fail=false
    await expect(readScanner(endpoint,true)).resolves.toEqual([])
    expect(fixture.connections).toBe(2)
  })
  it('automatically retries after the polling interval when connectivity returns', async () => {
    const endpoint=scanner('iapf')
    await expect(readScanner(endpoint)).rejects.toThrow('Connection timeout')
    fixture.fail=false
    vi.setSystemTime(new Date('2026-10-27T00:01:01Z'))
    await expect(readScanner(endpoint)).resolves.toEqual([])
    expect(fixture.connections).toBe(2)
  })
})

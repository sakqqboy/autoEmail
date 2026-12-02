import {afterEach,describe,expect,it,vi} from 'vitest'
import {OfficeVpnDemand,type OfficeVpnControl} from '../../src/modules/network-monitor/office-vpn-demand.ts'
afterEach(()=>vi.useRealTimers())
describe('Explicit office VPN requests',()=>{
 it('does nothing at startup or as time passes, joins concurrent requests, and only disconnects on idle',async()=>{
  vi.useFakeTimers()
  let release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve})
  const actions:string[]=[]
  const control:OfficeVpnControl=async action=>{actions.push(action);if(action==='ensure')await held}
  const demand=new OfficeVpnDemand(control,180_000)
  await vi.advanceTimersByTimeAsync(3_600_000);expect(actions).toEqual([])
  const requests=Array.from({length:20},()=>demand.request())
  await Promise.resolve();expect(actions).toEqual(['ensure'])
  release();await Promise.all(requests)
  await vi.advanceTimersByTimeAsync(179_999);expect(actions).toEqual(['ensure'])
  await vi.advanceTimersByTimeAsync(1);expect(actions).toEqual(['ensure','disconnect'])
  await vi.advanceTimersByTimeAsync(3_600_000);expect(actions).toEqual(['ensure','disconnect'])
  await demand.close()
 })
 it('does not retry a rejected or timed-out connection after 30 seconds or an hour',async()=>{
  vi.useFakeTimers()
  const control=vi.fn<OfficeVpnControl>().mockRejectedValue(new Error('PRIVATE PASSWORD MUST NOT LEAK'))
  const demand=new OfficeVpnDemand(control)
  await expect(demand.request()).rejects.toThrow('No automatic retry')
  await vi.advanceTimersByTimeAsync(3_600_000);expect(control).toHaveBeenCalledTimes(1)
  await expect(demand.request()).rejects.not.toThrow('PRIVATE')
  expect(control).toHaveBeenCalledTimes(2)
  await demand.close()
 })
 it('extends idle time only on a new explicit request and refuses use after shutdown',async()=>{
  vi.useFakeTimers();const actions:string[]=[]
  const demand=new OfficeVpnDemand(async action=>{actions.push(action)},180_000)
  await demand.request();await vi.advanceTimersByTimeAsync(120_000)
  await demand.request();await vi.advanceTimersByTimeAsync(120_000)
  expect(actions).toEqual(['ensure','ensure'])
  await demand.close();expect(actions).toEqual(['ensure','ensure','disconnect'])
  await expect(demand.request()).rejects.toThrow('stopping')
  await vi.advanceTimersByTimeAsync(3_600_000);expect(actions).toHaveLength(3)
 })
 it('cleans up a connection that finishes while the API is shutting down',async()=>{
  let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve});const actions:string[]=[]
  const demand=new OfficeVpnDemand(async action=>{actions.push(action);if(action==='ensure')await held})
  const pending=demand.request();const closing=demand.close();release()
  await Promise.all([pending,closing]);expect(actions).toEqual(['ensure','disconnect'])
 })
})

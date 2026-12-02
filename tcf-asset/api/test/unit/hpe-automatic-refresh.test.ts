import {describe,it,expect,vi} from 'vitest'
import {CentralHpe} from '../../src/modules/network-monitor/hpe-central.ts'
import type {Database} from '../../src/db/pool.ts'
import type {SecretVault} from '../../src/common/secret-vault.ts'
const now=Date.now()
function setup(lastSyncAt:string|null=null){
 const state={connected:true,email:'fixture@example.invalid',lastSyncAt,syncing:false,error:null,devices:[],uplinks:[]}
 const db={one:async()=>({encrypted_tokens:'cipher',snapshot:state})} as unknown as Database
 const fetcher=vi.fn(()=>{throw Error('Unexpected external request')})
 const hpe=new CentralHpe(db,{} as SecretVault,fetcher)
 const sync=vi.spyOn(hpe,'sync').mockResolvedValue(state)
 return{hpe,sync,fetcher}
}
describe('automatic shared HPE refresh',()=>{
 it('shares concurrent first reads and limits successful refreshes to one per minute',async()=>{
  const {hpe,sync,fetcher}=setup()
  await Promise.all(Array.from({length:12},()=>hpe.refreshIfDue(now)))
  await hpe.refreshIfDue(now+59999);expect(sync).toHaveBeenCalledTimes(1)
  await hpe.refreshIfDue(now+60000);expect(sync).toHaveBeenCalledTimes(2)
  expect(fetcher).not.toHaveBeenCalled()
 })
 it('reuses a fresh persisted snapshot after restart',async()=>{
  const {hpe,sync}=setup(new Date(now-20000).toISOString())
  await hpe.refreshIfDue(now);expect(sync).not.toHaveBeenCalled()
  await hpe.refreshIfDue(now+39999);expect(sync).not.toHaveBeenCalled()
  await hpe.refreshIfDue(now+40000);expect(sync).toHaveBeenCalledTimes(1)
 })
 it('retains the cooldown after a rejected refresh instead of retrying on every view',async()=>{
  const {hpe,sync}=setup();sync.mockRejectedValueOnce(Error('database unavailable'))
  await expect(hpe.refreshIfDue(now)).rejects.toThrow('unavailable')
  await hpe.refreshIfDue(now+5000);expect(sync).toHaveBeenCalledTimes(1)
  await hpe.refreshIfDue(now+60000);expect(sync).toHaveBeenCalledTimes(2)
 })
})

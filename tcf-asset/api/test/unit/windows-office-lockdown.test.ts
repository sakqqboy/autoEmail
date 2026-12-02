import {afterAll,beforeEach,describe,expect,it,vi} from 'vitest'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const io=vi.hoisted(()=>({exec:vi.fn(()=>{throw Error('No subprocess permitted')}),probe:vi.fn()}))
vi.mock('node:child_process',()=>({execFile:io.exec}))
vi.mock('node:util',()=>({promisify:()=>io.exec}))
import {readInternetNas,ServerReadings} from '../../src/modules/network-monitor/server-readings.ts'
import {NetworkConnections} from '../../src/modules/network-monitor/network-connection.ts'
import {verifyOfficeNasHostKey} from '../../src/modules/network-monitor/native.ts'
const descriptor=Object.getOwnPropertyDescriptor(process,'platform')!
Object.defineProperty(process,'platform',{value:'win32',configurable:true})
afterAll(()=>Object.defineProperty(process,'platform',descriptor))
beforeEach(()=>vi.clearAllMocks())
describe('Windows office connection suspension',()=>{
 it('blocks actual SSH transport even if a reader registry is restored',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'tcf-lockdown-')),file=join(dir,'readers.json')
  writeFileSync(file,JSON.stringify({vpn:{username:'fixture',port:2200,keyFile:join(dir,'absent-key'),knownHostsFile:join(dir,'absent-hosts')}}))
  await expect(readInternetNas(file)).rejects.toThrow('disabled by the owner')
  await new ServerReadings(file).poll(async()=>{},Date.now(),'192.168.1.253')
  expect(io.exec).not.toHaveBeenCalled()
 })
 it('does not run SSH keyscan for office detection',async()=>{
  expect(await verifyOfficeNasHostKey('unused')).toBe(false)
  expect(io.exec).not.toHaveBeenCalled()
 })
 it('returns unavailable on repeated app status requests without any resolver or probe',async()=>{
  const connections=new NetworkConnections('development','TCF VPN',{resolver:io.probe,routeEvidence:io.probe,anchorProbe:io.probe,nasIdentity:io.probe})
  for(let i=0;i<3;i++)expect(await connections.get()).toMatchObject({status:'unavailable',message:expect.stringContaining('disabled by the owner')})
  await expect(connections.assertReady('192.168.1.253',true)).rejects.toThrow('disabled by the owner')
  expect(io.probe).not.toHaveBeenCalled();expect(io.exec).not.toHaveBeenCalled()
 })
})

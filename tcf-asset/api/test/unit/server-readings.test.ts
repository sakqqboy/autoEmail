import {describe,it,expect} from 'vitest'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {ServerReadings,parseServerReading,ServerAuthenticationError} from '../../src/modules/network-monitor/server-readings.ts'
const storage={hostname:'NAS',volumes:[{name:'/volume1',totalBytes:1000,freeBytes:400,usedBytes:600}],vpn:null}
const vpn={hostname:'VPN',volumes:[],vpn:{ready:true,activeConnections:1,protocols:['L2TP/IPsec']}}
const fixture=(config:Record<string,unknown>={})=>{
 const root=mkdtempSync(join(tmpdir(),'tcf-server-readers-')),file=join(root,'readers.json')
 const reader={username:'read-only',port:22,keyFile:join(root,'key'),knownHostsFile:join(root,'known_hosts')}
 writeFileSync(file,JSON.stringify(Object.keys(config).length?config:{'tcf-server':reader,'tcf-nas':reader,vpn:reader}))
 return file
}
describe('Server monitoring',()=>{
 it('reads only the explicitly selected server and never retries rejected credentials on its other IP',async()=>{
  const calls:string[]=[]
  const readings=new ServerReadings(fixture(),async ip=>{calls.push(ip);throw new ServerAuthenticationError()})
  await readings.poll(async()=>{},100,'192.168.1.128')
  await readings.poll(async()=>{},60_100,'192.168.1.129')
  readings.invalidate()
  await readings.poll(async()=>{},120_100,'192.168.1.128')
  expect(calls).toEqual(['192.168.1.128'])
  expect(readings.snapshot(true).find(row=>row.id==='tcf-nas')?.error).toContain('authentication was rejected')
 })
 it('does not open unrelated SSH sessions when a printer is checked',async()=>{
  let calls=0;const readings=new ServerReadings(fixture(),async()=>{calls++;return JSON.stringify(storage)})
  await readings.poll(async()=>{},100,'192.168.1.50');expect(calls).toBe(0)
  await readings.poll(async()=>{},100,'192.168.1.10');expect(calls).toBe(1)
 })
 it('returns aggregate readings only and rejects impossible or incomplete capacity',()=>{
  expect(parseServerReading(JSON.stringify({...storage,password:'never return',volumes:[{...storage.volumes[0],private:'hidden'}]}),'nas')).toEqual(storage)
  expect(()=>parseServerReading(JSON.stringify({...storage,volumes:[{...storage.volumes[0],usedBytes:700}]}),'nas')).toThrow()
  expect(()=>parseServerReading(JSON.stringify({...storage,volumes:[]}),'server')).toThrow()
  expect(()=>parseServerReading(JSON.stringify(storage),'vpn')).toThrow()
  expect(parseServerReading(JSON.stringify(vpn),'vpn')).toEqual(vpn)
 })
 it('uses fixed destinations, falls back across the same NAS and caches reads',async()=>{
  const calls:string[]=[],paths:string[]=[]
  const readings=new ServerReadings(fixture(),async ip=>{calls.push(ip);if(ip.endsWith('.128'))throw Error('secret');return JSON.stringify(ip.endsWith('.253')?vpn:storage)})
  await readings.poll(async ip=>{paths.push(ip)},100)
  expect(calls.sort()).toEqual(['192.168.1.10','192.168.1.128','192.168.1.129','192.168.1.253'])
  expect(readings.snapshot(true).map(row=>row.status)).toEqual(['ready','ready','ready'])
  expect(readings.snapshot(true).find(row=>row.id==='tcf-nas')?.volumes).toHaveLength(1)
  await readings.poll(async()=>{},200);expect(calls).toHaveLength(4)
  expect(paths.filter(ip=>ip.endsWith('.129'))).toHaveLength(2)
  expect(readings.snapshot(false).every(row=>row.status==='unavailable'&&row.vpn===null&&!row.volumes.length)).toBe(true)
 })
 it('discards a late reading after a connection change',async()=>{
  let release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve})
  const readings=new ServerReadings(fixture(),async ip=>{await held;return JSON.stringify(ip.endsWith('.253')?vpn:storage)})
  const pending=readings.poll(async()=>{});readings.invalidate();release();await pending
  expect(readings.snapshot(true).every(row=>row.status!=='ready')).toBe(true)
 })
 it('does not leak SSH errors or infer zero usage/connections on failed reads',async()=>{
  const readings=new ServerReadings(fixture(),async()=>{throw Error('PRIVATE KEY / CREDENTIAL')})
  await readings.poll(async()=>{})
  expect(JSON.stringify(readings.snapshot(true))).not.toMatch(/PRIVATE|CREDENTIAL/)
  expect(readings.snapshot(true).every(row=>row.status==='unavailable'&&row.vpn===null&&!row.volumes.length)).toBe(true)
  const invalid=new ServerReadings(fixture({vpn:{username:'-oProxyCommand=bad',port:22,keyFile:'relative',knownHostsFile:'relative'}}),async()=>{throw Error('must not run')})
  await invalid.poll(async()=>{});expect(invalid.snapshot(true).every(row=>row.status==='unavailable')).toBe(true)
 })
 it('does not start SSH without setup or a verified office path',async()=>{
  const readings=new ServerReadings(undefined,async()=>{throw Error('must not run')})
  await readings.poll(async()=>{});expect(readings.snapshot(true).every(row=>row.status==='not-configured')).toBe(true)
  let called=false;const blocked=new ServerReadings(fixture(),async()=>{called=true;return JSON.stringify(storage)})
  await blocked.poll(async()=>{throw Error('Wrong LAN')});expect(called).toBe(false)
 })
})

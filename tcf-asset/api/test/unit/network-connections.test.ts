import {describe,it,expect} from 'vitest'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {NetworkConnections} from '../../src/modules/network-monitor/network-connection.ts'
import {selectWindowsOfficeRoute,nasHostKeyMatches,type WindowsOfficeSnapshot} from '../../src/modules/network-monitor/native.ts'
import {createHash} from 'node:crypto'
import {OfficeTelemetry} from '../../src/modules/network-monitor/office-telemetry.ts'
const snapshot=():WindowsOfficeSnapshot=>({routes:[{prefix:'192.168.1.0/24',index:7,alias:'Wi-Fi',nextHop:'0.0.0.0',metric:256,alive:true}],links:[{index:7,metric:45,connected:true}],adapters:[{index:7,physical:true}],bestGatewayIndex:7})
describe('Development office connection boundaries',()=>{
 it('validates a foreground device route independently of the persisted monitor mode',async()=>{
  const connections=new NetworkConnections('development','',{
   file:join(mkdtempSync(join(tmpdir(),'tcf-foreground-route-')),'mode.json'),
   resolver:async mode=>({ready:mode==='dev-remote',interfaceName:mode==='dev-remote'?'TCF VPN':null})
  })
  const [remote, background]=await Promise.all([
   connections.foregroundRoute.run('dev-remote',()=>connections.assertReady('192.168.1.50')),
   connections.get()
  ])
  expect(remote.interfaceName).toBe('TCF VPN')
  expect(background).toMatchObject({mode:'dev-office',status:'unavailable'})
  await expect(connections.assertReady('192.168.1.50')).rejects.toThrow()
 })
 it('selects the effective physical office interface, without relying on its name',()=>{
  const value=snapshot();value.routes[0]!.alias='Ethernet 2'
  expect(selectWindowsOfficeRoute(value,'dev-office','192.168.1.50')).toMatchObject({interfaceName:'Ethernet 2',ready:true})
  expect(selectWindowsOfficeRoute(value,'dev-remote','192.168.1.50').ready).toBe(false)
  value.adapters[0]!.physical=false;expect(selectWindowsOfficeRoute(value,'dev-office','192.168.1.50').ready).toBe(false)
 })
 it('requires the VPN to win the route and rejects a target-specific route through the home LAN',()=>{
  const value=snapshot();value.routes.push({prefix:'192.168.1.0/24',index:30,alias:'TCF VPN',nextHop:'0.0.0.0',metric:1,alive:true});value.links.push({index:30,metric:1,connected:true});value.bestGatewayIndex=30
  expect(selectWindowsOfficeRoute(value,'dev-remote','192.168.1.50').ready).toBe(true)
  expect(selectWindowsOfficeRoute(value,'dev-office','192.168.1.50').ready).toBe(false)
  value.routes.push({prefix:'192.168.1.50/32',index:7,alias:'Wi-Fi',nextHop:'0.0.0.0',metric:1,alive:true})
  expect(selectWindowsOfficeRoute(value,'dev-remote','192.168.1.50').ready).toBe(false)
  value.bestGatewayIndex=7;expect(selectWindowsOfficeRoute(value,'dev-remote','192.168.1.1').ready).toBe(false)
 })
 it('rejects route metric ties and disconnected routes',()=>{
  const value=snapshot();value.routes.push({...value.routes[0]!,index:8,alias:'Ethernet'});value.links.push({...value.links[0]!,index:8})
  expect(selectWindowsOfficeRoute(value,'dev-office','192.168.1.50').ready).toBe(false)
  value.routes.pop();value.links[0]!.connected=false;expect(selectWindowsOfficeRoute(value,'dev-office','192.168.1.50').ready).toBe(false)
 })
 it('keeps Production fixed and persists only the explicit Development mode',async()=>{
  const file=join(mkdtempSync(join(tmpdir(),'tcf-connection-test-')),'mode.json')
  const production=new NetworkConnections('production','tcfvpn0',{file,resolver:async()=>{throw Error('Must not resolve Development')}})
  expect(await production.get()).toMatchObject({mode:'production',interfaceName:'tcfvpn0'});expect(()=>production.beginChange()).toThrow()
  let release!:()=>void,calls=0
  const resolver=async()=>{calls++;await new Promise<void>(done=>{release=done});return{ready:true,interfaceName:'Ethernet'}}
  const local=new NetworkConnections('development','unused',{file,resolver})
  const a=local.get(),b=local.get();await Promise.resolve();expect(calls).toBe(1);release();await Promise.all([a,b])
  local.beginChange();expect((await local.get()).status).toBe('checking');await local.finishChange('dev-remote')
  expect(JSON.parse(readFileSync(file,'utf8'))).toEqual({mode:'dev-remote'})
  const restored=new NetworkConnections('development','unused',{file,resolver:async()=>({ready:false,interfaceName:null})})
  expect(await restored.get()).toMatchObject({mode:'dev-remote',status:'unavailable'})
 })
 it('requires known office anchors even for a connected VPN and shares their proof across target checks',async()=>{
  const file=join(mkdtempSync(join(tmpdir(),'tcf-anchor-test-')),'mode.json')
  let calls=0,reachable=false
  const options={file,routeEvidence:async()=>({ready:true,interfaceName:'TCF VPN'}),anchorProbe:async()=>{calls++;return{reachable,latencyMs:reachable?3:null,error:reachable?null:'UNREACHABLE' as const}}}
  const unavailable=new NetworkConnections('development','unused',options);unavailable.beginChange();await unavailable.finishChange('dev-remote')
  expect((await unavailable.get()).status).toBe('unavailable');expect(calls).toBe(3)
  reachable=true;calls=0
  const available=new NetworkConnections('development','unused',options)
  await Promise.all(Array.from({length:8},(_,i)=>available.assertReady(`192.168.1.${i+20}`)))
  expect(calls).toBe(3)
 })
 it('requires an independently configured NAS key for Office and never trusts a different key',async()=>{
  const blob=Buffer.from('synthetic SSH host public key'),pin='SHA256:'+createHash('sha256').update(blob).digest('base64').replace(/=+$/,'')
  const line='[192.168.1.253]:2200 ssh-ed25519 '+blob.toString('base64')
  expect(nasHostKeyMatches(line,pin)).toBe(true);expect(nasHostKeyMatches(line,'SHA256:'+'a'.repeat(43))).toBe(false)
  const file=join(mkdtempSync(join(tmpdir(),'tcf-nas-pin-test-')),'mode.json'),base={file,routeEvidence:async()=>({ready:true,interfaceName:'Wi-Fi',localAddress:'192.168.1.44'})}
  expect((await new NetworkConnections('development','unused',base).get()).message).toContain('NETWORK_OFFICE_NAS_HOST_KEY')
  expect((await new NetworkConnections('development','unused',{...base,nasHostKey:pin,nasIdentity:async()=>false}).get()).status).toBe('unavailable')
  expect((await new NetworkConnections('development','unused',{...base,nasHostKey:pin,nasIdentity:async()=>true}).get()).status).toBe('ready')
 })
 it('reads only the fixed Production telemetry URL with the requesting credential and preserves historical timestamps on failure',async()=>{
  const at=new Date().toISOString();let denied=false,calls=0
  const client=new OfficeTelemetry(async(url,options)=>{
   calls++;expect(url).toBe('https://kpconnext.com/api/v1/network-monitor/live');expect(options?.method).toBe('GET');expect(options?.redirect).toBe('error');expect(options?.body).toBeUndefined()
   expect((options?.headers as Record<string,string>).Authorization).toBe('Bearer actual-user-session')
   return denied?new Response('{}',{status:403}):new Response(JSON.stringify({success:true,data:{samples:[{at,reachable:true,latencyMs:25,downloadMbps:65}],internetSource:{expectedIp:'192.168.1.253',hostname:'NAS',status:'online',lastSeenAt:at,lastSampleAt:at,error:null}}}))
  })
  expect((await client.read(1,'actual-user-session','0.6.44','192.168.1.253')).samples[0]?.at).toBe(at)
  denied=true;const failed=await client.read(1,'actual-user-session','0.6.44','192.168.1.253')
  expect(failed.internetSource).toMatchObject({status:'stale',lastSeenAt:at,lastSampleAt:at,error:expect.stringContaining('Production IT access')});expect(failed.samples[0]?.at).toBe(at)
  expect((await client.read(2,'actual-user-session','0.6.44','192.168.1.253')).samples).toEqual([]);expect(calls).toBe(3)
 })
})

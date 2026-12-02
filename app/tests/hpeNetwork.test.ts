import { createHash } from 'node:crypto'
import { describe,it,expect } from 'vitest'
import { HpeError,HPE_PORTAL,loginHpe,hpePath,type HpeFetch } from '../src/main/network-monitor/hpe-client'
import { hpeDevice } from '../src/main/network-monitor/hpe-inventory'
import { HpeSession } from '../src/main/network-monitor/hpe-session'
const siteId='a9e42f21-91c9-4f82-a316-e5770ac76eab',remoteId='a0:25:d7:cb:38:20'
const site={id:siteId,name:'Fixture office',userPermissions:['inventory_read_all','inventory_execute_reboot']}
const raw={id:remoteId,name:'Fixture AP',deviceType:'accessPoint',ipAddress:'192.168.1.6',model:'AP-505',status:'up',health:'good',serialNumber:'FIXTURE',deviceSoftwareVersion:'3.4.2.0',
  defaultGateway:'192.168.1.1',radios:[{band:'5ghz',channel:36,wirelessClientsCount:3,utilizationPercent:8}],ethernetPorts:[{portNumber:0,isLinkUp:true,speed:'mbps1000',downstreamThroughputInBitsPerSecond:2e6}],
  wirelessNetworks:[{preSharedKey:'never-return-this-secret'}]}
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}})
describe('HPE network integration',()=>{
  it('reads only the provider wireless uplink quality/SNR and keeps missing values unknown',()=>{
    expect(hpeDevice(site,{...raw,uplinkSummary:{signalQuality:'poor',snrInDb:12,secret:'do-not-copy'}})!.wirelessUplink).toEqual({quality:'poor',snrDb:12})
    expect(hpeDevice(site,raw)!.wirelessUplink).toEqual({quality:null,snrDb:null})
    expect(hpeDevice(site,{...raw,uplinkSummary:{signalQuality:'unknown',snrInDb:'0'}})!.wirelessUplink).toEqual({quality:null,snrDb:null})
  })
  it('uses PKCE, validates the callback state/origin and never persists a password',async()=>{
    let challenge='',state='',verifier=''
    const fake:HpeFetch=async(url,options)=>{
      const value=new URL(String(url))
      if(value.pathname.includes('/mfa/'))return response({access_token:'session-only'})
      if(value.pathname.includes('authorization')){challenge=value.searchParams.get('code_challenge')!;state=value.searchParams.get('state')!;return new Response(null,{status:302,headers:{location:`${HPE_PORTAL}?code=fixture-code&state=${state}`}})}
      const body=new URLSearchParams(String(options?.body));verifier=body.get('code_verifier')!
      expect(body.get('grant_type')).toBe('authorization_code')
      return response({access_token:'access-only',refresh_token:'refresh-only'})
    }
    expect(await loginHpe('fixture@example.invalid','fixture-password','',fake)).toEqual({accessToken:'access-only',refreshToken:'refresh-only'})
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge)
    const malicious:HpeFetch=async url=>String(url).includes('/mfa/')?response({access_token:'session-only'}):new Response(null,{status:302,headers:{location:'https://attacker.invalid/?code=secret&state=bad'}})
    await expect(loginHpe('fixture@example.invalid','fixture-password','',malicious)).rejects.toThrow('invalid sign-in callback')
    expect(()=>hpePath(siteId,'../../users')).toThrow()
  })
  it('returns only device configuration/telemetry and explicit HPE permissions',()=>{
    const device=hpeDevice(site,raw)!
    expect(device).toMatchObject({kind:'ACCESS_POINT',model:'AP22 (AP-505)',clients:3,canRestart:true})
    expect(device.ports[0]!.downMbps).toBe(2)
    expect(JSON.stringify(device)).not.toContain('never-return-this-secret')
    expect(hpeDevice({...site,userPermissions:[]},raw)!.canRestart).toBe(false)
    expect(hpeDevice(site,{...raw,ipAddress:'8.8.8.8'})!.ip).toBeNull()
    expect(hpeDevice(site,{...raw,deviceType:'gateway'})!.kind).toBe('ROUTER')
    expect(hpeDevice(site,{...raw,deviceType:'switch'})!.kind).toBe('SWITCH')
    expect(hpeDevice(site,{...raw,healthConditions:['underpowered']})!.alerts).toEqual(['underpowered'])
  })
  function setup(){
    let owner:string|null='it-fixture',mode='ok'
    const calls:Array<{path:string;body:unknown}>=[],writes:Array<string|null>=[];let rebootCount=0,refreshes=0
    let row={id:1,ip:'192.168.1.6',kind:'ACCESS_POINT',name:'Fixture AP',enabled:true,rowVersion:2,hpeSiteId:siteId,hpeRemoteId:remoteId}
    const fetcher:HpeFetch=async(url,options)=>{
      const path=new URL(String(url)).pathname
      expect((options?.headers as Record<string,string>)?.['X-ION-API-VERSION']??'28').toBe('28')
      if(path.endsWith('/token.oauth2')){refreshes++;return response({access_token:'rotated-access',refresh_token:'rotated-refresh'})}
      if(options?.method==='POST'){
        rebootCount++
        if(mode==='timeout')throw new TypeError('fixture timeout')
        return response(raw)
      }
      if(mode==='expired'&&refreshes===0)return response({},401)
      if(path==='/api/sites')return response({elements:[mode==='denied'?{...site,userPermissions:[]}:site]})
      if(path.endsWith('/inventory'))return response({elements:[{id:remoteId}]})
      return response(mode==='ip-drift'?{...raw,ipAddress:'192.168.1.7'}:raw)
    }
    const session=new HpeSession('it-fixture',{currentOwner:()=>owner,load:async()=>JSON.stringify({email:'fixture@example.invalid',accessToken:'access-only',refreshToken:'refresh-only'}),
      save:async value=>{writes.push(value)},fetcher,api:async<T>(path:string,body?:unknown):Promise<T>=>{
        calls.push({path,body});if(path==='/network-monitor')return [row] as T
        if(path.endsWith('/restart-request')){if(mode==='switch-owner')owner='another-user';return {requestId:'fixture-request'} as T}
        return {added:1,bound:0} as T
      }})
    return {session,calls,writes,setMode:(next:string)=>{mode=next},setRow:(next:Partial<typeof row>)=>{row={...row,...next}},setOwner:(next:string|null)=>{owner=next},get rebootCount(){return rebootCount},get refreshes(){return refreshes}}
  }
  it('refreshes an expired session once, stores only rotated tokens and imports safe device fields',async()=>{
    const fixture=setup();fixture.setMode('expired');const state=await fixture.session.sync()
    expect(state.devices).toHaveLength(1);expect(fixture.refreshes).toBe(1)
    expect(fixture.writes[0]).toContain('rotated-refresh');expect(fixture.writes[0]).not.toContain('password')
    expect(JSON.stringify(fixture.calls.find(c=>c.path.endsWith('hpe-import')))).not.toContain('never-return-this-secret')
    fixture.setOwner('another-user');await expect(fixture.session.snapshot()).rejects.toThrow('sign in again')
  })
  it('sends one restart only after fresh permission/identity checks and records acceptance',async()=>{
    const fixture=setup();const result=await fixture.session.restart(1,2)
    expect(result.message).toContain('acceptance does not confirm completion')
    expect(fixture.rebootCount).toBe(1)
    expect(fixture.calls.at(-1)!.body).toMatchObject({status:'ACCEPTED'})
  })
  it('does not retry an ambiguous mutation and records UNKNOWN',async()=>{
    const fixture=setup();fixture.setMode('timeout')
    await expect(fixture.session.restart(1,2)).rejects.toThrow('outcome is unknown')
    expect(fixture.rebootCount).toBe(1);expect(fixture.calls.at(-1)!.body).toMatchObject({status:'UNKNOWN'})
  })
  it('rejects denied permissions, IP drift, stale edits and an owner switch before sending a command',async()=>{
    for(const mode of ['denied','ip-drift','switch-owner']){
      const fixture=setup();fixture.setMode(mode);await expect(fixture.session.restart(1,2)).rejects.toBeInstanceOf(HpeError);expect(fixture.rebootCount).toBe(0)
    }
    const fixture=setup();fixture.setRow({rowVersion:3});await expect(fixture.session.restart(1,2)).rejects.toThrow('changed');expect(fixture.rebootCount).toBe(0)
  })
})

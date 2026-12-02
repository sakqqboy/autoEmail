import { describe, expect, it, vi } from 'vitest'
import { CentralHpe } from '../../src/modules/network-monitor/hpe-central.ts'
import type { Database } from '../../src/db/pool.ts'
import type { SecretVault } from '../../src/common/secret-vault.ts'

vi.mock('../../src/modules/network-monitor/network-monitor.repository.ts', () => ({importHpeInventory:vi.fn()}))

function setup(grant: string, denied = false) {
  const row = {email:'test@example.invalid',encrypted_tokens:'c0',connected_by:1,
    snapshot:{connected:true, email:'test@example.invalid', devices:[], uplinks:[],error:null}}
  const db={one:async()=>row,transaction:async (_actor:unknown,cb:Function)=>cb({query:async(sql:string,values:string[])=>{
    if(sql.includes('SET encrypted_tokens'))row.encrypted_tokens=values[0]!
    if(sql.includes('SET snapshot'))row.snapshot=JSON.parse(values[0]!)
    return {rowCount:1}
  }})} as unknown as Database
  const vaultValues=[JSON.stringify({accessToken:'old',refreshToken:'old',password:'fixture-only'})]
  const vault={open:async(ref:string)=>vaultValues[Number(ref.slice(1))],seal:async(v:string)=>'c'+(vaultValues.push(v)-1)} as unknown as SecretVault
  const json=(data:unknown,status=200)=>Response.json(data,{status})
  let logins=0
  const provider:typeof fetch=async (input,options)=>{
    const url=new URL(String(input))
    if(url.pathname==='/api/sites')return (options?.headers as Record<string,string>).Authorization==='Bearer renewed'?json({elements:[]}):json({},401)
    if(url.pathname==='/aio/api/v1/mfa/validate/full'){logins++;return denied?json({},401):json({access_token:'sso'})}
    if(url.pathname==='/as/authorization.oauth2')return new Response(null,{status:302,headers:{location:'https://portal.instant-on.hpe.com/?code=fixture&state='+url.searchParams.get('state')}})
    if(url.pathname==='/as/token.oauth2'&&String(options?.body).includes('grant_type=authorization_code'))return json({access_token:'renewed',refresh_token:'next'})
    return json({error:grant},400)
  }
  return {hpe:new CentralHpe(db,vault,provider),logins:()=>logins,stored:()=>JSON.parse(vaultValues.at(-1)!)}
}
describe('shared HPE automatic sign-in',()=>{
  it('uses the remembered account once for a revoked refresh grant and retains an encrypted renewal credential',async()=>{
    const test=setup('invalid_grant')
    expect(await test.hpe.sync()).toMatchObject({connected:true,error:null})
    expect(test.logins()).toBe(1)
    expect(test.stored()).toEqual({accessToken:'renewed',refreshToken:'next',password:'fixture-only'})
  })
  it('stops submitting the password after provider denial and never prompts for a transient refresh error',async()=>{
    const test=setup('invalid_grant',true)
    expect((await test.hpe.sync()).error).toMatch(/password/)
    await test.hpe.sync()
    expect(test.logins()).toBe(1)
    expect(test.stored()).not.toHaveProperty('password')
    const transient=setup('temporarily_unavailable')
    await transient.hpe.sync()
    expect(transient.logins()).toBe(0)
  })
})

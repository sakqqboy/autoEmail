import { beforeEach, describe, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(()=>({owner:'one', request:vi.fn()}))
vi.mock('../src/main/api/tcf-asset',()=>({requestFromRenderer:fixture.request}))
vi.mock('../src/main/auth/session',()=>({requireSignedIn:()=>({user:{id:fixture.owner}})}))
import { requireProgramAccess } from '../src/main/auth/program-access'
beforeEach(()=>{fixture.owner='one';fixture.request.mockReset()})
describe('native program authorization',()=>{
  it('allows reads but refuses writes for View only, then notices revocation without sign-out',async()=>{
    fixture.request.mockResolvedValue({enabled:[],disabled:[],canManage:false,access:{'email-signature':'view'}})
    await expect(requireProgramAccess('email-signature')).resolves.toBeUndefined()
    await expect(requireProgramAccess('email-signature',true)).rejects.toThrow('Full access')
    fixture.request.mockResolvedValue({enabled:[],disabled:[],canManage:false,access:{'email-signature':'none'}})
    await expect(requireProgramAccess('email-signature')).rejects.toThrow('not granted')
    expect(fixture.request).toHaveBeenCalledTimes(3)
  })
  it('fails closed for legacy policy responses and when the API is unavailable',async()=>{
    fixture.request.mockResolvedValue({enabled:[],disabled:[],canManage:true})
    await expect(requireProgramAccess('email-signature',true)).rejects.toThrow()
    fixture.request.mockRejectedValue(new Error('Unavailable'))
    await expect(requireProgramAccess('email-signature',true)).rejects.toThrow('Unavailable')
  })
  it('discards permission loaded for a different account',async()=>{
    fixture.request.mockImplementation(async()=>{fixture.owner='two';return {enabled:[],disabled:[],canManage:false,access:{'email-signature':'manage'}}})
    await expect(requireProgramAccess('email-signature',true)).rejects.toThrow('sign in again')
  })
})

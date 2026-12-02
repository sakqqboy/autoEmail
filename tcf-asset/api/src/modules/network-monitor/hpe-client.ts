import { createHash, randomBytes } from 'node:crypto'

// Protocol observed in the current HPE portal's own settings.json and JS bundle.
// The client ID is public OAuth application metadata, never an account secret.
export const HPE_PORTAL='https://portal.instant-on.hpe.com'
const SSO='https://sso.arubainstanton.com'
const CLIENT='987b543b-210d-9ed6-54a2-10a2c4567fa0'
export interface HpeTokens { accessToken:string;refreshToken:string }
export type HpeFetch=typeof fetch
type Json=Record<string,unknown>
export const hpeObject=(v:unknown):Json=>v&&typeof v==='object'&&!Array.isArray(v)?v as Json:{}
export class HpeError extends Error {
  readonly status:number
  constructor(message:string,status=0){super(message);this.status=status;this.name='HpeError'}
}
async function json(response:Response):Promise<Json> {
  if(!response.ok)throw new HpeError(response.status===401?'HPE sign-in has expired. Connect HPE again.':response.status===403?'HPE does not permit this operation for the connected account.':'HPE could not complete the request.',response.status)
  const text=await response.text()
  if(text.length>4_000_000)throw new HpeError('The HPE response exceeded the limit.')
  try{return hpeObject(JSON.parse(text))}catch{throw new HpeError('HPE returned an unreadable response.')}
}
function tokens(body:Json):HpeTokens {
  if(typeof body.access_token!=='string'||!body.access_token||typeof body.refresh_token!=='string'||!body.refresh_token)throw new HpeError('HPE did not return a usable session. Complete sign-in again.')
  return {accessToken:body.access_token,refreshToken:body.refresh_token}
}
const form=(body:Record<string,string>):RequestInit=>({method:'POST',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded','Cache-Control':'no-cache'},body:new URLSearchParams(body),signal:AbortSignal.timeout(20_000)})
export async function loginHpe(email:string,password:string,otp='',fetcher:HpeFetch=fetch):Promise<HpeTokens> {
  if(!email.trim()||!password||email.length>254||password.length>1024||!/^\d{0,10}$/.test(otp))throw new HpeError('Enter your HPE email, password and optional MFA code.')
  const auth=await json(await fetcher(`${SSO}/aio/api/v1/mfa/validate/full`,form({username:email.trim(),password,...(otp?{otp}:{})})))
  if(auth.error||typeof auth.access_token!=='string')throw new HpeError('HPE sign-in failed. Check the email, password and MFA code.',401)
  const verifier=randomBytes(48).toString('base64url'),state=randomBytes(24).toString('base64url')
  const url=new URL(`${SSO}/as/authorization.oauth2`)
  for(const [key,value]of Object.entries({client_id:CLIENT,redirect_uri:HPE_PORTAL,response_type:'code',scope:'profile openid',state,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),sessionToken:auth.access_token}))url.searchParams.set(key,value)
  // Inspect the provider's redirect without sending the temporary code anywhere else.
  const response=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(20_000)})
  const location=response.headers.get('location')
  if(!location||response.status<300||response.status>=400)throw new HpeError('HPE could not authorize this session. Check MFA and sign in again.')
  const callback=new URL(location,url)
  const code=callback.searchParams.get('code')
  if(callback.origin!==HPE_PORTAL||!code||callback.searchParams.get('state')!==state)throw new HpeError('HPE returned an invalid sign-in callback.')
  return tokens(await json(await fetcher(`${SSO}/as/token.oauth2`,form({client_id:CLIENT,redirect_uri:HPE_PORTAL,code,code_verifier:verifier,grant_type:'authorization_code'}))))
}
export async function refreshHpe(current:HpeTokens,fetcher:HpeFetch=fetch):Promise<HpeTokens> {
  const response=await fetcher(`${SSO}/as/token.oauth2`,form({client_id:CLIENT,refresh_token:current.refreshToken,grant_type:'refresh_token'}))
  if(response.status===400 && hpeObject(await response.clone().json().catch(()=>({}))).error==='invalid_grant')
    throw new HpeError('The HPE session expired. Sign in with the shared HPE account.',401)
  return tokens(await json(response))
}
export function hpePath(siteId:string,deviceId?:string):string {
  if(!/^[\da-f-]{36}$/i.test(siteId)||deviceId!==undefined&&!/^[\da-f:.-]{1,80}$/i.test(deviceId))throw new HpeError('Invalid HPE device identity.')
  return `/api/sites/${encodeURIComponent(siteId)}/inventory${deviceId===undefined?'':`/${encodeURIComponent(deviceId)}`}`
}
export async function hpeRequest(current:HpeTokens,path:string,action:'READ'|'REBOOT'='READ',fetcher:HpeFetch=fetch):Promise<Json> {
  if(path!=='/api/sites'&&!/^\/api\/sites\/[\da-f-]+\/inventory(?:\/[\da-f%.:-]+)?$/i.test(path))throw new HpeError('Unsupported HPE resource.')
  if(action==='REBOOT'&&!/\/inventory\/.+/.test(path))throw new HpeError('Select one HPE device to restart.')
  return json(await fetcher(`${HPE_PORTAL}${path}${action==='REBOOT'?'?action=reboot':''}`,{
    method:action==='REBOOT'?'POST':'GET',redirect:'error',headers:{Authorization:`Bearer ${current.accessToken}`,'Content-Type':'application/json',Accept:'application/json','X-ION-API-VERSION':'28'},
    ...(action==='REBOOT'?{body:JSON.stringify({id:decodeURIComponent(path.split('/').at(-1)!)})}:{}),signal:AbortSignal.timeout(20_000)
  }))
}

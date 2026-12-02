import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNetworkManagementProxy, type NetworkManagementProxyDependencies, type NetworkManagementResponse } from '../src/main/network-monitor/manage-proxy'
import type { NetworkDevice } from '../src/shared/networkMonitor'

const row: NetworkDevice = {id:1,name:'Printer',kind:'PRINTER',ip:'192.168.1.50',method:'TCP',port:80,rowVersion:3,
  location:'',configuration:'',enabled:true,intervalSeconds:60,status:'UP',lastCheckedAt:null,latencyMs:null,lastError:null,lastAgent:null,
  incidentId:null,incidentOpenedAt:null,acknowledgedAt:null,incidentNote:null}
const answer = (body = '<h1>Printer</h1>', headers: Record<string,string|string[]> = {'content-type':'text/html'}): NetworkManagementResponse => ({status:200,headers,bodyBase64:Buffer.from(body).toString('base64')})
const managers: Array<ReturnType<typeof createNetworkManagementProxy>> = []
afterEach(async () => { await Promise.all(managers.splice(0).map(manager => manager.closeAll())) })

function fixture(request: NetworkManagementProxyDependencies['request'] = vi.fn(async () => answer())) {
  let owner: string | undefined = 'it-user', clock = Date.now()
  const urls: string[] = []
  const manager = createNetworkManagementProxy({currentOwner:() => owner,now:() => clock,request,openExternal:async url => {urls.push(url)}})
  managers.push(manager)
  return {manager,request,urls,owner:(value: string | undefined) => {owner=value},advance:(ms:number) => {clock+=ms}}
}
function browser(url: string, options: {path?:string; headers?:Record<string,string>; method?:string; body?:Buffer} = {}): Promise<{status:number;headers:IncomingHttpHeaders;body:string}> {
  const target = new URL(url)
  return new Promise((resolve,reject) => {
    const request = httpRequest({hostname:'127.0.0.1',port:target.port,method:options.method ?? 'GET',path:options.path ?? `${target.pathname}${target.search}`,
      headers:{host:target.host,...options.headers},agent:false},response => {
      const chunks:Buffer[] = []
      response.on('data',chunk => chunks.push(chunk))
      response.once('end',() => resolve({status:response.statusCode!,headers:response.headers,body:Buffer.concat(chunks).toString()}))
      response.once('error',reject)
    })
    request.once('error',reject); request.end(options.body)
  })
}
async function opened(f = fixture()) {
  await f.manager.open(row,'it-user')
  const url = f.urls[0]!, bootstrap = await browser(url)
  const cookie = bootstrap.headers['set-cookie']![0]!.split(';')[0]!
  return {...f,url,bootstrap,cookie,origin:new URL(url).origin}
}

describe('isolated browser device management',() => {
  it('uses a one-use bootstrap and HttpOnly Strict cookie on a unique loopback hostname',async () => {
    const f = await opened()
    expect(new URL(f.url).hostname).toMatch(/^tcf-device-[0-9a-f]+\.localhost$/)
    expect(f.bootstrap.status).toBe(303)
    expect(f.bootstrap.headers.location).toBe('/home/index.html#hashHome')
    expect(f.bootstrap.headers['set-cookie']![0]).toContain('HttpOnly; SameSite=Strict; Path=/')
    expect(f.bootstrap.headers.location).not.toContain('token')
    expect((await browser(f.url)).status).toBe(401)
    expect((await browser(f.url,{path:'/'})).status).toBe(401)
    expect((await browser(f.url,{path:'/',headers:{cookie:f.cookie}})).status).toBe(200)
  })
  it('rejects DNS rebinding, cross-origin requests and cross-site fetches before sending device credentials',async () => {
    const f = await opened()
    const denied: Record<string,string>[] = [{host:'evil.example'},{origin:'https://evil.example'},{referer:'http://localhost:1/'},{'sec-fetch-site':'same-site'},{'sec-fetch-site':'cross-site'}]
    for (const headers of denied) {
      expect((await browser(f.url,{path:'/',headers:{cookie:f.cookie,...headers}})).status).toBe(403)
    }
    expect(f.request).not.toHaveBeenCalled()
  })
  it('rewrites only the fixed device origin and strips its internal cookie and browser transport headers',async () => {
    const request = vi.fn<NetworkManagementProxyDependencies['request']>(async () => answer('<a href="http://192.168.1.50/login">Login</a><script src="//192.168.1.50/app.js"></script><p>http://192.168.1.50.example/</p>'))
    const f = await opened(fixture(request))
    const result = await browser(f.url,{path:'/login',method:'POST',body:Buffer.from('user=test'),headers:{cookie:`${f.cookie}; vendor=session; __tcf_proxy_other=never`,
      origin:f.origin,referer:`${f.origin}/home/index.html`,authorization:'Basic device-auth','content-type':'application/x-www-form-urlencoded','x-tcf-token':'never'}})
    expect(request.mock.calls[0]![0]).toBe(1)
    expect(request.mock.calls[0]![1]).toMatchObject({method:'POST',path:'/login',expectedIp:'192.168.1.50',rowVersion:3,bodyBase64:Buffer.from('user=test').toString('base64'),headers:{cookie:'vendor=session',origin:'http://192.168.1.50',referer:'http://192.168.1.50/home/index.html',authorization:'Basic device-auth'}})
    expect(request.mock.calls[0]![1].headers).not.toHaveProperty('x-tcf-token')
    expect(result.body).toContain(`${f.origin}/login`); expect(result.body).toContain(`${f.origin}/app.js`)
    expect(result.body).toContain('http://192.168.1.50.example/')
    expect(result.headers['content-security-policy']).toContain("connect-src 'self'; form-action 'self'")
    expect(result.headers['cache-control']).toBe('no-store')
  })
  it('rewrites device redirects and cookies to this browser origin without sharing authentication',async () => {
    const request = vi.fn(async () => ({...answer('',{'set-cookie':['sid=abc; Domain=192.168.1.50; Path=/; Secure; HttpOnly; SameSite=None','old=; Max-Age=0; Path=/'],location:'http://192.168.1.50/login'}),status:302}))
    const f = await opened(fixture(request))
    const result = await browser(f.url,{path:'/',headers:{cookie:f.cookie}})
    expect(result.status).toBe(302); expect(result.headers.location).toBe(`${f.origin}/login`)
    expect(result.headers['set-cookie']![0]).toContain('sid=abc; Path=/; HttpOnly; Max-Age=3600; SameSite=Strict')
    expect(result.headers['set-cookie']![0]).not.toMatch(/Domain=|; Secure/)
    expect(result.headers['set-cookie']![1]).toContain('Max-Age=0')
    const second = await opened()
    expect(new URL(second.url).hostname).not.toBe(new URL(f.url).hostname)
    expect((await browser(second.url,{path:'/',headers:{cookie:f.cookie}})).status).toBe(401)
  })
  it('rejects an upstream redirect to another device',async () => {
    const f = await opened(fixture(async () => ({...answer('',{location:'http://192.168.1.101/'}),status:302})))
    expect((await browser(f.url,{path:'/',headers:{cookie:f.cookie}})).status).toBe(502)
  })
  it('stops on sign out or inventory-owner change, including an in-flight response',async () => {
    let finish: ((value:NetworkManagementResponse) => void) | undefined
    let started: (() => void) | undefined
    const pending = new Promise<void>(resolve => {started=resolve})
    const f = await opened(fixture(async () => { started!(); return new Promise(resolve => {finish=resolve}) }))
    const response = browser(f.url,{path:'/',headers:{cookie:f.cookie}})
    await pending
    f.owner('another-user'); finish!(answer('device secret'))
    const result = await response
    expect(result.status).toBe(401); expect(result.body).not.toContain('device secret')
    await expect(f.manager.open(row,'it-user')).rejects.toThrow('sign in')
  })
  it('expires unused bootstrap links and idle sessions',async () => {
    const f = fixture(); await f.manager.open(row,'it-user'); f.advance(31_000)
    expect((await browser(f.urls[0]!)).status).toBe(401)
    const active = await opened(); active.advance(20*60_000)
    expect((await browser(active.url,{path:'/',headers:{cookie:active.cookie}})).status).toBe(401)
    expect(active.request).not.toHaveBeenCalled()
  })
  it('bounds request bodies and refuses unsupported targets/methods',async () => {
    const f = await opened()
    const response = await browser(f.url,{path:'/',method:'POST',headers:{cookie:f.cookie},body:Buffer.alloc(2*1024*1024+1)})
    expect(response.status).toBe(413); expect(f.request).not.toHaveBeenCalled()
    expect((await browser(f.url,{path:'/',method:'TRACE',headers:{cookie:f.cookie}})).status).toBe(400)
    await expect(f.manager.open({...row,ip:'127.0.0.1'},'it-user')).rejects.toThrow()
    await expect(f.manager.open({...row,kind:'SERVER'},'it-user')).rejects.toThrow()
  })
  it('limits active sessions and closes actual listeners',async () => {
    const f = fixture()
    for (let id=1;id<=4;id++) await f.manager.open({...row,id},'it-user')
    await expect(f.manager.open({...row,id:5},'it-user')).rejects.toThrow('Close an existing')
    await f.manager.closeAll()
    await expect(browser(f.urls[0]!)).rejects.toThrow()
  })
})

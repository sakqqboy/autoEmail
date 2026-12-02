import { createServer, type Server } from 'node:http'
import { gzipSync } from 'node:zlib'
import express, { Router, type ErrorRequestHandler } from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { boundedManagementRequest, executeNetworkManagementProxy, managementDeviceOrigin, registerNetworkManagementProxy, type ManagementDevice, type ManagementProxyInput, type ManagementTransport } from '../../src/modules/network-monitor/network-management-proxy.ts'
import type { Caller } from '../../src/auth/identity.service.ts'
import type { Database } from '../../src/db/pool.ts'

const device: ManagementDevice = {id:1,kind:'PRINTER',ip:'192.168.1.50',method:'TCP',port:80,rowVersion:3}
const input = (change: Partial<ManagementProxyInput> = {}): ManagementProxyInput => ({method:'GET',path:'/home/index.html',headers:{},expectedIp:device.ip,rowVersion:3,...change})
const answering = (change: Record<string,unknown> = {}): ManagementTransport => vi.fn(async () => ({status:200,headers:{'content-type':'text/html'},body:Buffer.from('<h1>Device</h1>'),...change}))
const servers: Server[] = []
afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {server.closeAllConnections();server.close(() => resolve())}))) })

async function fixtureRoute(transport = answering(), found: ManagementDevice | undefined = device) {
  const one = vi.fn(async (_sql: string,_params?: unknown[]) => found), app = express(), routes = Router()
  app.use(express.json({limit:'4mb'}))
  app.use((request,_response,next) => {
    request.caller = {user:{id:1},department:{portalDepartment:request.get('x-test-department') ?? 'it'},roleCodes:['SYS_ADMIN']} as unknown as Caller
    next()
  })
  registerNetworkManagementProxy(routes,{one} as unknown as Database,transport)
  app.use(routes)
  app.use(((error,_request,response,_next) => {response.status(error.status ?? 500).json({success:false,error:{code:error.code}})}) as ErrorRequestHandler)
  const server = createServer(app); servers.push(server)
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  const base = `http://127.0.0.1:${(server.address() as {port:number}).port}`
  const send = (department = 'it') => fetch(`${base}/network-monitor/devices/1/proxy`,{method:'POST',headers:{'content-type':'application/json','x-test-department':department,connection:'close'},body:JSON.stringify(input())})
  return {one,send}
}

describe('bounded device management proxy',() => {
  it('denies a non-IT administrator before reading the device or invoking its transport',async () => {
    const transport = answering(), fixture = await fixtureRoute(transport)
    const response = await fixture.send('hr')
    expect(response.status).toBe(403)
    expect(fixture.one).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled()
  })
  it('serves the authenticated route as JSON with base64 vendor content',async () => {
    const fixture = await fixtureRoute()
    const response = await fixture.send()
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toEqual({success:true,data:{status:200,headers:{'content-type':'text/html'},bodyBase64:Buffer.from('<h1>Device</h1>').toString('base64')}})
    expect(fixture.one.mock.calls[0]![1]).toEqual([1])
  })
  it('rejects excess concurrent requests and releases capacity when requests finish',async () => {
    const finish: Array<() => void> = []
    let ready: () => void = () => {}
    const allStarted = new Promise<void>(resolve => {ready=resolve})
    const transport: ManagementTransport = () => new Promise(resolve => {
      finish.push(() => resolve({status:200,headers:{},body:Buffer.alloc(0)}))
      if (finish.length === 12) ready()
    })
    const fixture = await fixtureRoute(transport)
    const pending = Array.from({length:12},() => fixture.send())
    await allStarted
    expect((await fixture.send()).status).toBe(429)
    finish.forEach(done => done())
    expect((await Promise.all(pending)).every(response => response.status === 200)).toBe(true)
    const next = fixture.send()
    // A completed request has actually left the concurrency map, not permanently filled it.
    await vi.waitFor(() => expect(finish).toHaveLength(13))
    finish[12]!(); expect((await next).status).toBe(200)
  })
  it('permits only registered web-manageable office hosts with fixed HTTP or TLS ports',() => {
    expect(managementDeviceOrigin(device)).toBe('http://192.168.1.50')
    expect(managementDeviceOrigin({...device,port:9100})).toBe('http://192.168.1.50')
    expect(managementDeviceOrigin({...device,port:443})).toBe('https://192.168.1.50')
    for (const ip of ['127.0.0.1','192.168.1.0','192.168.1.255','192.168.2.1','192.168.1.50.example','192.168.1.050','example.com']) expect(() => managementDeviceOrigin({...device,ip})).toThrow()
    for (const kind of ['SERVER','FINGER_SCANNER','OTHER']) expect(() => managementDeviceOrigin({...device,kind})).toThrow()
  })
  it('refuses URL/CONNECT/CRLF injection before transport',async () => {
    const transport = answering()
    for (const path of ['https://example.com','//192.168.1.1/','/\\example.com/','/test\r\nx:1','/#hash']) await expect(executeNetworkManagementProxy(device,input({path}),undefined,transport)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    await expect(executeNetworkManagementProxy(device,{...input(),method:'CONNECT'},undefined,transport)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    await expect(executeNetworkManagementProxy(device,input({headers:{cookie:'a=1\r\nx:1'}}),undefined,transport)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    expect(transport).not.toHaveBeenCalled()
  })
  it('binds credentials to the exact inventory snapshot',async () => {
    const transport = answering()
    for (const changed of [input({expectedIp:'192.168.1.101'}),input({rowVersion:2})]) await expect(executeNetworkManagementProxy(device,changed,undefined,transport)).rejects.toMatchObject({code:'CONFLICT'})
    expect(transport).not.toHaveBeenCalled()
  })
  it('sends only explicit device credentials and discards transport/TCF headers',async () => {
    const transport = vi.fn(answering())
    await executeNetworkManagementProxy(device,input({headers:{authorization:'Basic device-secret',cookie:'device-session=1',host:'evil.example','proxy-authorization':'Bearer bad','x-tcf-token':'bad','x-forwarded-for':'1.2.3.4','x-client-version':'99','x-csrf-token':'vendor','accept-encoding':'gzip',origin:'https://anything.example',referer:'http://192.168.1.50/home'}}),'Bearer tcf-token',transport)
    const request = transport.mock.calls[0]![0]
    expect(request.url.href).toBe('http://192.168.1.50/home/index.html')
    expect(request.headers).toEqual({'accept-encoding':'identity',authorization:'Basic device-secret',cookie:'device-session=1','x-csrf-token':'vendor',origin:'http://192.168.1.50',referer:'http://192.168.1.50/home'})
    await expect(executeNetworkManagementProxy(device,input({headers:{authorization:'Bearer tcf-token'}}),'Bearer tcf-token',transport)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(executeNetworkManagementProxy(device,input({headers:{authorization:'  bearer   tcf-token  '}}),'Bearer tcf-token',transport)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(executeNetworkManagementProxy(device,input({headers:{cookie:'accident=tcf-token'}}),'Bearer tcf-token',transport)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(executeNetworkManagementProxy(device,input({headers:{referer:'http://192.168.1.50/?accident=tcf-token'}}),'Bearer tcf-token',transport)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(executeNetworkManagementProxy(device,input({path:'/login?accident=tcf-token'}),'Bearer tcf-token',transport)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(executeNetworkManagementProxy(device,input({method:'POST',bodyBase64:Buffer.from('accident=tcf-token').toString('base64')}),'Bearer tcf-token',transport)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(executeNetworkManagementProxy(device,input({headers:{referer:'https://other.example'}}),undefined,transport)).rejects.toThrow()
  })
  it('bounds decoded request bodies, rejects invalid base64 and body-bearing GET',async () => {
    const transport = answering()
    for (const bodyBase64 of ['%%%','a===',Buffer.alloc(2*1024*1024+1).toString('base64')]) await expect(executeNetworkManagementProxy(device,input({method:'POST',bodyBase64}),undefined,transport)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    await expect(executeNetworkManagementProxy(device,input({bodyBase64:'YQ=='}),undefined,transport)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
    await executeNetworkManagementProxy(device,input({method:'POST',bodyBase64:'YQ=='}),undefined,transport)
    expect(transport).toHaveBeenCalledTimes(1)
  })
  it('returns HTML only as a JSON-safe base64 envelope and strips executable upstream headers',async () => {
    const result = await executeNetworkManagementProxy(device,input(),undefined,answering({headers:{'content-type':'text/html','set-cookie':['device=one; HttpOnly','other=two'],'content-security-policy':'unsafe','content-length':'999',connection:'close'}}))
    expect(result).toEqual({status:200,headers:{'content-type':'text/html','set-cookie':['device=one; HttpOnly','other=two']},bodyBase64:Buffer.from('<h1>Device</h1>').toString('base64')})
  })
  it('does not follow a redirect and rejects destinations outside the fixed device origin',async () => {
    const result = await executeNetworkManagementProxy(device,input(),undefined,answering({status:302,headers:{location:'/login'}}))
    expect(result.headers.location).toBe('http://192.168.1.50/login')
    for (const location of ['http://192.168.1.101/','https://192.168.1.50/','http://user:pass@192.168.1.50/','//example.com/']) await expect(executeNetworkManagementProxy(device,input(),undefined,answering({status:302,headers:{location}}))).rejects.toMatchObject({code:'FORBIDDEN'})
  })
  it('decompresses within the response bound and rejects compressed expansion bombs',async () => {
    const result = await executeNetworkManagementProxy(device,input(),undefined,answering({headers:{'content-encoding':'gzip'},body:gzipSync('sample')}))
    expect(Buffer.from(result.bodyBase64,'base64').toString()).toBe('sample')
    expect(result.headers).not.toHaveProperty('content-encoding')
    await expect(executeNetworkManagementProxy(device,input(),undefined,answering({headers:{'content-encoding':'gzip'},body:gzipSync(Buffer.alloc(8*1024*1024+1))}))).rejects.toMatchObject({code:'DIRECTORY_UNAVAILABLE'})
    await expect(executeNetworkManagementProxy(device,input(),undefined,answering({body:Buffer.alloc(8*1024*1024+1)}))).rejects.toThrow()
  })
  it('makes a real bounded HTTP request without following redirects',async () => {
    const received: string[] = []
    const server = createServer((request,response) => { received.push(request.url!); response.writeHead(302,{location:'http://other.example/'}); response.end('redirect') })
    servers.push(server)
    await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
    const address = server.address() as {port:number}
    const response = await boundedManagementRequest({url:new URL(`http://127.0.0.1:${address.port}/start`),method:'GET',headers:{},body:Buffer.alloc(0)})
    expect(response.status).toBe(302); expect(response.body.toString()).toBe('redirect'); expect(received).toEqual(['/start'])
  })
  it('bounds actual HTTP response bytes',async () => {
    const server = createServer((_request,response) => response.end(Buffer.alloc(8*1024*1024+1)))
    servers.push(server)
    await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
    const address = server.address() as {port:number}
    await expect(boundedManagementRequest({url:new URL(`http://127.0.0.1:${address.port}/`),method:'GET',headers:{},body:Buffer.alloc(0)})).rejects.toThrow()
  })
  it('rejects an unsolicited protocol upgrade without leaving the caller pending',async () => {
    const server = createServer((_request,response) => {response.writeHead(101,{connection:'Upgrade',upgrade:'websocket'});response.end()})
    servers.push(server)
    await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
    const address = server.address() as {port:number}
    await expect(boundedManagementRequest({url:new URL(`http://127.0.0.1:${address.port}/`),method:'GET',headers:{},body:Buffer.alloc(0)})).rejects.toThrow('upgrades')
  })
})

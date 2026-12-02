import {afterEach,it,expect,vi} from 'vitest'
import {createAppPresence,type PresenceIdentity} from '../src/main/auth/live-presence'
const identity:PresenceIdentity={owner:'user-a',baseUrl:'http://127.0.0.1:9060/api/v1',token:'fixture-token',version:'0.6.72'}
afterEach(()=>vi.useRealTimers())
it('starts once per app, refreshes the lease, and closes only that session on exit',async()=>{
 vi.useFakeTimers();const request=vi.fn(async()=>new Response('{}'))
 const presence=createAppPresence(()=>identity,request as typeof fetch)
 await Promise.all([presence.start(),presence.start()]);expect(request).toHaveBeenCalledTimes(1)
 await vi.advanceTimersByTimeAsync(15000);expect(request).toHaveBeenCalledTimes(2)
 const init=request.mock.calls as unknown as Array<[string,RequestInit]>
 const first=JSON.parse(init[0]![1].body as string).sessionId
 expect(JSON.parse(init[1]![1].body as string).sessionId).toBe(first)
 await presence.stop();expect(init[2]?.[0].endsWith('/'+first)).toBe(true);expect(init[2]?.[1].method).toBe('DELETE')
 await vi.advanceTimersByTimeAsync(30000);expect(request).toHaveBeenCalledTimes(3)
})
it('expires a missing sign-in and uses a new lease after the next login',async()=>{
 vi.useFakeTimers();let auth:PresenceIdentity|null=identity;const request=vi.fn(async()=>new Response('{}'))
 const presence=createAppPresence(()=>auth,request as typeof fetch);await presence.start();auth=null
 await vi.advanceTimersByTimeAsync(15000)
 const calls=request.mock.calls as unknown as Array<[string,RequestInit]>;expect(calls[1]?.[1].method).toBe('DELETE')
 auth=identity;await presence.start();expect(JSON.parse(calls[2]![1].body as string).sessionId).not.toBe(JSON.parse(calls[0]![1].body as string).sessionId)
 await presence.stop()
})
it('keeps failed requests bounded, retries while signed in, and never follows redirects',async()=>{
 vi.useFakeTimers();const request=vi.fn(async()=>{throw new Error('offline')})
 const presence=createAppPresence(()=>identity,request as typeof fetch);await presence.start();await vi.advanceTimersByTimeAsync(15000)
 expect(request).toHaveBeenCalledTimes(2);const calls=request.mock.calls as unknown as Array<[string,RequestInit]>;expect(calls[0]?.[1].redirect).toBe('error')
 expect(calls[0]?.[1].headers).toMatchObject({Authorization:'Bearer fixture-token'})
 await presence.stop();await vi.advanceTimersByTimeAsync(30000);expect(request).toHaveBeenCalledTimes(3)
})

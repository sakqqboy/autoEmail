import {it,expect,vi} from 'vitest'
import {watchLocalPresence} from '../src/main/attendance/local-presence-events'
const options={local:true,baseUrl:'http://127.0.0.1:9060/api/v1',owner:()=> 'fixture',token:()=> 'test-token',version:'0.6.72',changed:()=>{}}
it('never connects from Production or to a non-loopback endpoint',()=>{
 const request=vi.fn();watchLocalPresence({...options,local:false,request})()
 expect(()=>watchLocalPresence({...options,baseUrl:'https://kpconnext.com/api/v1',request})).toThrow(/loopback/)
 expect(request).not.toHaveBeenCalled()
})
it('authenticates in main and reconstructs a fragmented change event without exposing payloads',async()=>{
 let push!:ReadableStreamDefaultController<Uint8Array>;let signal:AbortSignal|null|undefined
 const changed=vi.fn(),request=vi.fn(async(_url:unknown,init?:RequestInit)=>{signal=init?.signal;return new Response(new ReadableStream<Uint8Array>({start(controller){push=controller}}),{headers:{'Content-Type':'text/event-stream'}})})
 const stop=watchLocalPresence({...options,changed,request:request as typeof fetch});const encoder=new TextEncoder()
 await Promise.resolve();push.enqueue(encoder.encode(': heartbeat\n\nevent: chan'));push.enqueue(encoder.encode('ged\ndata: {}\n\n'))
 await vi.waitFor(()=>expect(changed).toHaveBeenCalledOnce())
 expect(request.mock.calls[0]?.[1]?.headers).toMatchObject({Authorization:'Bearer test-token'})
 expect(request.mock.calls[0]?.[1]?.redirect).toBe('error');stop();expect(signal?.aborted).toBe(true);push.close()
})
it('does not forward an event after the signed-in owner changes',async()=>{
 let owner='fixture',push!:ReadableStreamDefaultController<Uint8Array>
 const changed=vi.fn(),request=async()=>new Response(new ReadableStream<Uint8Array>({start(controller){push=controller}}),{headers:{'Content-Type':'text/event-stream'}})
 const stop=watchLocalPresence({...options,owner:()=>owner,changed,request:request as typeof fetch})
 await Promise.resolve();owner='other';push.enqueue(new TextEncoder().encode('event: changed\ndata: {}\n\n'));await new Promise(resolve=>setTimeout(resolve,10));expect(changed).not.toHaveBeenCalled();stop()
})

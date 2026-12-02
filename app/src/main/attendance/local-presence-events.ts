interface Options {
 local:boolean
 baseUrl:string
 owner:()=>string
 token:()=>string
 version:string
 changed:()=>void
 request?:typeof fetch
}

/** Bearer-authenticated Local SSE lives in main; renderer receives no token. */
export function watchLocalPresence(options:Options):()=>void {
 if(!options.local)return ()=>{}
 const base=new URL(options.baseUrl)
 if(base.protocol!=='http:'||base.hostname!=='127.0.0.1'||base.port!=='9060'||base.pathname!=='/api/v1'||base.username||base.password||base.search||base.hash)
  throw new Error('Home live attendance requires the loopback Local API.')
 const owner=options.owner()
 if(!owner)return ()=>{}
 let stopped=false,retry:ReturnType<typeof setTimeout>|undefined,controller:AbortController|undefined
 const current=()=>!stopped&&options.owner()===owner
 const connect=async()=>{
  if(!current())return
  controller=new AbortController()
  try{
   const response=await (options.request??fetch)(base.href+'/workforce/presence/events',{
    headers:{Accept:'text/event-stream',Authorization:'Bearer '+options.token(),'X-Client-Version':options.version},
    redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(75000)])
   })
   if(!response.ok||!response.body||!response.headers.get('content-type')?.startsWith('text/event-stream'))throw new Error('Local attendance stream unavailable.')
   const reader=response.body.getReader(),decoder=new TextDecoder();let buffer=''
   try{
    while(current()){
     const {done,value}=await reader.read();if(done||!current())break
     buffer+=decoder.decode(value,{stream:true}).replace(/\r/g,'')
     if(buffer.length>65536)throw new Error('Local attendance event exceeded its limit.')
     let boundary:number
     while((boundary=buffer.indexOf('\n\n'))>=0){
      const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2)
      if(/^event: changed$/m.test(frame)&&/^data: \{\}$/m.test(frame)&&current())options.changed()
     }
    }
   }finally{await reader.cancel().catch(()=>{})}
  }catch{/* Home retains the last confirmed count; the periodic read is a fallback. */}
  finally{if(current())retry=setTimeout(()=>void connect(),1000)}
 }
 void connect()
 return ()=>{stopped=true;clearTimeout(retry);controller?.abort()}
}

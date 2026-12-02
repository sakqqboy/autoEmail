import {createServer,Socket} from 'node:net'
import {officeIPv4} from '../network-monitor/network-monitor.types.ts'
import {privateIPv4} from '../network-monitor/telemetry.ts'
import {createSocket} from 'node:dgram'
/** Development only: keep SDK traffic on the freshly approved source address. */
export async function withDevScannerRelay<T>(ip:string,port:number,localAddress:string|undefined,work:(ip:string,port:number)=>Promise<T>,connect:(socket:Socket,options:{host:string;port:number;localAddress:string})=>void=(socket,options)=>{socket.connect(options)}):Promise<T>{
 if(!officeIPv4(ip)||!Number.isInteger(port)||port<1||port>65535||!privateIPv4(localAddress))throw new Error('A verified office source address is required for the Development scanner.')
 return relay(ip,port,localAddress!,work,connect)
}
/** The IAPF exception is limited to its verified HIP endpoint, not the office scanner boundary. */
export async function withDevIapfScannerRelay<T>(ip:string,port:number,localAddress:string|undefined,work:(ip:string,port:number)=>Promise<T>,route=iapfRouteSource):Promise<T>{
 if(ip!=='192.168.10.10'||port!==5005||!privateIPv4(localAddress))throw new Error('A verified source address is required for the private IAPF scanner.')
 if(await route()!==localAddress)throw new Error('The selected office connection is not the route to the IAPF scanner.')
 return relay(ip,port,localAddress!,work,(socket,options)=>{socket.connect(options)})
}
export async function iapfRouteSource():Promise<string>{
 if(process.platform!=='win32')throw new Error('Windows office route required.')
 // Ask Windows to select a source for this one private peer. UDP connect selects a
 // route without sending a datagram; the relay rechecks and binds the actual TCP stream.
 return new Promise((resolve,reject)=>{
  const socket=createSocket('udp4')
  const timer=setTimeout(()=>{socket.close();reject(new Error('Windows did not select an IAPF route.'))},2500)
  socket.once('error',()=>{clearTimeout(timer);socket.close();reject(new Error('Windows could not select the IAPF route.'))})
  socket.connect(5005,'192.168.10.10',()=>{
   clearTimeout(timer);const ip=socket.address().address;socket.close()
   if(privateIPv4(ip))resolve(ip);else reject(new Error('A private IAPF source address is required.'))
  })
 })
}
async function relay<T>(ip:string,port:number,localAddress:string,work:(ip:string,port:number)=>Promise<T>,connect:(socket:Socket,options:{host:string;port:number;localAddress:string})=>void):Promise<T>{
 const sockets=new Set<Socket>();let accepted=0
 const server=createServer(client=>{
  if(++accepted>2||client.remoteAddress!=='127.0.0.1'){client.destroy();return}
  const upstream=new Socket();sockets.add(client);sockets.add(upstream)
  const close=()=>{client.destroy();upstream.destroy();sockets.delete(client);sockets.delete(upstream)}
  client.on('error',close);upstream.on('error',close);client.on('close',close);upstream.on('close',close)
  client.setTimeout(15000,close);upstream.setTimeout(15000,close)
  upstream.once('connect',()=>{client.pipe(upstream);upstream.pipe(client)})
  connect(upstream,{host:ip,port,localAddress})
 })
 server.maxConnections=2
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 const timer=setTimeout(()=>{for(const socket of sockets)socket.destroy();server.close()},60000);timer.unref()
 try{return await work('127.0.0.1',(server.address()as{port:number}).port)}
 finally{clearTimeout(timer);for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()))}
}

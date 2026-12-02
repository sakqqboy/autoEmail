import {describe,it,expect} from 'vitest'
import {createServer,createConnection} from 'node:net'
import {withDevScannerRelay,withDevIapfScannerRelay} from '../../src/modules/workforce/dev-scanner-relay.ts'
describe('Development scanner TCP relay',()=>{
 it('keeps the IAPF exception separate and refuses an effective route through another source',async()=>{
  await expect(withDevScannerRelay('192.168.10.10',5005,'192.168.1.63',async()=>null)).rejects.toThrow()
  await expect(withDevIapfScannerRelay('83.118.61.200',5005,'192.168.1.63',async()=>null)).rejects.toThrow()
  await expect(withDevIapfScannerRelay('192.168.10.10',5005,'192.168.2.1',async()=>null,async()=>'192.168.1.63')).rejects.toThrow(/route/)
 })
 it('rejects unapproved destination/source addresses before opening any relay',async()=>{
  let called=false
  for(const [ip,source]of [['8.8.8.8','192.168.2.1'],['192.168.1.163',undefined],['192.168.1.163','0.0.0.0']])await expect(withDevScannerRelay(ip!,4370,source,async()=>{called=true})).rejects.toThrow()
  expect(called).toBe(false)
 })
 it('relays real loopback TCP bytes while pinning the requested upstream source and preserving the original destination',async()=>{
  const server=createServer(socket=>socket.on('data',bytes=>socket.end(Buffer.from('ack:'+bytes.toString()))))
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done))
  const targetPort=(server.address()as{port:number}).port;let connects=0
  try{
   const result=await withDevScannerRelay('192.168.1.163',4370,'192.168.2.1',async(ip,port)=>{
    expect(ip).toBe('127.0.0.1');expect(port).not.toBe(4370)
    return new Promise<string>((resolve,reject)=>{const socket=createConnection({host:ip,port},()=>socket.write('fixture-data'));let text='';socket.on('data',bytes=>{text+=bytes.toString()});socket.once('error',reject);socket.once('close',()=>resolve(text))})
   },(socket,options)=>{connects++;expect(options).toEqual({host:'192.168.1.163',port:4370,localAddress:'192.168.2.1'});socket.connect({host:'127.0.0.1',port:targetPort,localAddress:'127.0.0.1'})})
   expect(result).toBe('ack:fixture-data');expect(connects).toBe(1)
  }finally{await new Promise<void>(done=>server.close(()=>done()))}
 })
})

import net from 'node:net';
export {officeAddress} from './office-lan.mjs';
import { TcpTransport } from '../vendor/zk/transport/tcp.js';
import { COMMANDS as C } from '../vendor/zk/constants.js';
import { createTCPHeader, decodeRecordRealTimeLog52 } from '../vendor/zk/protocol.js';
import { makeCommKey } from '../vendor/zk/auth.js';

const allowed=new Set([C.CMD_CONNECT,C.CMD_AUTH,C.CMD_GET_FREE_SIZES,C.CMD_FREE_DATA,C.CMD_DATA_WRRQ,C.CMD_DATA_RDY,C.CMD_EXIT]);
export function clockFields(d){
 const n=v=>String(v).padStart(2,'0');
 if(!(d instanceof Date)||!Number.isFinite(d.getTime())||d.getFullYear()<2000||d.getFullYear()>2100)throw new Error('Invalid terminal clock.');
 return `${d.getFullYear()}-${n(d.getMonth()+1)}-${n(d.getDate())}T${n(d.getHours())}:${n(d.getMinutes())}:${n(d.getSeconds())}+07:00`;
}
export class Frames {
 buffer=Buffer.alloc(0);
 push(data){
  this.buffer=Buffer.concat([this.buffer,data]);const result=[];
  while(this.buffer.length>=8){
   if(this.buffer.readUInt32LE(0)!==0x7d825050)throw new Error('Invalid TCP scanner frame.');
   const size=this.buffer.readUInt32LE(4);if(size<8||size>1048576)throw new Error('Invalid TCP scanner frame length.');
   if(this.buffer.length<8+size)break;
   result.push(this.buffer.subarray(0,8+size));this.buffer=this.buffer.subarray(8+size);
  }return result;
 }
}
// Reuse the already verified large-history transport. Always close after download;
// do not send a post-download command into the terminal's queued transfer ACKs.
class ReadOnly extends TcpTransport {
 constructor(options){super(options.host,options.port,15000,options.commKey);this.options=options;}
 createSocket(){return new Promise((resolve,reject)=>{
  const s=this.socket=new net.Socket();s.on('error',reject);s.once('close',()=>{this.socket=null;});s.setTimeout(15000,()=>s.destroy(new Error('Scanner read timed out.')));
  s.connect({host:this.ip,port:this.port,localAddress:this.options.localAddress},()=>resolve(s));
 });}
 writeMessage(message){return new Promise((resolve,reject)=>{
  const s=this.socket,frames=new Frames();let timer;
  const done=(err,data)=>{clearTimeout(timer);s.off('data',dataIn);s.off('close',closed);s.off('error',failed);err?reject(err):resolve(data);};
  const closed=()=>done(new Error('Scanner disconnected.')),failed=e=>done(e);
  const dataIn=bytes=>{try{const packets=frames.push(bytes);if(packets.length)done(null,packets[0]);}catch(e){done(e);}};
  s.on('data',dataIn);s.once('close',closed);s.once('error',failed);timer=setTimeout(()=>done(new Error('Scanner response timed out.')),15000);s.write(message);
 });}
 async executeCmd(command,data=''){if(!allowed.has(command))throw new Error('Non-read command rejected.');return super.executeCmd(command,data);}
 requestData(message){return this.writeMessage(message);}
 async withFreeData(fn){await this.freeData();return fn();}
}
export async function snapshot(options,signal){
 const d=new ReadOnly(options),abort=()=>d.socket?.destroy(new Error('Scanner stopped.'));
 signal?.throwIfAborted();signal?.addEventListener('abort',abort,{once:true});const deadline=setTimeout(abort,90000);
 try{
  await d.connect();const info=await d.getInfo();let expected;
  const {data,err}=await d.getAttendances((_received,total)=>{expected=total;});if(err)throw err;
  if(expected!==undefined&&data.length!==expected||data.length<4||(data.length-4)%40!==0)throw new Error('Incomplete terminal history; checkpoint unchanged.');
  const rows=d.parseAttendances(data);if(rows.length<info.logCounts)throw new Error('Incomplete terminal record count.');
  return rows.map(r=>({deviceUserId:String(r.deviceUserId),recordTime:clockFields(r.recordTime),status:r.status??null,punch:r.punch??null}));
 }finally{clearTimeout(deadline);signal?.removeEventListener('abort',abort);d.socket?.destroy();}
}
export class LiveScanner {
 constructor(options,onRecord){this.options=options;this.onRecord=onRecord;this.session=0;this.reply=0;this.pending=null;this.lastProbe=0;this.error=null;}
 async open(){
  const frames=new Frames(),s=this.socket=new net.Socket();
  s.setKeepAlive(true,30000);
  s.on('error',e=>this.fail(e));s.on('close',()=>this.fail(new Error('Scanner disconnected.')));
  s.on('data',bytes=>{try{for(const f of frames.push(bytes)){
   const command=f.readUInt16LE(8);
   if(command===C.CMD_REG_EVENT){
    if(f.length<48||f.readUInt16LE(12)!==C.EF_ATTLOG)throw new Error('Unsupported real-time event; catch-up will recover attendance.');
    const r=decodeRecordRealTimeLog52(f);this.onRecord({deviceUserId:r.userId,recordTime:clockFields(r.attTime),status:r.status??null,punch:r.punch??null});
   }else if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.resolve(f);}
  }}catch(e){this.fail(e);}});
  await new Promise((resolve,reject)=>{
   const done=error=>{clearTimeout(timer);s.off('error',failed);s.off('close',closed);error?reject(error):resolve();};
   const failed=e=>done(e),closed=()=>done(new Error('Scanner disconnected.'));
   const timer=setTimeout(()=>{done(new Error('Scanner connection timed out.'));s.destroy();},8000);
   s.once('error',failed);s.once('close',closed);s.connect({host:this.options.host,port:this.options.port,localAddress:this.options.localAddress},()=>done());
  });
  let response=await this.command(C.CMD_CONNECT);this.session=response.readUInt16LE(12);
  if(response.readUInt16LE(8)===C.CMD_ACK_UNAUTH)response=await this.command(C.CMD_AUTH,makeCommKey(this.options.commKey,this.session));
  this.ack(response);
  const mask=Buffer.alloc(4);mask.writeUInt32LE(1);this.ack(await this.command(C.CMD_REG_EVENT,mask));await this.probe();
 }
 ack(f){if(f.readUInt16LE(8)===C.CMD_ACK_UNAUTH)throw Object.assign(new Error('Communication key rejected. Enter the correct key and restart.'),{auth:true});if(f.readUInt16LE(8)!==C.CMD_ACK_OK)throw new Error('Scanner rejected the command.');}
 command(command,data=Buffer.alloc(0)){
  if(![C.CMD_CONNECT,C.CMD_AUTH,C.CMD_REG_EVENT,C.CMD_GET_FREE_SIZES].includes(command))throw new Error('Non-read command rejected.');
  if(this.pending||this.error||this.socket.destroyed)return Promise.reject(this.error??new Error('Scanner is not ready.'));
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>this.fail(new Error('Scanner heartbeat timed out.')),8000);this.pending={resolve,reject,timer};this.socket.write(createTCPHeader(command,this.session,this.reply++%65535,data));});
 }
 async probe(){this.ack(await this.command(C.CMD_GET_FREE_SIZES));this.lastProbe=Date.now();}
 fail(error){this.error??=error;if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(error);this.pending=null;}this.socket?.destroy();}
 close(){this.fail(new Error('Scanner stopped.'));}
}

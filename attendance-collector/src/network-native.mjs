import os from 'node:os';import net from 'node:net';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {readPrinter} from './network-vendor.mjs';
import {officeSource,directSource,routedIapfSource,routes,LAN_REQUIRED} from './office-lan.mjs';
export {directSource,routes};
const exec=promisify(execFile),cloud=new Set(['ACCESS_POINT','SWITCH','ROUTER']);
export async function probe(d,source,timeout=2000,socketFactory=()=>new net.Socket(),run=exec){
 // Old registrations may still name SSH ports. Never contact those ports.
 // Connectivity for the four registered LAN servers is measured with ICMP.
 if(d.method==='TCP'&&[22,2200].includes(d.port)){
  if(net.isIPv4(source)&&['192.168.1.10','192.168.1.128','192.168.1.129','192.168.1.253'].includes(d.ip))d={...d,method:'PING'};
  else return {state:'UNKNOWN',latencyMs:null,error:'SSH_PORT_DISABLED'};
 }
 const start=performance.now(),ok=()=>({state:'UP',latencyMs:Math.min(10000,Math.round(performance.now()-start)),error:null});
 if(d.method==='PING')try{const {stdout}=await run('ping.exe',['-4','-S',source,'-n','1','-w',String(timeout),d.ip],{windowsHide:true,timeout:timeout+1000,maxBuffer:16384});return /\bttl=\d+/i.test(stdout)?ok():{state:'DOWN',latencyMs:null,error:'UNREACHABLE'};}catch(e){return {state:['ENOENT','EACCES','EPERM'].includes(e.code)?'UNKNOWN':'DOWN',latencyMs:null,error:'PING_UNAVAILABLE'};}
 return new Promise(resolve=>{const socket=socketFactory();let done=false;const finish=r=>{if(done)return;done=true;socket.destroy();resolve(r);};socket.setTimeout(timeout);socket.once('connect',()=>finish(ok()));socket.once('timeout',()=>finish({state:'DOWN',latencyMs:null,error:'TIMEOUT'}));socket.once('error',e=>finish({state:e.code==='EADDRNOTAVAIL'?'UNKNOWN':'DOWN',latencyMs:null,error:e.code==='ECONNREFUSED'?'REFUSED':'UNREACHABLE'}));socket.connect({host:d.ip,port:d.port,localAddress:source});});
}
async function limited(items,fn){const out=[];let index=0;await Promise.all(Array.from({length:4},async()=>{for(;;){const i=index++;if(i>=items.length)return;out[i]=await fn(items[i]);}}));return out;}
/** Physical-LAN collection on .40; no VPN dialing, management writes or hardware restart. */
export function networkCollection({hpe,servers,readRoutes=routes,interfaces=os.networkInterfaces,readProbe=probe,printer=readPrinter,routeOptions=()=>({}),allowHeadquartersIapf=false}){
 return async config=>{
  const hp=hpe.snapshot();let table=[],error=null;try{table=await readRoutes();}catch{error='Direct LAN route information is unavailable.';}
  const links=interfaces(),devices=[],missing=[];let skipped=0;
  const options=routeOptions();
  const sourceFor=ip=>officeSource(ip,links,table,options);
  await limited(config.devices.filter(d=>d.enabled&&(!cloud.has(d.kind)||!d.hpeSiteId&&!d.hpeRemoteId)),async d=>{
   const iapfScanner=d.kind==='FINGER_SCANNER'&&d.ip==='192.168.10.10'&&d.method==='TCP'&&d.port===5005;
   if(d.ip.startsWith('192.168.10.')&&!iapfScanner)return;
   const source=sourceFor(d.ip)??(allowHeadquartersIapf&&iapfScanner?routedIapfSource(links,table,options.trustedNetworks??[]):null);
   if(!source){skipped++;missing.push(d.ip);return;}
   const result=await readProbe(d,source);const reading={id:d.id,rowVersion:d.rowVersion,ip:d.ip,checkedAt:new Date().toISOString(),...result};
   if(d.kind==='PRINTER'&&result.state==='UP')try{reading.printer=await printer(d.ip,source);}catch{reading.error='Printer supplies unavailable.';}
   devices.push(reading);
  });
  if(missing.length)error??='No permitted route for '+missing.slice(0,5).join(', ')+'. Previous readings for those devices are retained.';
  let discovery;
  if(config.discovery){
   discovery={requestId:config.discovery.id,scannedAt:new Date().toISOString(),ips:[],error:'Automatic discovery is disabled; only registered devices are read.'};
  }
  const serverResult=servers?await servers(config):{servers:[],errors:[]};
  const hpeSnapshot=await hp;
  return {snapshot:{devices,hpe:hpeSnapshot,...(serverResult.servers.length?{servers:serverResult.servers}:{}),...(discovery?{discovery}:{})},error:[error,hpeSnapshot.error,...serverResult.errors].filter(Boolean).join(' ')||null,coverage:{registered:config.devices.length,measured:devices.length,skipped,hpeDevices:hpeSnapshot.devices?.length??0,hpeSyncAt:hpeSnapshot.lastSyncAt}};
 };
}

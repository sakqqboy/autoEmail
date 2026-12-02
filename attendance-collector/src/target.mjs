import {gatewayUrl} from './dev-gateway-client.mjs';
import {readFileSync} from 'node:fs';
import os from 'node:os';

export const LOCAL_API='http://127.0.0.1:9060/api/v1';
export const CENTRAL_API='https://kpconnext.com/api/v1';
export const LOGIN_URL='https://tcgworkspace.com/api/auth/login';

export function validateApi(value,{localOnly=false}={}){
 const u=new URL(value);
 const loopback=['127.0.0.1','localhost','[::1]'].includes(u.hostname);
 if(u.username||u.password||u.search||u.hash||u.pathname.replace(/\/+$/,'')!=='/api/v1'||
    !(u.protocol==='https:'||u.protocol==='http:'&&loopback)||localOnly&&!loopback)
  throw new Error('Use the same trusted TCF Connect API. Local builds require a loopback API.');
 return u.toString().replace(/\/+$/,'');
}

export function collectorTarget({build,shared,configured,machine}={}){
 if(build?.environment==='production'){
  // A viewer's ProgramData Local API must never redirect the office producer.
  const base=validateApi(configured||build.apiUrl||CENTRAL_API);
  if(base!==CENTRAL_API||build.gateway)throw new Error('The Production Data Service uploads only to the trusted central Production API.');
  return {base,local:false,profile:'TCF Attendance Collector'};
 }
 const localOnly=true;
 if(localOnly && build?.gateway && machine && build.gateway.machine.toLowerCase() !== machine.toLowerCase()){
  const base=gatewayUrl(build.gateway.host);
  return {base,local:true,remoteDev:true,profile:'TCF Connect Data Service DEV'};
 }
 if(localOnly && build?.gateway) return {base:LOCAL_API,local:true,profile:'TCF Attendance Collector Live Local'};
 const base=validateApi(configured||shared?.apiUrl||build?.apiUrl||(localOnly?LOCAL_API:CENTRAL_API),{localOnly});
 return {base,local:localOnly,profile:localOnly?'TCF Attendance Collector Live Local':'TCF Attendance Collector'};
}

// A queue never changes destination implicitly, including after an installer update.
export function bindQueue(queue,base){
 const previous=queue.get('apiUrl');
 if(previous&&previous!==base)throw new Error('This queue belongs to a different API. Restore its server address before continuing.');
 queue.set('apiUrl',base);
}

export function consoleTarget(build,machine=os.hostname()){
 if(build.gateway?.vpn)throw Error('Data Service supports only the pinned DEV LAN endpoint.');
 return collectorTarget({build,machine});
}

if(import.meta.main){
 const build=JSON.parse(readFileSync(new URL('../target.json',import.meta.url),'utf8'));
 console.log(JSON.stringify(consoleTarget(build)));
}

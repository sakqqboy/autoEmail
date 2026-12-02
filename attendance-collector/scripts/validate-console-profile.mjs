import {existsSync,readFileSync} from 'node:fs';import {join} from 'node:path';import {DatabaseSync} from 'node:sqlite';
import {ConsoleSecrets} from '../src/console-secrets.mjs';
import {consoleTarget} from '../src/target.mjs';
import {Central} from '../src/central.mjs';
import {gatewayFetch} from '../src/dev-gateway-client.mjs';
import {passwordVerifier,restartKeys} from '../src/restart-password.mjs';
import {LocalHpe} from '../src/network-hpe.mjs';
import os from 'node:os';
import {validIapfKey} from '../src/iapf-archive-reader.mjs';
import {currentOfficeNetworks,routes} from '../src/office-lan.mjs';
import {Queue} from '../src/queue.mjs';
import {NetworkQueue} from '../src/network-queue.mjs';
const build=JSON.parse(readFileSync(new URL('../target.json',import.meta.url),'utf8'));
const target=consoleTarget(build);
const profile=join(process.env.APPDATA,target.profile);
const result={profileReady:false,attendancePending:0,networkPending:0};
for(const [file,table,field] of [['attendance.sqlite','scans','attendancePending'],['network.sqlite','snapshots','networkPending']]){
 const path=join(profile,file);if(!existsSync(path))continue;
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  const binding=db.prepare("SELECT value FROM meta WHERE key='apiUrl'").get();
  if(binding&&JSON.parse(binding.value)!==target.base)throw Error('The existing queue belongs to another destination.');
  result[field]=db.prepare(`SELECT count(*) AS count FROM ${table} WHERE sent=0`).get().count;
 }finally{db.close();}
}
const secrets=new ConsoleSecrets(profile);
let step='read the encrypted Data Service profile using the Windows installation account';
try{
 const needsLogin=!secrets.get('login'),needsRestartPassword=!secrets.get('restartVerifier')||!secrets.get('restartKeys');
 if(process.argv.includes('--setup')){
  const input=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  const changes={};
  if(needsLogin){
   step='check the TCG Workspace sign-in and Network Monitor Full access';
   if(typeof input.username!=='string'||!input.username.trim()||input.username.length>128||
      typeof input.password!=='string'||!input.password||input.password.length>256)throw Error('Invalid initial sign-in.');
   const central=new Central({loadSecret:()=>null,saveSecret:()=>{},base:target.base,preserveLogin:true,
    ...(target.remoteDev?{request:gatewayFetch(build.gateway)}:{})});
   try { await central.verifyIdentity(input.username,input.password); }
   catch(error) {
    if(error.auth) step='sign in to TCG Workspace with the installer account';
    else if(error.configuration && error.message.includes('IT Full Network Monitor')) step='authorize this IT account for Full access to Network Monitor';
    else if(error.name==='TimeoutError'||error instanceof TypeError) step='reach the TCG sign-in or central collector API from this computer';
    throw error;
   }
   changes.login={username:input.username.trim(),password:input.password};changes.session=null;
  }
  if(needsRestartPassword || Object.hasOwn(input,'restartPassword')){
   step='create the new restart password and restart keys';
   changes.restartVerifier=await passwordVerifier(input.restartPassword);changes.restartKeys=restartKeys();
  }
  if(input.hpe){
   step='verify the optional HPE sign-in and MFA';
   const hpe=new LocalHpe({load:()=>secrets.get('hpe'),save:value=>{changes.hpe=value;}});
   await hpe.connect(input.hpe.email,input.hpe.password,input.hpe.otp);
  }
  let iapfLan;
  if(input.iapfKey!==undefined){
   step='validate the IAPF scanner communication key';
   if(target.local||typeof input.iapfKey!=='string'||!/^\d{1,10}$/.test(input.iapfKey)||!validIapfKey(Number(input.iapfKey)))throw Error('Invalid IAPF communication key.');
   changes.iapfCommKey=Number(input.iapfKey);
   // Record IAPF's gateway only during explicit setup on its physical LAN.
   try{iapfLan=currentOfficeNetworks(os.networkInterfaces(),await routes()).find(n=>n.subnet==='192.168.10.0/24');}catch{}
  }
  if(changes.restartVerifier && existsSync(join(profile,'network.sqlite'))){
   step='clear previous restart requests in the local queue';
   const network=new NetworkQueue(join(profile,'network.sqlite'));
   try{network.transaction(()=>{network.set('controlRestart',null);network.set('restartAttempts',[]);});}
   finally{network.close();}
  }
  step='save credentials in the encrypted Windows profile';
  if(Object.keys(changes).length)secrets.setMany(changes);
  if(iapfLan){
   const queue=new Queue(join(profile,'attendance.sqlite'));
   try{
    const trusted=(queue.get('officeNetworks')??[]).filter(n=>n.subnet!==iapfLan.subnet);
    queue.set('officeNetworks',[...trusted,iapfLan]);
   }finally{queue.close();}
  }
 }
 result.profileReady=true;
 result.needsLogin=!secrets.get('login');result.needsRestartPassword=!secrets.get('restartVerifier')||!secrets.get('restartKeys');
 result.needsIapfKey=!target.local&&!validIapfKey(secrets.get('iapfCommKey'));
 console.log(JSON.stringify(result));
}catch{
 console.error('Data Service setup could not '+step+'.');
 process.exitCode=1;
}finally{secrets.close();}

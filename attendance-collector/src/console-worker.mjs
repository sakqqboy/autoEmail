import {readFileSync,mkdirSync,openSync,closeSync,writeSync,unlinkSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import readline from 'node:readline';
import {ConsoleSecrets,atomicWrite} from './console-secrets.mjs';
import {ConsoleControl} from './console-control.mjs';
import {drainForRestart} from './console-drain.mjs';
import {passwordVerifier,restartKeys} from './restart-password.mjs';
import {Queue} from './queue.mjs';
import {AttendanceArchive} from './attendance-archive.mjs';
import {EmployeeStore} from './employee-store.mjs';
import {OfficeStore,officeStoreEnabled} from './office-store.mjs';
import {iapfArchiveAddress,readIapfArchive,validIapfKey} from './iapf-archive-reader.mjs';
import {NetworkQueue} from './network-queue.mjs';
import {Runner,bangkokToday} from './runner.mjs';
import {NetworkRunner} from './network-runner.mjs';
import {MachineCentral} from './machine-central.mjs';
import {machineState} from './machine-provision.mjs';
import {scheduleReceiverRefresh} from './receiver-refresh.mjs';
import {serverCollection,readServer} from './server-collection.mjs';
import {provisionLan} from './lan-management.mjs';
import {synologyReader} from './synology-reader.mjs';
import {Central} from './central.mjs';
import {consoleTarget,bindQueue} from './target.mjs';
import {gatewayFetch} from './dev-gateway-client.mjs';
import {consoleEvents} from './console-events.mjs';
import {consoleMonitors} from './console-monitors.mjs';
import {officeAddress,currentOfficeNetworks,routes} from './office-lan.mjs';
import {LocalHpe} from './network-hpe.mjs';
import {networkCollection} from './network-native.mjs';
import {internetSampler} from './office-internet.mjs';

process.env.TZ='Asia/Bangkok';
const home=dirname(fileURLToPath(import.meta.url)),version=JSON.parse(readFileSync(join(home,'../package.json'),'utf8')).version;
const build=JSON.parse(readFileSync(join(home,'../target.json'),'utf8'));
const target=consoleTarget(build);
const generation=process.env.TCFDS_GENERATION;
if(!/^[0-9a-f-]{36}$/i.test(generation??'')||Number(process.env.TCFDS_SUPERVISOR_PID)!==process.ppid)throw Error('Start Data Service with Start Data Service.ps1.');
const root=join(process.env.APPDATA,target.profile);mkdirSync(root,{recursive:true});
const installRoot=dirname(home);
const lock=join(root,'console-worker.lock');
let uncleanShutdown=false;
if(existsSync(lock)){
 const old=JSON.parse(readFileSync(lock,'utf8'));
 try{process.kill(old.pid,0);throw Object.assign(Error('Data Service is already running.'),{running:true});}catch(e){if(e.running||e.code!=='ESRCH')throw e;}
 unlinkSync(lock);
 uncleanShutdown=true;
}
const fd=openSync(lock,'wx',0o600);writeSync(fd,JSON.stringify({pid:process.pid,generation}));closeSync(fd);
let dataCentral,queue,networkQueue,attendanceArchive,employeeStore,officeStore,secrets,runner,network,control,events,publishMonitors,central,stopping=false,lastStatus=0,lastText='',armPending;
const emit=(type,value={})=>process.stdout.write(JSON.stringify({type,...value})+'\n');
const tell=text=>emit('message',{text});
class ConsoleMessage extends Error {}
const cleanupLock=()=>{try{const saved=JSON.parse(readFileSync(lock,'utf8'));if(saved.generation===generation)unlinkSync(lock);}catch{}};
const input=readline.createInterface({input:process.stdin,terminal:false});
let statusTimer,controlTimer,updateTimer,autoTimer,updateBusy=false,draining=false,actionBusy=false,hpeAbort=new AbortController();
let actionWork=Promise.resolve(),startupWork=Promise.resolve(),controlWork=Promise.resolve(),stopWork;
let machineTimer,machineWork=Promise.resolve(),machineBusy=false;
function stop({fromAction=false,fromControl=false,reason='console or supervisor closed'}={}){
 if(stopWork)return stopWork;
 stopping=true;if(control)control.paused=true;
 clearInterval(machineTimer);
 clearInterval(statusTimer);clearInterval(controlTimer);clearInterval(updateTimer);clearInterval(autoTimer);hpeAbort.abort();
 // Finish writers before closing SQLite or zeroing the key. Quit and accepted
 // restart must never wait for their own promise.
 stopWork=(async()=>{
  await Promise.allSettled([startupWork,machineWork,...(fromAction?[]:[actionWork]),...(fromControl?[]:[controlWork])]);
  await Promise.all([runner?.stop(),network?.stop(),officeStore?.stop()]);
  publishMonitors?.({network:network?.status(),attendance:runner?.status(),attendanceAllowed:dataCentral?.machine?true:central?.token?central.attendanceAllowed:undefined,localStore:officeStore?.status(),stopped:true});
  events?.event('PROGRAM_STOPPED',{label:'Data Service stopped',detail:reason});
  queue?.close();networkQueue?.close();attendanceArchive?.close();employeeStore?.close();secrets?.close();cleanupLock();
 })();
 return stopWork;
}
async function stopForRestart(command){
 if(stopping)throw Error('Data Service is already shutting down.');
 const prior={attendance:runner.running,network:network.running,office:officeStore?.running};
 draining=true;hpeAbort.abort();
 await drainForRestart({expiresAt:command.expiresAt,closing:()=>stopping,settled:()=>{draining=false;},
  drain:()=>Promise.all([runner.stop(),network.stop(),officeStore?.stop()]),finish:()=>stop({fromControl:true,reason:command.localUpdate?'installer update':'TCF Connect restart'}),
  resume:async()=>{hpeAbort=new AbortController();if(prior.network)await network.start();if(prior.attendance)await runner.start();if(prior.office)officeStore.start();}});
}
try{
 secrets=new ConsoleSecrets(root);
 if(!secrets.get('controlKey'))secrets.set('controlKey',randomBytes(32).toString('base64url'));
 queue=new Queue(join(root,'attendance.sqlite'));networkQueue=new NetworkQueue(join(root,'network.sqlite'));
 // The original SQLite files and destination binding are reused, never copied into DEV.
 bindQueue(queue,target.base);bindQueue(networkQueue,target.base);
 attendanceArchive=new AttendanceArchive(join(root,'attendance-archive.sqlite'));
 attendanceArchive.save('tcf',queue.archivedScans());
 events=consoleEvents({root,queue:networkQueue,display:record=>emit('event',{record})});
 if(uncleanShutdown)events.event('PROGRAM_INTERRUPTED',{state:'watch',label:'Previous worker ended without a clean shutdown'});
 events.event('PROGRAM_STARTED',{label:'Data Service started',detail:`${version} · ${generation}`});
 const previousRestart=networkQueue.get('controlRestart');
 if(previousRestart?.phase==='accepted'&&previousRestart.generation!==generation&&previousRestart.id!==networkQueue.get('loggedRestart')){
  events.event('PROGRAM_RESTARTED',{label:'New worker started after restart',detail:previousRestart.id});
  networkQueue.set('loggedRestart',previousRestart.id);
 }
 if(!queue.get('fromDate'))queue.set('fromDate',bangkokToday());
 central=new Central({loadSecret:k=>secrets.get(k),saveSecret:(k,v)=>secrets.set(k,v),base:target.base,version,preserveLogin:true,events,
  ...(target.remoteDev?{request:gatewayFetch({host:build.gateway.host,certificate:build.gateway.certificate})}:{})});
 dataCentral=officeStoreEnabled(target,os.hostname())?new MachineCentral({loadSecret:k=>secrets.get(k),saveSecret:()=>{},base:target.base,version,identity:()=>networkQueue.get('collectorId')}):central;
 const routeOptions=()=>({mode:'auto',officeLanOnly:true,trustedNetworks:queue.get('officeNetworks')??[]});
 const readDsm=synologyReader({loadPins:()=>secrets.get('lanTlsPins'),savePins:value=>secrets.set('lanTlsPins',value),loadRejected:()=>secrets.get('dsmRejected'),saveRejected:value=>secrets.set('dsmRejected',value)});
 const hpe=new LocalHpe({load:()=>secrets.get('hpe'),save:v=>secrets.set('hpe',v),request:(url,init={})=>fetch(url,{...init,signal:init.signal?AbortSignal.any([init.signal,hpeAbort.signal]):hpeAbort.signal})});
 runner=new Runner({queue,central:dataCentral,events,archive:attendanceArchive,secret:k=>secrets.get(k),address:()=>officeAddress(routeOptions()),
  iapf:target.local?undefined:signal=>readIapfArchive({commKey:secrets.get('iapfCommKey'),trustedNetworks:routeOptions().trustedNetworks,signal})});
 if(officeStoreEnabled(target,os.hostname())){
  employeeStore=new EmployeeStore(join(root,'employees.sqlite'));
  officeStore=new OfficeStore({archive:attendanceArchive,employees:employeeStore,central:dataCentral,secret:k=>secrets.get(k),
   address:()=>officeAddress(routeOptions()),legacyStatus:()=>runner.status()});
 }
 network=new NetworkRunner({queue:networkQueue,central:dataCentral,events,collect:networkCollection({hpe,routeOptions,servers:serverCollection({settings:()=>({...secrets.get('serverReaders'),...secrets.get('lanReaders')}),routeOptions,read:(server,settings,source)=>settings?.transport==='web'?readDsm(server,server.id==='tcf-nas'?{...settings,webUrl:'http://192.168.1.128:5000/'}:settings,source):readServer(server,settings,source)}),allowHeadquartersIapf:!!target.remoteDev}),measureInternet:internetSampler({trustedNetworks:()=>queue.get('officeNetworks')??[]})});
 publishMonitors=consoleMonitors({root,queue,archive:attendanceArchive,version,onError:()=>events.event('MONITOR_VIEW_ERROR',{state:'watch',label:'Could not refresh monitor snapshot'})});
 const status=(force=false)=>{
  if(stopping)return;
  const a=runner.status(),n=network.status();
  const local=officeStore?.status();
  publishMonitors({network:{...n,paused:network.readAt===Infinity},attendance:a,attendanceAllowed:dataCentral.machine?true:central.attendanceAllowed===false?false:central.token?central.attendanceAllowed:undefined,localStore:local,controlError:control?.error});
  const text=[`TCF Connect Data Service ${version} | ${os.hostname()} | ${target.base}`,
   `Network: ${n.running?'running':'stopped'} | measured ${n.lastReadAt??'Never'} | ACK ${n.lastSentAt??'Never'} | pending ${n.pending}`,
   `Attendance: ${a.reader} | last scan ${a.lastScan??'Never'} | ACK ${a.lastSentAt??'Never'} | pending ${a.pending}`,
   `Local scan archive: TCF ${a.archive.tcf} | IAPF ${a.archive.iapf} | ${a.iapfArchiveState??'Waiting for attendance permission or first read'}`,
   `Control: ${control?.error??(control?.enrolled?'connected; restart requires the password set on this console':'not enrolled')} | generation ${generation}`,
   `Limits: device cycle 60s; Internet 5s; speed estimate 1MB/60s; no VPN; registered service and verified physical LAN.`,
   ...(local?[`Office TCF database: ${local.scanner.total} raw records | full read ${local.scanner.lastReadAt??'Never'} | latest scan ${local.scanner.latestScanAt??'Never'}`,
    `Office employee database: ${local.employees.total??'Not received'} central records | received ${local.employees.receivedAt??'Never'}`]:[]),
   ...[n.error,n.uploadError,a.readerError,a.uploadError,local?.scanner.error,local?.employees.error,local?.history.error].filter(Boolean).map(e=>'Notice: '+e)].join('\n');
  if(force||text!==lastText&&Date.now()-lastStatus>=10000){tell(text);lastStatus=Date.now();lastText=text;atomicWrite(join(root,'console-status.json'),JSON.stringify({version,hostname:os.hostname(),generation,pid:process.pid,supervisorPid:process.ppid,installRoot,updatedAt:new Date().toISOString(),text}));}
 };
 const arm=id=>new Promise((resolve,reject)=>{
  if(armPending)return reject(Error('Supervisor handshake is already pending.'));
  const timer=setTimeout(()=>{armPending=null;reject(Error('Supervisor did not confirm restart readiness.'));},3000);
  armPending={id,resolve:()=>{clearTimeout(timer);armPending=null;resolve();}};
  emit('arm-restart',{commandId:id});
 });
 control=new ConsoleControl({central,queue:networkQueue,secrets,generation,hostname:os.hostname(),version,events,arm,stop:stopForRestart,exit:code=>{input.close();process.exit(code);}});
 const start=async()=>{
  if(draining)throw Error('Waiting for in-flight work to finish before collection resumes.');
  if(hpeAbort.signal.aborted)hpeAbort=new AbortController();
  if(!(queue.get('officeNetworks')??[]).length){
   const identities=currentOfficeNetworks(os.networkInterfaces(),await routes());
   if(!identities.length)throw Error('Waiting for a physical office LAN with a known gateway.');
   queue.set('officeNetworks',identities);
   events.event('OFFICE_LAN_REMEMBERED',{label:'Office LAN saved automatically',detail:identities.map(n=>n.subnet).join(', ')});
  }
  try { await officeAddress(routeOptions()); }
  catch (error) {
   if(target.local||!validIapfKey(secrets.get('iapfCommKey')))throw error;
   await iapfArchiveAddress(routeOptions().trustedNetworks);
  }
  try{
   await dataCentral.authenticated();await dataCentral.refreshAccess();
   networkQueue.set('consoleAttendanceAllowed',dataCentral.attendanceAllowed!==false);
  }catch(error){
   if(error.auth||error.configuration||!networkQueue.get('config'))throw error;
   dataCentral.attendanceAllowed=networkQueue.get('consoleAttendanceAllowed')===true;
   events.event('CENTRAL_UNREACHABLE',{state:'watch',label:'Using the last verified device register while the central API is unavailable'});
  }
  if(network.running&&(network.readAt===Infinity||network.uploadAt===Infinity))await network.stop();
  await network.start();
  if(dataCentral.attendanceAllowed!==false)await runner.start();
  else if(runner.running)await runner.stop();
  else tell('Attendance remains paused: permission is required. Network Monitor continues.');
 };
 let serviceWait='';
 function ensureCollection(){
  if(!stopping&&!draining&&!actionBusy&&!updateBusy&&!control.busy&&(dataCentral.machine||!secrets.get('pendingCredential'))&&(dataCentral.machine||secrets.get('login')||central.token))officeStore?.start();
  if(stopping||draining||actionBusy||updateBusy||control.busy||(!dataCentral.machine&&secrets.get('pendingCredential'))||(!dataCentral.machine&&!secrets.get('login'))||
    (network.running&&network.readAt!==Infinity&&network.uploadAt!==Infinity&&runner.running===(dataCentral.attendanceAllowed!==false)))return;
  if(ensureCollection.pending)return;
  ensureCollection.pending=true;
  startupWork=start().then(()=>{
   serviceWait='';events.event('COLLECTION_STARTED',{label:'Collection started automatically'});
  }).catch(error=>{
   const label=error.route||error.networkRead?'Waiting for the saved office LAN':error.auth?'Waiting for the configured sign-in':'Waiting for office LAN or central API';
   if(label!==serviceWait){serviceWait=label;events.event('COLLECTION_WAITING',{state:'watch',label});}
  }).finally(()=>{ensureCollection.pending=false;});
 }
 const paused=()=>{if(runner.running||network.running)throw new ConsoleMessage('Change this setting while collection is offline.');};
 async function action(message){
  if(stopping)return;
  if(message.action==='status'){status(true);return;}
  if(control.busy||control.restarting||updateBusy||draining)throw new ConsoleMessage('Wait for the active control or update operation to finish.');
  if(message.action==='login'){
   if(secrets.get('login')){
    events.event('UNTRUSTED_REQUEST',{state:'watch',label:'Local sign-in replacement refused'});
    throw new ConsoleMessage('Change the stored sign-in through TCF Connect IT control.');
   }
   paused();try{await central.login(message.username,message.password,true);queue.set('provisioned',true);tell('Sign-in verified and protected in this Windows profile.');}finally{message.password='';}
  }else if(message.action==='hpe'){
   await network.stop();
   try{await hpe.connect(message.username,message.password,message.otp??'');tell('HPE sign-in saved.');}finally{message.password='';message.otp='';}
  }else if(message.action==='restart-password'){
   if(typeof message.password!=='string'||!message.password)throw new ConsoleMessage('Enter a restart password.');
   paused();if(control.busy||control.restarting||draining)throw Error('Wait for the current control request to finish before changing the restart password.');
   control.paused=true;try{
    const verifier=await passwordVerifier(message.password);
    networkQueue.set('controlRestart',null);
    secrets.setMany({restartVerifier:verifier,restartKeys:restartKeys()});
    networkQueue.set('restartAttempts',[]);control.enrolled=false;
    tell('Restart password saved. Authorized IT can enter it in TCF Connect Network Monitor.');
   }finally{message.password='';control.paused=false;}
  }else if(message.action==='from-date'){
   paused();if(!/^\d{4}-\d{2}-\d{2}$/.test(message.value??'')||!Number.isFinite(Date.parse(message.value))||new Date(message.value).toISOString().slice(0,10)!==message.value||message.value<'2000-01-01'||message.value>bangkokToday())throw new ConsoleMessage('Use a valid YYYY-MM-DD date.');
   queue.set('fromDate',message.value);queue.set('caughtUpAt',null);
  }else if(message.action==='scanner-key'){
   paused();try{if(!/^\d{1,10}$/.test(message.value??'')||Number(message.value)>4294967295)throw new ConsoleMessage('Invalid scanner key.');secrets.set('commKey',Number(message.value));}finally{message.value='';}
  }else if(message.action==='quit'){await stop({fromAction:true,reason:'local operator'});process.exit(0);}
  else {events.event('UNTRUSTED_REQUEST',{state:'watch',label:'Unsupported local request refused'});throw new ConsoleMessage('Unknown console command. Collection starts automatically.');}
  status(true);
 }
 input.on('line',line=>{
  let message;try{message=JSON.parse(line);if(typeof message?.action!=='string'||(line.length>10000&&message.action!=='restart-password'))throw Error();}catch{if(!stopping)events.event('UNTRUSTED_REQUEST',{state:'watch',label:'Invalid local pipe request refused'});return;}
  if(message.action==='restart-armed'&&message.commandId===armPending?.id){armPending.resolve();return;}
  actionWork=actionWork.then(async()=>{actionBusy=true;try{await action(message);}finally{actionBusy=false;message.password='';message.otp='';message.value='';}}).catch(error=>tell(error instanceof ConsoleMessage?error.message:'The operation did not finish. Check sign-in, permissions and office LAN; existing queue retained.'));
 });
 input.on('close',()=>{if(!stopping)void stop().then(()=>process.exit(0));});
 process.on('SIGINT',()=>void stop().then(()=>process.exit(0)));
 process.on('SIGTERM',()=>void stop().then(()=>process.exit(0)));
 emit('ready',{generation,pid:process.pid,profile:root});status(true);
 if(dataCentral.machine)scheduleReceiverRefresh();
 ensureCollection();
 const tickMachine=()=>{
  if(!dataCentral.machine||stopping||draining||machineBusy)return;
  machineBusy=true;
  machineWork=(async()=>{
   if(stopping)return;
   let configError=null;
   try{await provisionLan({central:dataCentral,secrets});}catch{configError='LAN configuration has not been received; existing settings retained.';}
   const configuration={revision:secrets.get('lanRevision')??null,error:configError};
   await dataCentral.call('/state',machineState({version,hostname:os.hostname(),interfaces:os.networkInterfaces(),office:officeStore?.status(),
    attendance:runner.status(),network:network.status(),archive:attendanceArchive.counts(),configuration}),'');
  })().catch(()=>{}).finally(()=>{machineBusy=false;});
 };
 tickMachine();
 if(stopping)await stopWork;
 else {
 statusTimer=setInterval(()=>status(),10000);
 machineTimer=setInterval(tickMachine,30000);
 autoTimer=setInterval(ensureCollection,15000);
 const tickControl=()=>{if(!stopping&&!actionBusy&&!control.busy&&!ensureCollection.pending&&(secrets.get('login')||central.token))controlWork=control.tick(!draining);};
 controlTimer=setInterval(tickControl,10000);
 // Local per-user installer handoff only; no network listener or remote OS command.
 updateTimer=setInterval(async()=>{
  if(updateBusy||stopping||control.busy||control.restarting||draining||actionBusy)return;
  let request;try{request=JSON.parse(readFileSync(join(root,'console-update-request.json'),'utf8').replace(/^\uFEFF/,''));}catch{return;}
  if(request.operation!=='prepare-update'||request.installRoot!==installRoot||!/^\w[\w-]{35}$/.test(request.id??'')||Date.parse(request.expiresAt)<=Date.now()||Date.parse(request.expiresAt)>Date.now()+60000)return;
  updateBusy=true;
  try{
   await stopForRestart({expiresAt:request.expiresAt,localUpdate:true});
   atomicWrite(join(root,'console-update-ack.json'),JSON.stringify({id:request.id,stopped:true,generation,pid:process.pid}));
   input.close();process.exit(0);
  }catch{atomicWrite(join(root,'console-update-ack.json'),JSON.stringify({id:request.id,stopped:false}));}
  finally{updateBusy=false;}
 },1000);
 if(secrets.get('login')||central.token)tickControl();
 }
}catch{
 tell('Data Service could not start. Existing profile and queues were preserved. Check Windows account, destination binding and installer migration.');
 await stop();process.exitCode=1;input.close();
}

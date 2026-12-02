import { snapshot,LiveScanner } from './scanner.mjs';
import {officeAddress} from './office-lan.mjs';
export const bangkokToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export class Runner {
 constructor({queue,central,secret,events,archive,iapf,changed=()=>{},reader=snapshot,live=(o,f)=>new LiveScanner(o,f),address=officeAddress}){
  Object.assign(this,{queue,central,secret,events,archive,iapf,changed,reader,live,address});this.running=false;this.readerState='Stopped';this.uploadState='Not connected';this.readerError=null;this.uploadError=null;this.jobs=new Set();this.generation=0;this.nextHeartbeat=0;
 }
 status(){return {running:this.running,permissionDenied:this.central.attendanceAllowed===false,reader:this.readerState,upload:this.uploadState,readerError:this.readerError,uploadError:this.uploadError,readVerifiedAt:this.readVerifiedAt??0,uploadVerifiedAt:this.uploadVerifiedAt??0,lastScan:this.queue.get('lastScan'),caughtUpAt:this.queue.get('caughtUpAt'),archive:this.archive?.counts(),iapfArchiveState:this.iapfArchiveState,...this.queue.stats()};}
 emit(){this.changed(this.status());}
 async start({immediate=true}={}){
  if(this.running)return;
  if(this.central.attendanceAllowed===false)throw Object.assign(new Error('Attendance permission is unavailable. Network Monitor can continue; queued scans are retained.'),{configuration:true,attendancePermission:true});
  if(!this.queue.get('provisioned')){await this.central.authenticated();await this.central.capabilities();this.queue.set('provisioned',true);}
  this.options={host:'192.168.1.163',port:4370,commKey:this.secret('commKey')??0};
  this.running=true;this.generation++;this.controller=new AbortController();this.nextRead=0;this.nextIapfRead=0;this.nextUpload=0;this.nextHeartbeat=0;this.readDelay=15000;this.uploadDelay=5000;
  this.timer=setInterval(()=>this.tick(),1000);if(immediate)this.tick();this.emit();
 }
 async refresh(){
  this.refreshing=true;
  try{await this.stop();this.readVerifiedAt=0;this.uploadVerifiedAt=0;await this.start({immediate:false});await this.read();for(let n=0;n<100;n++){await this.upload();if(this.uploadError||!this.queue.stats().pending)break;}}
  catch(e){this.uploadState=e.attendancePermission?'Permission required':'Sign-in required';this.uploadError=e.message;if(e.attendancePermission)this.pauseAttendance(e.message);}
  finally{this.refreshing=false;this.emit();}
 }
 async stop(){
  this.running=false;this.generation++;clearInterval(this.timer);this.controller?.abort();this.connection?.close();this.connection=null;
  await Promise.allSettled([...this.jobs]);this.readerState='Stopped';this.uploadState='Stopped';this.emit();
 }
 pauseAttendance(message){
  this.running=false;this.generation++;clearInterval(this.timer);this.controller?.abort();this.connection?.close();this.connection=null;
  this.readerState='Permission required';this.uploadState='Permission required';this.readerError=message;this.uploadError=message;this.nextRead=Infinity;this.nextUpload=Infinity;
 }
 launch(kind,fn){if(this[kind])return;this[kind]=true;const job=fn().finally(()=>{this[kind]=false;this.jobs.delete(job);this.emit();});this.jobs.add(job);}
 tick(){
  if(!this.running||this.refreshing)return;const now=Date.now();
  if(now>=this.nextRead)this.launch('reading',()=>this.read());
  if(this.iapf&&this.central.attendanceAllowed===true&&now>=this.nextIapfRead)this.launch('readingIapf',()=>this.readIapf());
  if(now>=this.nextUpload)this.launch('uploading',()=>this.upload());
 }
 accept(rows,readAt){
  this.archive?.save('tcf',rows,readAt?{readAt}:undefined);
  const since=this.queue.get('fromDate')+'T00:00:00+07:00';const selected=this.central.machine?rows:rows.filter(r=>Date.parse(r.recordTime)>=Date.parse(since));
  const added=this.queue.enqueue(selected);
  if(added)this.events?.event?.('ATTENDANCE_RECEIVED',{category:'FINGER_SCANNER',source:'attendance',label:'TCF Attendance',state:'normal',detail:`${added} new record(s)`});
  // A full history can contain tens of thousands of ordered rows. Persist the
  // maximum once: per-row FULL-sync commits otherwise starve heartbeats and
  // the automatic patch receiver for minutes on an office hard disk.
  const previous=this.queue.get('lastScan');let latest=previous;
  for(const r of selected){const at=new Date(r.recordTime).toISOString();if(!latest||at>latest)latest=at;}
  if(latest!==previous)this.queue.set('lastScan',latest);
  this.emit();
  // Wake the uploader on a live scan; keep failure backoff/auth pauses intact.
  if(selected.length&&this.running&&!this.uploadError){this.nextUpload=0;this.tick();}
 }
 async readIapf(){
  const generation=this.generation;
  const signal=this.controller.signal;
  this.nextIapfRead=Date.now()+600000;
  try {
   const rows=await this.iapf(signal);
   if(signal.aborted||!this.running||generation!==this.generation||this.central.attendanceAllowed!==true)return;
   const added=this.archive.save('iapf',rows);
   this.iapfArchiveState='Stored locally';
   if(added)this.events?.event?.('ATTENDANCE_RECEIVED',{category:'FINGER_SCANNER',source:'attendance',label:'IAPF Attendance',state:'normal',detail:`${added} new local record(s)`});
  } catch(error) {
   if(!signal.aborted&&this.running&&generation===this.generation)this.iapfArchiveState=error.message;
  }
 }
 async read(){
  const generation=this.generation;
  try{
   const source=await this.address();
   if(this.options.localAddress&&source!==this.options.localAddress){this.connection?.close();this.connection=null;}
   this.options.localAddress=source;
   if(!this.connection||this.connection.error||Date.now()-Date.parse(this.queue.get('caughtUpAt')??0)>600000){
    this.connection?.close();this.connection=null;this.readerState='Catching up';this.emit();
    const rows=await this.reader(this.options,this.controller.signal);
    if(!this.running||generation!==this.generation)return;
    this.accept(rows,new Date().toISOString());this.queue.set('caughtUpAt',new Date().toISOString());
    this.connection=this.live(this.options,row=>{try{this.accept([row]);}catch(e){this.connection?.fail(e);throw e;}});
    await this.connection.open();
   }else await this.connection.probe();
   if(!this.running||generation!==this.generation){this.connection?.close();return;}
   this.readVerifiedAt=Date.now();this.readerState='Listening';this.readerError=null;this.readDelay=15000;this.nextRead=Date.now()+30000;
   this.events?.observe('attendance-tcf',{category:'FINGER_SCANNER',label:'TCF Attendance',state:'normal',detail:'Scanner responding'});
  }catch(e){
   this.connection?.close();this.connection=null;
   if(!this.running)return;
   const auth=e.auth||/communication key|commKey|CMD_ACK_UNAUTH/i.test(e.message);
   this.readerState=auth?'Key required':e.route?'Waiting for office LAN':'Reconnecting';this.readerError=auth?'Communication key rejected. Correct the key and restart.':e.message;
   this.events?.observe('attendance-tcf',{category:'FINGER_SCANNER',label:'TCF Attendance',state:e.route?'watch':'alert',detail:this.readerState},false);
   this.nextRead=auth?Infinity:Date.now()+(e.route||e.networkRead?15000:this.readDelay);if(!e.route&&!e.networkRead)this.readDelay=Math.min(300000,this.readDelay*2);
  }
 }
 async upload(){
  try{
   await this.central.authenticated();if(!this.running)return;
   const batch=this.queue.batch();
   if(batch){this.uploadState='Sending';this.emit();const receipt=await this.central.call('/batches',batch);this.queue.acknowledge(receipt);this.events?.upload('FINGER_SCANNER',batch.batchId,receipt.received);}
   if(!this.running)return;
   if(Date.now()>=this.nextHeartbeat){
    const stats=this.queue.stats();await this.central.call('/heartbeat',{collectorId:this.queue.get('collectorId'),observedAt:new Date().toISOString(),caughtUpAt:this.queue.get('caughtUpAt'),pending:stats.pending,ready:!!this.connection&&!this.connection.error&&Date.now()-this.connection.lastProbe<60000});
    this.nextHeartbeat=Date.now()+30000;
   }
   this.uploadVerifiedAt=Date.now();this.uploadError=null;this.uploadState='Connected';this.uploadDelay=5000;this.nextUpload=Date.now()+(this.queue.stats().pending?1000:5000);
  }catch(e){
   if(e.attendancePermission)this.pauseAttendance(e.message);
   this.uploadState=e.auth?'Sign-in required':e.configuration?'Setup required':'Waiting to retry';this.uploadError=e.message;
   this.nextUpload=e.auth||e.configuration?Infinity:Date.now()+this.uploadDelay;this.uploadDelay=Math.min(300000,this.uploadDelay*2);
  }
 }
}

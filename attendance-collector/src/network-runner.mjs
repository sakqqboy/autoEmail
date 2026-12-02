import {randomUUID} from 'node:crypto';
export class NetworkRunner {
 constructor({queue,central,collect,measureInternet,events,changed=()=>{},now=()=>Date.now()}){Object.assign(this,{queue,central,collect,measureInternet,events,changed,now});this.running=false;this.readAt=0;this.uploadAt=0;this.internetAt=0;this.error=null;this.uploadError=null;this.jobs=new Set();}
 status(){return {running:this.running,...this.queue.stats(),internet:this.internetState??null,configVerifiedAt:this.configVerifiedAt??0,readVerifiedAt:this.readVerifiedAt??0,uploadVerifiedAt:this.uploadVerifiedAt??0,lastReadAt:this.queue.get('lastReadAt'),coverage:this.queue.get('coverage'),config:this.queue.get('config'),snapshot:this.queue.get('snapshot'),error:this.error,uploadError:this.uploadError};}
 emit(){this.changed(this.status());}
 async start({immediate=true}={}){if(this.running)return;this.running=true;this.readAt=0;this.uploadAt=0;this.timer=setInterval(()=>this.tick(),1000);if(immediate)this.tick();this.emit();}
 async refresh(){this.refreshing=true;try{await this.stop();this.configVerifiedAt=0;this.readVerifiedAt=0;this.uploadVerifiedAt=0;await this.start({immediate:false});await this.read();await this.readInternet();await this.upload();}finally{this.refreshing=false;this.emit();}}
 async stop(){this.running=false;clearInterval(this.timer);await Promise.allSettled([...this.jobs]);this.emit();}
 tick(){
  if(!this.running||this.refreshing)return;
  for(const [key,fn,due] of [['reading','read','readAt'],['uploading','upload','uploadAt'],['sampling','readInternet','internetAt']]){
   if(this[key]||this.now()<this[due])continue;
   this[key]=true;
   const work=this[fn]().catch(e=>{this.uploadError=e.message;}).finally(()=>{this[key]=false;this.jobs.delete(work);this.emit();});
   this.jobs.add(work);
  }
 }
 async readInternet(){
  this.internetAt=this.now()+5000;
  if(!this.measureInternet || this.readAt===Infinity || this.uploadAt===Infinity ||
     this.queue.get('config')?.internetMeasurement!=='office-lan')return;
  try {
   const reading=await this.measureInternet();
   if(!this.running || this.readAt===Infinity)return;
   this.internetState=reading?{ip:reading.ip,...reading.samples[0]}:{waiting:true};
   if(!reading)return;
   this.queue.enqueue({id:randomUUID(),observedAt:new Date(this.now()).toISOString(),devices:[],internet:reading});
   this.events?.internet(reading);
   if(!this.uploadError)this.uploadAt=0;
  } catch {
   // An unverified route is a gap. It is not evidence of an Internet outage.
   this.internetState={waiting:true};
   this.internetAt=this.now()+10000;
  }
 }
 async read(){this.readAt=this.now()+60000;
  let config=this.queue.get('config');
  try{await this.central.authenticated();const fresh=await this.central.network('');if(fresh.protocol!==1||fresh.maxBatch!==10)throw Object.assign(new Error('Unsupported network collector API.'),{configuration:true});config=fresh;this.queue.set('config',fresh);this.configVerifiedAt=this.now();}catch(e){this.uploadError=e.message;if(e.auth||e.configuration){this.readAt=Infinity;return;}}
  if(!config){this.error='Waiting for the first central device register.';return;}
  // Publish the enabled register before I/O, including devices that cannot be read.
  this.events?.register?.(config);
  try{const result=await this.collect(config);const snapshot={id:randomUUID(),observedAt:new Date(this.now()).toISOString(),...result.snapshot};this.queue.enqueue(snapshot);this.queue.set('snapshot',snapshot);this.queue.set('lastReadAt',snapshot.observedAt);this.readVerifiedAt=this.now();this.queue.set('coverage',result.coverage??null);this.error=result.error??null;this.uploadAt=0;
   this.events?.network(snapshot,config);
   if(result.snapshot.discovery){config={...config,discovery:null};this.queue.set('config',config);}
  }catch(e){this.error=e.message;}
 }
 async upload(){this.uploadAt=this.now()+30000;
  try{await this.central.authenticated();
   // Bound catch-up work; each immutable batch is committed before acknowledging locally.
   for(let n=0;n<20&&this.running;n++){const p=this.queue.batch();if(!p)break;this.queue.acknowledge(await this.central.network('/batches',p));this.events?.upload('SYSTEM',p.batchId,p.snapshots.length);}
   await this.central.network('/heartbeat',{collectorId:this.queue.get('collectorId'),observedAt:new Date(this.now()).toISOString(),pending:this.queue.stats().pending,error:this.error?.slice(0,200)??null});
   this.uploadVerifiedAt=this.now();this.uploadError=null;
  }catch(e){this.uploadError=e.message;if(e.auth||e.configuration)this.uploadAt=Infinity;}
 }
}

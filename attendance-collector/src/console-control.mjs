import {verifyControl} from './restart-password.mjs';
/** Two fixed commands. Neither executes a supplied program or opens an inbound port. */
export class ConsoleControl {
 constructor({central,queue,secrets,generation,hostname,version,arm,stop,exit,events,now=Date.now}){Object.assign(this,{central,queue,secrets,generation,hostname,version,arm,stop,exit,events,now});this.busy=false;this.enrolled=false;this.error=null;}
 async request(path,body,token){
  if(!token)await this.central.authenticated();
  const response=await this.central.request(this.central.base+'/network-monitor-control'+path,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(token??this.central.token),'X-Collector-Control-Key':this.secrets.get('controlKey')},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const payload=await response.json().catch(()=>null);
  if(response.status===400||response.status===403)this.events?.event('UNTRUSTED_REQUEST',{state:'watch',label:'Collector control request refused by the API'});
  if(response.status===404){this.retryAfter=this.now()+300000;throw Error('Control API 0.2.43 / schema 59 is not installed; retrying in five minutes. Collection is unaffected.');}
  if(response.status===401){if(!token){this.central.expireSession?.();this.central.token=null;}throw Object.assign(Error('Control sign-in expired. Collection queue retained.'),{status:401});}
  if(!response.ok||payload?.success!==true)throw Object.assign(Error(payload?.error?.message??'Collector control is unavailable.'),{status:response.status});
  return payload.data;
 }
 async finishCredentials(pending){
  const ids={collectorId:pending.collectorId,commandId:pending.id,generation:pending.generation};
  if(pending.phase==='prepared'){
   if(Date.parse(pending.expiresAt)<=this.now()){this.secrets.set('pendingCredential',null);return;}
   const accepted=await this.request('/accept',ids);
   if(accepted.id!==pending.id||accepted.kind!=='credentials'||accepted.state!=='accepted'||accepted.expectedGeneration!==pending.generation)throw Error('Credential approval could not be verified.');
   pending={...pending,phase:'accepted'};
   this.secrets.setMany({pendingCredential:pending,login:pending.login,session:null});
  }
  try{
   const result=await this.request('/credential-complete',ids,pending.token);
   if(result.id!==pending.id||result.kind!=='credentials'||result.state!=='completed'||result.expectedGeneration!==pending.generation)throw Error('Credential update could not be confirmed.');
   this.secrets.set('pendingCredential',null);
   this.central.token=pending.token;
   this.central.attendanceAllowed=pending.attendanceAllowed;
   this.central.renewAfter=0;
   this.enrolled=false;
   this.events?.event('CREDENTIAL_CHANGE_CONFIRMED',{label:'TCF Connect credential change applied'});
  }catch(error){
   if(error.status===409&&Date.parse(pending.expiresAt)<=this.now()){
    this.secrets.setMany({pendingCredential:null,login:pending.previous,session:null});
    this.central.token=null;
    this.central.renewAfter=0;
    this.events?.event('CREDENTIAL_CHANGE_EXPIRED',{state:'watch',label:'Previous sign-in retained'});
   }else if(error.status===401 && this.now()>=(this.credentialTokenRetry??0)){
    this.credentialTokenRetry=this.now()+300000;
    const candidate=await this.central.verifyIdentity(pending.login.username,pending.login.password);
    this.secrets.set('pendingCredential',{...pending,token:candidate.token,attendanceAllowed:candidate.attendanceAllowed??false});
   }
   throw error;
  }
 }
 async tick(ready){
  if(this.busy||this.restarting||this.paused||this.now()<(this.retryAfter??0))return;this.busy=true;
  try{
   const collectorId=this.queue.get('collectorId'),pending=this.queue.get('controlRestart');
   const pendingCredential=this.secrets.get('pendingCredential');
   if(pendingCredential){await this.finishCredentials(pendingCredential);return;}
   if(!this.secrets.get('restartVerifier')||!this.secrets.get('restartKeys')){this.error='Configure the separate restart password during installation.';return;}
   if(!this.enrolled){await this.request('/enroll',{collectorId,hostname:this.hostname,version:this.version,generation:this.generation,restartPublicKey:this.secrets.get('restartKeys').publicKey});this.enrolled=true;}
   const response=await this.request('/heartbeat',{collectorId,generation:this.generation,version:this.version,ready,completedCommandId:pending?.phase==='accepted'&&pending.generation!==this.generation?pending.id:null});
   this.error=null;
   const command=response.command;
   if(!command||!ready)return;
   if(command.collectorId!==collectorId||command.expectedGeneration!==this.generation||!['queued','accepted'].includes(command.state)||!Number.isFinite(Date.parse(command.expiresAt))||Date.parse(command.expiresAt)<=this.now()+5000||!['restart','credentials'].includes(command.kind??'restart')){
    this.events?.event('UNTRUSTED_REQUEST',{state:'watch',label:'Control request ignored: invalid action, target, generation or deadline'});
    return;
   }
   if(command.kind==='credentials'){
    const login=await verifyControl({command,secrets:this.secrets,queue:this.queue,now:this.now()});
    let candidate;
    if(login)try{candidate=await this.central.verifyIdentity(login.username,login.password);}catch{ /* keep the previous login */ }
    if(!candidate){
     await this.request('/reject',{collectorId,commandId:command.id,generation:this.generation});
     this.events?.event('CREDENTIAL_CHANGE_REJECTED',{state:'watch',label:'Credential change rejected; previous sign-in retained'});
     return;
    }
    const change={id:command.id,collectorId,generation:this.generation,expiresAt:command.expiresAt,phase:'prepared',previous:this.secrets.get('login'),login,token:candidate.token,attendanceAllowed:candidate.attendanceAllowed??false};
    this.secrets.set('pendingCredential',change);
    await this.finishCredentials(change);
    return;
   }
   if(pending?.id===command.id&&pending.phase==='accepted')return;
   if(pending?.id!==command.id||pending.phase!=='verified'){
    if(!await verifyControl({command,secrets:this.secrets,queue:this.queue,now:this.now()})){
     await this.request('/reject',{collectorId,commandId:command.id,generation:this.generation});
     this.events?.event('RESTART_REJECTED',{state:'watch',label:'Restart password rejected or rate limited'});
     this.error='Restart password was rejected or rate-limited. Data Service kept running.';return;
    }
    this.queue.set('controlRestart',{id:command.id,generation:this.generation,expiresAt:command.expiresAt,phase:'verified'});
   }
   await this.arm(command.id); // parent confirms it is running and prepared to relaunch
   if(Date.parse(command.expiresAt)<=this.now()+5000)throw Error('Restart expired before supervisor confirmation.');
   const accepted=await this.request('/accept',{collectorId,commandId:command.id,generation:this.generation});
   if(accepted.id!==command.id||accepted.state!=='accepted'||accepted.expectedGeneration!==this.generation||Date.parse(accepted.expiresAt)<=this.now()+3000)throw Error('Restart acknowledgement was not valid.');
   this.queue.set('controlRestart',{id:command.id,generation:this.generation,expiresAt:command.expiresAt,phase:'accepted'});
   this.events?.event('RESTART_ACCEPTED',{label:'TCF Connect requested a Data Service restart',detail:command.id});
   this.restarting=true;
   await this.stop(command); // drain must finish before expiry; never force-kill a worker
   await this.exit(75);
  }catch(e){this.error=e.message;this.restarting=false;}finally{this.busy=false;}
 }
}

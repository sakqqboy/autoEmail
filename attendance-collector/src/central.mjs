import {validateApi,LOGIN_URL,CENTRAL_API as BASE} from './target.mjs';
export class Central {
 constructor({loadSecret,saveSecret,request=fetch,base=BASE,loginUrl='https://tcgworkspace.com/api/auth/login',test=false,version='1.5.2',preserveLogin=false,events}){
  if(!test){base=validateApi(base);if(loginUrl!==LOGIN_URL)throw new Error('Unexpected sign-in URL.');}
  if(test&&![base,loginUrl].every(u=>new URL(u).hostname==='127.0.0.1'))throw new Error('Tests require loopback servers.');
  Object.assign(this,{loadSecret,saveSecret,request,base,loginUrl,version,test,preserveLogin,events});this.token=null;this.renewAfter=0;
  const session=loadSecret('session');
  if(session?.apiUrl===base){
   if(Date.parse(session.expiresAt)>Date.now())this.token=session.token;
   else if(preserveLogin){
    saveSecret('session',null);
    events?.event('SESSION_EXPIRED',{state:'watch',label:'Saved session expired; automatic sign-in will retry'});
   }
  }
 }
 async login(username,password,remember){
  if(!username?.trim()||!password)throw new Error('Enter your TCG Workspace username and password.');
  const response=await this.request(this.loginUrl,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:username.trim(),password}),signal:AbortSignal.timeout(20000)});
  const payload=await response.json();
  if(response.status===429||response.status>=500)throw new Error('TCG sign-in service is temporarily unavailable. Pending records are retained.');
  if(!response.ok||payload.needs_setup||payload.must_change||typeof payload.token!=='string'){
   if(!this.preserveLogin&&(response.status===401||response.status===403||payload.needs_setup||payload.must_change))this.saveSecret('login',null);
   this.events?.event('LOGIN_REJECTED',{state:'watch',label:'Stored sign-in rejected'});
   throw Object.assign(new Error('TCG sign-in was not accepted. Complete password setup/MFA in TCG if required.'),{auth:true});
  }
  this.token=payload.token;
  try{await this.refreshAccess();}catch(e){this.token=null;throw e;}
  if(remember||!this.preserveLogin)this.saveSecret('login',remember?{username:username.trim(),password}:null);
 }
 async authenticated(){
  if(this.token)return;
  if(this.renewing)return this.renewing;
  if(Date.now()<this.renewAfter)throw new Error('Waiting before the next sign-in attempt.');
  const saved=this.loadSecret('login');if(!saved)throw Object.assign(new Error('Sign in with an IT account permitted to operate Network Monitor or Attendance.'),{auth:true});
  if(!this.renewing){this.renewAfter=Date.now()+300000;this.renewing=this.login(saved.username,saved.password,!this.preserveLogin).then(()=>{
   this.events?.event('LOGIN_RENEWED',{label:'Automatic sign-in verified'});
  }).finally(()=>{this.renewing=null;});}
  await this.renewing;
 }
 async network(path,body){return this.call(path,body,'/network-monitor/office-collector');}
 async stored(path){
  if(!['/scanner-attendance/settings','/workspace/directory/employees','/workspace/directory/summary'].includes(path))throw Error('Unsupported local database source.');
  await this.authenticated();
  return this.call('',undefined,path);
 }
 async vpnProvisioning(){
  await this.authenticated();
  const value=await this.call('',{},'/profile-vpn/provisioning');
  if(![value.credential,value.psk].every(v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[\r\n\0]/.test(v)))throw new Error('VPN setup credentials are unavailable. Contact IT.');
  return value;
 }
 async call(path,body,prefix='/scanner-attendance/collector'){
  const token=this.token;
  if(!token)throw Object.assign(new Error('Sign in first.'),{auth:true});
  const response=await this.request(this.base+prefix+path,{method:body?'POST':'GET',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,'X-Collector-Version':this.version},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
  if(response.status===401){if(this.token===token)this.expireSession();throw Object.assign(new Error('Sign-in expired. Saved sign-in will be renewed automatically.'),{expired:true});}
  if(response.status===403&&prefix==='/network-monitor/office-collector')throw Object.assign(new Error('IT Full Network Monitor permission is required. Network collection is paused.'),{configuration:true});
  if(response.status===403&&prefix==='/scanner-attendance/collector'){this.attendanceAllowed=false;throw Object.assign(new Error('Attendance collection is paused: this account needs IT Full Time Attendance permission. The existing queue is retained.'),{configuration:true,attendancePermission:true});}
  if(response.status===403)throw Object.assign(new Error('This operation is not permitted for the signed-in account.'),{configuration:true});
  if(response.status===404&&prefix==='/network-monitor/office-collector')throw Object.assign(new Error('Central API needs the network collector update (API 0.2.37 / schema 54). Pending snapshots are retained.'),{configuration:true});
  if(response.status===404)throw Object.assign(new Error('Central API has not installed the collector endpoint (API 0.2.35 / schema 51).'),{configuration:true});
  if(!response.ok)throw Object.assign(new Error('Central server returned HTTP '+response.status+'. Pending records are retained.'),{configuration:response.status>=400&&response.status<500&&response.status!==429});
  const json=await response.json();if(json.success!==true||!json.data)throw new Error('Invalid central response.');return json.data;
 }
 async capabilities(){const r=await this.call('');if(r.protocol!==1||r.terminalId!=='tcf'||r.deviceIp!=='192.168.1.163'||r.port!==4370||r.maxBatch!==500)throw new Error('Unsupported collector API configuration.');this.attendanceAllowed=true;return r;}
 async refreshAccess(){
  await this.authenticated();
  try{return await this.capabilities();}catch(e){if(!e.attendancePermission)throw e;}
  const network=await this.network('');
  if(network.protocol!==1||network.maxBatch!==10)throw Object.assign(new Error('Unsupported network collector API configuration.'),{configuration:true});
  return network;
 }
 expireSession(){
  if(this.token)this.events?.event('SESSION_EXPIRED',{state:'watch',label:'Session expired; automatic sign-in will retry'});
  this.token=null;
  if(this.preserveLogin&&this.loadSecret('session'))this.saveSecret('session',null);
 }
 async verifyIdentity(username,password){
  const candidate=new Central({loadSecret:()=>null,saveSecret:()=>{},request:this.request,base:this.base,loginUrl:this.loginUrl,test:this.test,version:this.version,preserveLogin:true});
  await candidate.login(username,password,false);
  const permission=await candidate.network('');
  if(permission.protocol!==1||permission.maxBatch!==10)throw Error('Network Monitor Full access is required.');
  return candidate;
 }
}


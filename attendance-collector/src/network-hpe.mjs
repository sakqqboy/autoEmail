import {loginHpe,refreshHpe,hpeRequest,hpePath,hpeDevice,HpeError} from './network-vendor.mjs';
const empty=()=>({connected:false,email:null,lastSyncAt:null,syncing:false,error:null,devices:[],uplinks:[]});
export class LocalHpe {
 constructor({load,save,request=fetch}){Object.assign(this,{load,save,request});this.paused=false;}
 async connect(email,password,otp=''){const tokens=await loginHpe(email,password,otp,this.request);this.save({email,password,...tokens});this.paused=false;}
 async snapshot(){let session=this.load();const previous=session?.snapshot??empty();
  if(!session)return {...previous,error:'Set the HPE account on this collector.'};
  if(this.paused||session.blocked)return {...previous,error:'HPE requires password or MFA verification on this collector.'};
  const list=body=>{if(!Array.isArray(body.elements)||body.elements.length>100||body.totalCount>body.elements.length)throw new HpeError('HPE returned a partial inventory.');return body.elements;};
  const read=async path=>{try{return await hpeRequest(session,path,'READ',this.request);}catch(e){if(e.status!==401)throw e;
   let next;try{next=await refreshHpe(session,this.request);}catch(f){if(f.status!==401||!session.password)throw f;try{next=await loginHpe(session.email,session.password,'',this.request);}catch(denied){if([400,401,403].includes(denied.status)){this.paused=true;session={...session,blocked:true};this.save(session);}throw denied;}}
   session={...session,...next};this.save(session);return hpeRequest(session,path,'READ',this.request);}};
  try{const devices=[],uplinks=[];for(const site of list(await read('/api/sites'))){for(const item of list(await read(hpePath(site.id)))){if(devices.length>=100)throw new Error('HPE inventory exceeds 100 devices.');const raw=await read(hpePath(site.id,item.id)),d=hpeDevice(site,raw);if(d)devices.push({...d,canRestart:false});}}
   const value={connected:true,email:session.email,lastSyncAt:new Date().toISOString(),syncing:false,error:null,devices,uplinks};this.save({...session,snapshot:value});return value;
  }catch(e){return {...previous,connected:!!session.accessToken,email:session.email,error:this.paused?'HPE requires password or MFA verification.':e instanceof HpeError?e.message:'HPE reading unavailable; last measurement retained.'};}
 }
}

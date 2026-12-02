import {randomUUID} from 'node:crypto';

export function vpnConsentText(profile){
 return profile.available?{
  title:'จำเป็นต้องเชื่อมต่อ TCF VPN',
  message:'ขณะนี้เครื่องไม่ได้เชื่อมต่อเครือข่ายออฟฟิศ หน้านี้จำเป็นต้องใช้ TCF VPN คุณยินยอมให้เชื่อมต่อหรือไม่',
  accept:'ยินยอมให้เชื่อมต่อ',
 }:{
  title:'จำเป็นต้องติดตั้ง TCF VPN',
  message:'หน้านี้จำเป็นต้องใช้งาน TCF VPN แต่เครื่องนี้ยังไม่ได้ติดตั้ง กดยอมรับเพื่อติดตั้งและเชื่อมต่อ TCF VPN',
  accept:'ยอมรับ ติดตั้งและเชื่อมต่อ',
 };
}

/** One approval covers one attempt. Timers can observe routes but cannot dial. */
export function createVpnConsent({readRoute,inspect,prompt,provision,connect,now=()=>Date.now()}){
 let pending;
 return {get busy(){return !!pending;},ensure(){
  if(pending)return pending;
  pending=(async()=>{
   if(await readRoute())return;
   const profile=await inspect();
   if(profile.officeLan)throw new Error('Office LAN detected. Remember this office LAN in Connections & settings; VPN is not needed.');
   if(!profile.online)throw new Error('Connect to the internet before requesting TCF VPN.');
   if(profile.connected)throw new Error('TCF VPN is connected but the office route is unavailable. Review Windows VPN routing.');
   if(profile.error)throw new Error(profile.error);
   const id=randomUUID(),answer=await prompt({id,...vpnConsentText(profile),needsUsername:profile.needsUsername,installed:profile.available});
   if(!answer?.accepted)throw new Error('ไม่ได้เปิด TCF VPN เนื่องจากผู้ใช้ไม่ยินยอม กด Refresh now เมื่อต้องการลองใหม่');
   const username=answer.username?.trim()||undefined;
   if((profile.needsUsername||username)&&!/^[\p{L}\p{N}_.@\\-]{1,256}$/u.test(username??''))throw new Error('กรุณาระบุชื่อผู้ใช้ TCF VPN ให้ถูกต้อง');
   // A laptop can move networks while the consent dialog is open.
   if(await readRoute())return;
   const fresh=await inspect();
   if(fresh.networkKey!==profile.networkKey||fresh.available!==profile.available||fresh.connected||fresh.officeLan||!fresh.online||fresh.error)throw new Error('เครือข่ายหรือโปรไฟล์ VPN เปลี่ยนไป กรุณากด Refresh now เพื่อตรวจสอบใหม่');
   const consent={id,accepted:true,issuedAt:new Date(now()).toISOString(),networkKey:fresh.networkKey,install:!fresh.available};
   const provisioning=username?await provision():undefined;
   const result=await connect({consent,username,provisioning});
   if(!result.ok)throw new Error(result.message||'TCF VPN could not connect. Click Refresh now to try again.');
   if(!await readRoute())throw new Error('TCF VPN connected but the office route is not ready. Review Windows VPN routing.');
  })().finally(()=>{pending=null;});
  return pending;
 }};
}

/** Replies are bound to the visible dialog; Escape, timeout and close decline. */
export function createConsentPrompt({show,hide,timeoutMs=90000}){
 let pending;
 return {
  ask(request){
   if(pending)throw new Error('A VPN approval is already waiting.');
   return new Promise(resolve=>{
    const finish=answer=>{clearTimeout(pending?.timer);pending=null;hide();resolve(answer);};
    pending={id:request.id,finish,timer:setTimeout(()=>finish({accepted:false}),timeoutMs)};
    show(request);
   });
  },
  answer(input){if(!pending||input?.id!==pending.id)throw new Error('This VPN approval has expired.');pending.finish({accepted:input.accepted===true,username:input.username});},
  cancel(){pending?.finish({accepted:false});}
 };
}

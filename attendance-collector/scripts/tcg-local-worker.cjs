// Read-only TCG metadata bridge. Credentials remain in this Windows process.
const {app,safeStorage}=require('electron');
const fs=require('node:fs');const path=require('node:path');
const root=path.resolve(__dirname,'../.local');
const source=path.join(process.env.APPDATA,'tcf-connect-local');
const profile=path.join(root,'tcg-reader-profile');
fs.mkdirSync(profile,{recursive:true});
if(fs.existsSync(path.join(source,'Local State')))fs.copyFileSync(path.join(source,'Local State'),path.join(profile,'Local State'));
app.setPath('userData',profile);app.disableHardwareAcceleration();
let session;
async function token(){
 if(!session){
  const stored=JSON.parse(fs.readFileSync(path.join(source,'settings.json'),'utf8'));
  const encrypted=stored.secrets?.['auth.session'];
  if(!encrypted)throw new Error('Sign in to TCF Connect Local to read missing TCG employees.');
  session=JSON.parse(safeStorage.decryptString(Buffer.from(encrypted,'base64')));
 }
 const claims=JSON.parse(Buffer.from(session.token.split('.')[1],'base64url').toString());
 if(Math.min(Date.parse(session.signedInAt)+12*3600000,Number(claims.exp||Infinity)*1000)>Date.now()+30000)return session.token;
 const saved=session.automatic;
 if(!saved?.password||!['https://tcgworkspace.com','https://tcgworkspace.com/'].includes(saved.endpoint)){session=null;throw new Error('Sign in to TCF Connect Local again; its saved session has expired.');}
 const response=await fetch('https://tcgworkspace.com/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({username:saved.employeeId,password:saved.password}),redirect:'error',signal:AbortSignal.timeout(15000)});
 const result=await response.json().catch(()=>null);
 if(!response.ok||!result?.token||result.needs_setup||result.must_change){session=null;throw new Error('TCG sign-in requires your attention in TCF Connect Local.');}
 session={...session,token:result.token,signedInAt:new Date().toISOString()};
 return session.token;
}
process.on('message',async message=>{
 if(message?.action!=='read')return;
 try{
  await app.whenReady();
  const configuration=JSON.parse(fs.readFileSync(path.join(root,'tcg-identity-index.json'),'utf8'));
  const bearer=await token();
  const {readMissingEmployees}=await import('../src/tcg-directory.mjs');
  const result=await readMissingEmployees({ids:message.ids,index:configuration.identities,allowRosterDiscovery:configuration.allowRosterDiscovery===true,token:bearer});
  // Cache only verified ID references so the next new scan avoids a list read.
  for(const row of result.rows){
   const device=String(row.deviceUserId??row.device_user_id??row.eid??'').normalize('NFKC').trim();
   if(device)configuration.identities[device]=[...new Set([...(configuration.identities[device]??[]),row.id])];
  }
  fs.writeFileSync(path.join(root,'tcg-identity-index.json'),JSON.stringify(configuration,null,2));
  process.send?.({id:message.id,ok:true,...result});
 }catch(error){session=null;process.send?.({id:message.id,ok:false,error:/^(TCG |Sign in to |Local )/.test(error.message)?error.message:'TCG Local saved sign-in could not be read. Open TCF Connect Local and sign in.'});}
});
process.on('disconnect',()=>app.exit(0));

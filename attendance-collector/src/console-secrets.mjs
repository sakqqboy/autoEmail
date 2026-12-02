import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,existsSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function atomicWrite(file,bytes){const temp=file+'.tmp';writeFileSync(temp,bytes,{mode:0o600,flush:true});renameSync(temp,file);}
export function windowsProtect(action,bytes){
 if(process.platform!=='win32')throw Error('Windows account secret protection is required.');
 const ps=join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
 try{return Buffer.from(execFileSync(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('../scripts/protect-secret.ps1',import.meta.url))],{
  input:JSON.stringify({action,data:bytes.toString('base64')}),encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:2*1024*1024}).trim(),'base64');}
 catch{throw Error('Saved secrets cannot be opened by this Windows account. Existing files were preserved.');}
}
export function openLegacy(bytes,root,protect=windowsProtect){
 if(bytes.subarray(0,3).toString()!=='v10')throw Error('Unsupported legacy secret format; original files were preserved.');
 const state=JSON.parse(readFileSync(join(root,'Local State'),'utf8'));
 const wrapped=Buffer.from(state.os_crypt?.encrypted_key??'','base64');
 if(wrapped.subarray(0,5).toString()!=='DPAPI')throw Error('Legacy Windows key is unavailable; original files were preserved.');
 const key=protect('unprotect',wrapped.subarray(5));
 try{const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(3,15));decipher.setAuthTag(bytes.subarray(-16));return Buffer.concat([decipher.update(bytes.subarray(15,-16)),decipher.final()]).toString('utf8');}
 finally{key.fill(0);}
}
export class ConsoleSecrets {
 constructor(root,protect=windowsProtect){
  mkdirSync(root,{recursive:true});this.root=root;this.file=join(root,'secrets.console.json');this.value={};
  const keyFile=join(root,'console-key.dpapi');
  if(existsSync(keyFile))this.key=protect('unprotect',readFileSync(keyFile));
  else{if(existsSync(this.file))throw Error('Console key is missing; encrypted records were preserved.');this.key=randomBytes(32);atomicWrite(keyFile,protect('protect',this.key));}
  if(this.key.length!==32)throw Error('Invalid console encryption key.');
  if(existsSync(this.file)){
   const value=JSON.parse(readFileSync(this.file,'utf8'));
   if(value.version!==1)throw Error('Unsupported console secret version.');
   const decipher=createDecipheriv('aes-256-gcm',this.key,Buffer.from(value.nonce,'base64'));decipher.setAuthTag(Buffer.from(value.tag,'base64'));
   this.value=JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data,'base64')),decipher.final()]).toString('utf8'));
  }else{
   const legacy=join(root,'secrets.bin');if(existsSync(legacy))this.value=JSON.parse(openLegacy(readFileSync(legacy),root,protect));
   const hpe=join(root,'hpe.provisioned.bin');if(!this.value.hpe&&existsSync(hpe))this.value.hpe=JSON.parse(openLegacy(readFileSync(hpe),root,protect));
   this.persist();
  }
 }
 get(key){return this.value[key];}
 setMany(values){const old=this.value;this.value={...old,...values};try{this.persist();}catch(e){this.value=old;throw e;}}
 set(key,value){const next={...this.value,[key]:value};if(JSON.stringify(next)===JSON.stringify(this.value))return;const old=this.value;this.value=next;try{this.persist();}catch(e){this.value=old;throw e;}}
 persist(){if(this.closed)throw Error('Secret store is closed.');const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,nonce),data=Buffer.concat([cipher.update(JSON.stringify(this.value),'utf8'),cipher.final()]);atomicWrite(this.file,JSON.stringify({version:1,nonce:nonce.toString('base64'),data:data.toString('base64'),tag:cipher.getAuthTag().toString('base64')}));}
 close(){this.closed=true;this.key.fill(0);this.value={};}
}

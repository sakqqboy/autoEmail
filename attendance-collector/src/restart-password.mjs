import {scrypt,randomBytes,timingSafeEqual,generateKeyPairSync,createCipheriv,createDecipheriv,publicEncrypt,privateDecrypt,constants,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt),cost={N:131072,r:8,p:1,maxmem:256*1024*1024};
const b64=value=>Buffer.from(value,'base64');
// Keep the legacy envelope for existing passwords. Longer input uses a fixed-size
// representation inside the same encrypted envelope and a distinct verifier version.
function wirePassword(password){
 return password.length>256?{password:createHash('sha256').update(password,'utf8').digest('hex'),passwordHashed:true}:{password};
}
export async function passwordVerifier(password){
 if(typeof password!=='string'||!password.length)throw Error('Enter a restart password.');
 const wire=wirePassword(password),salt=randomBytes(16),key=await derive(wire.password,salt,32,cost);
 try{return {version:wire.passwordHashed?2:1,kdf:'scrypt',N:cost.N,r:cost.r,p:cost.p,salt:salt.toString('base64'),hash:key.toString('base64')};}finally{key.fill(0);}
}
export async function matchesPassword(password,verifier){
 if(typeof password!=='string'||!password.length)return false;
 return matchesWirePassword(wirePassword(password),verifier);
}
async function matchesWirePassword({password,passwordHashed},verifier){
 if(!verifier||verifier.version!==(passwordHashed===true?2:1)||verifier.kdf!=='scrypt'||verifier.N!==cost.N||verifier.r!==cost.r||verifier.p!==cost.p)return false;
 const salt=b64(verifier.salt),expected=b64(verifier.hash);if(salt.length!==16||expected.length!==32)return false;
 const key=await derive(password,salt,32,cost);try{return timingSafeEqual(key,expected);}finally{key.fill(0);}
}
export function restartKeys(){return generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});}
/** Native future TCF sender contract / isolated fixtures. Never put a password in a queue. */
export function sealRestart(publicKey,{collectorId,commandId,expiresAt,password,kind,username,newPassword}){
 const key=randomBytes(32),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 try{const data=Buffer.concat([cipher.update(JSON.stringify({collectorId,commandId,expiresAt,...wirePassword(password),kind,username,newPassword}),'utf8'),cipher.final()]);return {key:publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key).toString('base64'),nonce:nonce.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};}finally{key.fill(0);}
}
function openControl(privateKey,envelope,command){
 if(!envelope||!['key','nonce','tag','data'].every(k=>typeof envelope[k]==='string'&&envelope[k].length<=8192))throw Error('Invalid encrypted confirmation.');
 const key=privateDecrypt({key:privateKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},b64(envelope.key));
 try{
  if(key.length!==32||b64(envelope.nonce).length!==12||b64(envelope.tag).length!==16)throw Error('Invalid encrypted confirmation.');
  const decipher=createDecipheriv('aes-256-gcm',key,b64(envelope.nonce));decipher.setAuthTag(b64(envelope.tag));
  const value=JSON.parse(Buffer.concat([decipher.update(b64(envelope.data)),decipher.final()]).toString('utf8'));
  if(value.collectorId!==command.collectorId||value.commandId!==command.id||Date.parse(value.expiresAt)!==Date.parse(command.expiresAt)||typeof value.password!=='string'||!value.password)throw Error('Confirmation identity does not match the request.');
  if(value.passwordHashed!==undefined&&(value.passwordHashed!==true||!/^[0-9a-f]{64}$/.test(value.password)))throw Error('Invalid restart confirmation.');
  if(command.kind==='credentials'&&(value.kind!=='credentials'||typeof value.username!=='string'||!value.username.trim()||value.username.length>128||typeof value.newPassword!=='string'||!value.newPassword.length||value.newPassword.length>512))throw Error('Invalid credential change.');
  if(command.kind!=='credentials'&&value.kind!==undefined&&value.kind!=='restart')throw Error('Incorrect command type.');
  return value;
 }finally{key.fill(0);}
}
export function openRestart(privateKey,envelope,command){return openControl(privateKey,envelope,command).password;}
export async function verifyControl({command,secrets,queue,now=Date.now()}){
 const history=(queue.get('restartAttempts')??[]).filter(at=>Number.isFinite(at)&&at>now-15*60000);
 if(history.length>=5||history.some(at=>at>now-10000))return null;
 queue.set('restartAttempts',[...history,now]);
 let value;
 try{
  value=openControl(secrets.get('restartKeys').privateKey,command.sealedPassword,command);
  if(!await matchesWirePassword(value,secrets.get('restartVerifier')))return null;
  return command.kind==='credentials'?{username:value.username.trim(),password:value.newPassword}:{};
 }catch{return null;}finally{if(value){value.password='';value.newPassword='';}}
}
export async function verifyRestart(input){return !!await verifyControl(input);}

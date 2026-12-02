import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {patchIdPattern,sha256,verifyPatch,verifyPatchBytes} from './patch-format.mjs';

const require=createRequire(import.meta.url);
const disk=require('original-fs').promises;
const [id,parentArg]=process.argv.slice(2);
const parent=Number(parentArg);
const exe=process.execPath;
const target=resolve(process.env.LOCALAPPDATA,'Programs','TCF Connect Data Service');
if(!patchIdPattern.test(id)||!Number.isSafeInteger(parent)||parent<=0||parent===process.pid||
   resolve(exe).toLowerCase()!==join(target,'TCF Connect Data Service.exe').toLowerCase())process.exit(1);

const resources=join(target,'resources');
const stateFile=join(resources,'office-patch-active.json');
const stage=join(resources,'.tcf-patch-'+id);
const archive=join(resources,'app.asar');
const candidate=join(stage,'candidate.asar');
const backup=join(stage,'previous.asar');
const ready=join(stage,'ready');
const env={...process.env};
delete env.ELECTRON_RUN_AS_NODE;

function alive(pid){
 try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}
}
async function waitForExit(pid,seconds){
 for(let i=0;i<seconds*4;i++){
  if(!alive(pid))return;
  await pause(250);
 }
 throw Error('Data Service did not exit.');
}
function launch(args=[]){
 const child=spawn(exe,args,{cwd:target,env,detached:true,stdio:'ignore',windowsHide:true});
 return new Promise((done,reject)=>{
  child.once('spawn',()=>{child.unref();done(child);});
  child.once('error',reject);
 });
}

let locked=false,exited=false,swapped=false,updated;
try{
 const signed=JSON.parse(await disk.readFile(join(stage,'manifest.json'),'utf8'));
 const patch=verifyPatch(signed,await disk.readFile(join(resources,'office-patch-public.pem'),'utf8'));
 if(patch.runtime!==process.versions.electron)throw Error('The patch requires another runtime.');
 verifyPatchBytes(await disk.readFile(candidate),patch);
 if(sha256(await disk.readFile(archive))!==patch.baseSha256)throw Error('The installed version does not match the patch.');
 await disk.writeFile(stateFile,JSON.stringify({id,pid:process.pid}),{flag:'wx'});
 locked=true;
 await disk.writeFile(join(stage,'armed'),'ready',{flag:'wx'});
 await waitForExit(parent,90);
 exited=true;
 await disk.copyFile(archive,backup);
 await disk.rename(candidate,archive);
 swapped=true;
 updated=await launch(['--office-patch='+id]);
 for(let i=0;i<180;i++){
  if(await disk.stat(ready).then(()=>true,()=>false))break;
  if(!alive(updated.pid)||i===179)throw Error('The patched Data Service did not start.');
  await pause(250);
 }
 await disk.unlink(backup).catch(()=>{});
 await disk.writeFile(join(resources,'office-patch-result.txt'),`Updated to ${patch.version}.`);
}catch{
 try{
  if(swapped){
   if(updated&&alive(updated.pid)){updated.kill();await waitForExit(updated.pid,10);}
   await disk.rename(backup,archive);
  }
  if(locked){
   await disk.writeFile(join(resources,'office-patch-result.txt'),'Update failed. The previous version was kept.').catch(()=>{});
   await disk.unlink(stateFile);
   locked=false;
  }
  if(exited)await launch();
 }catch{
  if(locked)await disk.writeFile(join(resources,'office-patch-result.txt'),'Update needs attention. Use the full installer from IT.').catch(()=>{});
 }
 process.exitCode=1;
}finally{
 if(locked)await disk.unlink(stateFile).catch(()=>{});
}

import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {gatewayUrl} from './dev-gateway-client.mjs';
import {compareVersions,patchIdPattern,patchRoot,sha256,verifyPatch,verifyPatchBytes} from './patch-format.mjs';

const require=createRequire(import.meta.url);
// Electron's patched fs treats app.asar as a directory. The updater needs its exact bytes.
const disk=require('original-fs').promises;

export async function officePatchStartup(resources,args){
 const marker=join(resources,'office-patch-active.json');
 let worker;
 try{worker=JSON.parse(await disk.readFile(marker,'utf8'));}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(!patchIdPattern.test(worker?.id)||!Number.isSafeInteger(worker.pid)||worker.pid<=0)throw Error('Invalid Data Service update state.');
 try{process.kill(worker.pid,0);}catch(error){
  if(error.code!=='ESRCH')throw error;
  await disk.unlink(marker).catch(e=>{if(e.code!=='ENOENT')throw e;});
  return null;
 }
 if(!args.includes('--office-patch='+worker.id))return false;
 return ()=>disk.writeFile(join(resources,'.tcf-patch-'+worker.id,'ready'),'ready',{flag:'wx'});
}

export async function lastOfficePatchResult(resources){
 return disk.readFile(join(resources,'office-patch-result.txt'),'utf8').catch(error=>{
  if(error.code==='ENOENT')return '';
  throw error;
 });
}

export async function checkOfficePatch({gateway,request,version,runtime,exe,resources}){
 const installed=resolve(process.env.LOCALAPPDATA,'Programs','TCF Connect Data Service','TCF Connect Data Service.exe');
 if(resolve(exe).toLowerCase()!==installed.toLowerCase())throw Error('Install Data Service before using patches.');
 const base=new URL(gatewayUrl(gateway.host)).origin+patchRoot;
 const response=await request(base+'latest.json',{signal:AbortSignal.timeout(8000)});
 if(response.status===404)return 'No patch is published for DEV.';
 if(!response.ok)throw Error('The DEV update service could not be reached.');
 const manifest=await response.text();
 if(manifest.length>4500)throw Error('Invalid patch manifest.');
 const publicKey=await disk.readFile(join(resources,'office-patch-public.pem'),'utf8');
 const patch=verifyPatch(JSON.parse(manifest),publicKey);
 if(compareVersions(version,patch.version)>=0)return 'Data Service is up to date.';
 if(patch.fromVersion!==version||patch.runtime!==runtime||
    sha256(await disk.readFile(join(resources,'app.asar')))!==patch.baseSha256)
  return 'This release requires the full installer from IT.';
 const download=await request(base+patch.archive,{signal:AbortSignal.timeout(30000)});
 if(!download.ok)throw Error('Could not download the Data Service patch.');
 const bytes=Buffer.from(await download.arrayBuffer());
 verifyPatchBytes(bytes,patch);
 return {manifest,bytes,version:patch.version};
}

export async function startOfficePatch({exe,resources,patch}){
 const id=randomUUID();
 const stage=join(resources,'.tcf-patch-'+id);
 await disk.mkdir(stage);
 await disk.writeFile(join(stage,'manifest.json'),patch.manifest,{flag:'wx'});
 await disk.writeFile(join(stage,'candidate.asar'),patch.bytes,{flag:'wx'});
 const helper=spawn(exe,[join(resources,'apply-office-patch.mjs'),id,String(process.pid)],{
  detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}
 });
 const spawned=new Promise((done,reject)=>{helper.once('spawn',done);helper.once('error',reject);});
 const finished=new Promise(done=>helper.once('exit',done));
 await spawned;
 helper.unref();
 for(let attempt=0;attempt<80;attempt++){
  if(await disk.stat(join(stage,'armed')).then(()=>true,()=>false))return;
  if(await Promise.race([finished.then(()=>true),delay(125,false)]))break;
 }
 throw Error('The patch installer could not start. Collection is still available.');
}

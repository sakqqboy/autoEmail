import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
const exec=promisify(execFile);

export function windowsVpn({helper,supportRoot,ownerWindow,trustedNetworks}){
 async function run(action,input={}){
  if(process.platform!=='win32')throw new Error('TCF VPN requires Windows.');
  const task=exec(join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
   ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-Action',action,'-SupportRoot',supportRoot],
   {windowsHide:true,timeout:action==='inspect'?15000:300000,maxBuffer:16384});
  task.child.stdin.on('error',()=>{});
  task.child.stdin.end(JSON.stringify({...input,ownerWindow:ownerWindow(),trustedNetworks:trustedNetworks()})+'\n','utf8');
  let stdout;try{stdout=(await task).stdout;}catch(e){stdout=e.stdout;if(!stdout)throw new Error('Windows could not complete the TCF VPN request. No retry was made.');}
  let result;try{result=JSON.parse(stdout.replace(/^\uFEFF/,'').trim());}catch{throw new Error('Invalid response from the TCF VPN helper.');}
  if(result.profile!=='TCF VPN'||typeof result.ok!=='boolean')throw new Error('Unexpected VPN response.');
  if(action==='inspect'&&!result.ok)throw new Error(result.message);
  return result;
 }
 return {inspect:()=>run('inspect'),connect:input=>run('connect',input)};
}

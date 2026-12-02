// Signed, fixed local receiver handoff. No inbound listener, OS installation,
// credential prompt, arbitrary command or change to the bootstrap package.
import {spawn,execFile} from 'node:child_process'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {verifyActive} from './console-update-host.mjs'
const exec=promisify(execFile),home=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const json=async f=>JSON.parse((await readFile(f,'utf8')).replace(/^\uFEFF/,''))
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&resolve(a).toLowerCase()===resolve(b).toLowerCase()
const alive=pid=>{try{process.kill(pid,0);return true}catch(e){if(e.code==='ESRCH')return false;throw e}}
export function scheduleReceiverRefresh(){
 if(process.platform!=='win32'||process.env.TCFDS_RECEIVER_REVISION==='minute-1')return
 const bootstrap=join(process.env.LOCALAPPDATA,'Programs/TCF Connect Data Service Console')
 if(!same(dirname(home),bootstrap+'.releases'))return
 const child=spawn(process.execPath,[fileURLToPath(import.meta.url)],{windowsHide:true,detached:true,stdio:'ignore',env:process.env})
 child.unref()
}
export async function refreshReceiver(){
 const root=join(process.env.LOCALAPPDATA,'Programs/TCF Connect Data Service Console'),profile=join(process.env.APPDATA,'TCF Attendance Collector')
 const notice=async value=>writeFile(join(profile,'console-receiver-refresh.json'),JSON.stringify({...value,at:new Date().toISOString()}))
 const key=await readFile(join(root,'console-patch-public.pem'),'utf8')
 // The old receiver writes the active pointer only after verifying readiness.
 let active
 for(let i=0;i<90;i++){
  try{active=await verifyActive(root,await json(root+'.releases/active.json'),key);if(same(active.root,home))break}catch{}
  await sleep(1000)
 }
 if(!same(active?.root,home))throw Error('Waiting for the signed patch to become active.')
 const receiver=await json(join(profile,'console-update-receiver.json'))
 if(receiver.intervalMs===60000)return
 const status=await json(join(profile,'console-status.json'))
 if(!same(status.installRoot,home)||receiver.supervisorPid!==status.supervisorPid||status.generation!==process.env.TCFDS_GENERATION)throw Error('Receiver generation changed.')
 const command=`$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(status.supervisorPid)}';$r=Get-CimInstance Win32_Process -Filter ('ProcessId='+$p.ParentProcessId);@{pid=$r.ProcessId;path=$r.ExecutablePath;command=$r.CommandLine}|ConvertTo-Json -Compress`
 const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],{windowsHide:true,timeout:15000})
 const parent=JSON.parse(stdout.replace(/^\uFEFF/,''))
 if(!Number.isInteger(parent.pid)||!same(parent.path,join(root,'runtime/node.exe'))||!parent.command?.includes(join(root,'src','console-update-host.mjs')))throw Error('Legacy receiver identity could not be verified.')
 const lock=join(profile,'console-receiver-refresh.lock')
 await writeFile(lock,JSON.stringify({pid:process.pid}),{flag:'wx'})
 const requestFile=join(profile,'console-update-request.json'),id=randomUUID()
 try{
  await notice({state:'draining legacy receiver',fromPid:parent.pid})
  await writeFile(requestFile,JSON.stringify({operation:'prepare-update',installRoot:home,id,expiresAt:new Date(Date.now()+60000).toISOString()}))
  let drained=false
  for(let i=0;i<240;i++){
   try{const ack=await json(join(profile,'console-update-ack.json'));drained=ack.id===id&&ack.generation===status.generation&&ack.stopped===true&&!alive(status.pid)&&!alive(status.supervisorPid)&&!alive(parent.pid)}catch{}
   if(drained)break;await sleep(250)
  }
  if(!drained)throw Error('Legacy receiver did not finish its safe shutdown.')
  if((await json(requestFile)).id===id)await unlink(requestFile)
  const child=spawn(process.execPath,[join(home,'src/console-update-host.mjs'),'--resume-receiver'],{windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,TCFDS_RECEIVER_REVISION:'minute-1'}})
  child.unref()
  await notice({state:'started minute receiver',receiverPid:child.pid,intervalMs:60000})
 }finally{await unlink(lock).catch(()=>{})}
}
if(import.meta.main)await refreshReceiver().catch(async error=>{
 await writeFile(join(process.env.APPDATA,'TCF Attendance Collector','console-receiver-refresh.json'),JSON.stringify({state:'handoff deferred',message:String(error.message).slice(0,200),at:new Date().toISOString()})).catch(()=>{})
 process.exitCode=1
})

// Verify the actual installed Local app against the development API.
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { readFileSync, writeFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const installed = join(process.env.LOCALAPPDATA,'Programs/TCF Connect Local')
const env={...process.env,TCF_CONNECT_LOCAL_PROFILE:'1',TCF_CONNECT_API_URL:'http://127.0.0.1:9060/api/v1'};delete env.ELECTRON_RUN_AS_NODE
const pause=ms=>new Promise(r=>setTimeout(r,ms))
let child,socket
async function main(){
  const version=(await(await fetch('http://127.0.0.1:9060/api/v1/version')).json()).data
  if(version.apiVersion!=='0.2.8'||version.schemaVersion!==30)throw Error('Development API differs from the production baseline.')
  const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
  if(hash(join(installed,'resources/app.asar'))!==hash(join(__dirname,'../release/TCF Connect Local/resources/app.asar')))throw Error('Installed package differs from the build.')
  child=spawn(join(installed,'TCF Connect Local.exe'),['--remote-debugging-port=9235'],{env,windowsHide:true,stdio:'ignore',cwd:installed})
  let target
  for(let i=0;i<100;i++){try{target=(await(await fetch('http://127.0.0.1:9235/json')).json()).find(p=>p.type==='page');if(target)break}catch{}await pause(100)}
  if(!target)throw Error('Installed Local window unavailable.')
  socket=new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r,j)=>{socket.addEventListener('open',r,{once:true});socket.addEventListener('error',j,{once:true})})
  let id=0;const pending=new Map()
  socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}}})
  const call=(method,params)=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params}))})
  const inspect=async()=>{const r=await call('Runtime.evaluate',{expression:`({ready:!!window.api,title:document.title,helper:typeof window.api?.passwordHelper,oldText:document.body.innerText.includes('My Sign in'),login:!!document.querySelector('.signin-title'),home:!!document.querySelector('.profile-card__welcome')})`,returnByValue:true});return r.result.value}
  let result
  for(let i=0;i<100;i++){result=await inspect();if(result?.ready&&(result.login||result.home))break;await pause(100)}
  if(!result?.ready||result.helper!=='undefined'||result.oldText||(!result.login&&!result.home))throw Error('Installed Local app still exposes My Sign in or did not render.')
  const screenshot=await call('Page.captureScreenshot',{format:'png'})
  writeFileSync(join(__dirname,'../out/installed-detach-smoke.png'),Buffer.from(screenshot.data,'base64'))
  console.log('INSTALLED TCF CONNECT LOCAL SMOKE PASSED',JSON.stringify({version:'0.6.30',api:version.apiVersion,schema:version.schemaVersion,helperRemoved:true,rendered:true,packageMatches:true}))
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>{socket?.close();child?.kill()})

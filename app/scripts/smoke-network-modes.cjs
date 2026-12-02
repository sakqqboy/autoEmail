// Installed Local main/preload/renderer; real TEST API with injected network paths.
const {app,BrowserWindow}=require('electron')
const {mkdtempSync,mkdirSync,readFileSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const childProcess=require('node:child_process')
const {promisify}=require('node:util')
const {EventEmitter}=require('node:events')
const fixture=new URL(process.env.NETWORK_MODES_SMOKE_URL)
assert.equal(fixture.protocol,'http:');assert.equal(fixture.hostname,'127.0.0.1')
const profile=mkdtempSync(join(tmpdir(),'tcf-dev-modes-ui-'))
app.setPath('appData',profile);mkdirSync(join(profile,'tcf-connect-local'));app.setPath('userData',join(profile,'tcf-connect-local'))
writeFileSync(join(app.getPath('userData'),'vpn-install.pending'),'')
const installed=join(process.env.LOCALAPPDATA,'Programs','TCF Connect Local','resources','app.asar')
// The stock Electron harness has a different resourcesPath. Verify the real
// installed helper exists, then expose it to the mocked native-call boundary.
const fileSystem=require('node:fs'),nativeExists=fileSystem.existsSync
assert.ok(nativeExists(join(installed,'..','connect-office-vpn.ps1')),'Installed VPN helper is present')
assert.ok(nativeExists(join(installed,'..','office-vpn-native.cs')),'Installed saved-credential RAS reader is present')
fileSystem.existsSync=path=>String(path).endsWith('connect-office-vpn.ps1')||nativeExists(path)
const version=JSON.parse(readFileSync(join(installed,'package.json'),'utf8')).version
assert.equal(version,require('../package.json').version)
const nativeFetch=global.fetch,externalRequests=[],paths=new Set()
const nativeExecFile=childProcess.execFile,nativeExec=promisify(nativeExecFile),nativeSpawn=childProcess.spawn
const vpnCalls=[]
let vpnRelease,vpnOutcome='connected',vpnPrompts=0,modeWrites=0,rejectModeWrite=false
// Exercise the installed IPC/helper response path without dialing the user's VPN.
childProcess.execFile=function(...args){return nativeExecFile(...args)}
let available=false, profilePhase=true, demandCalls=0, location='Remote'
childProcess.execFile[promisify.custom]=(file,args,options)=>{
 if(!args?.some(value=>String(value).endsWith('connect-office-vpn.ps1')))return nativeExec(file,args,options)
 let received
 const action=args[args.indexOf('-Action')+1]
 const task=Promise.resolve().then(async()=>{
  const packet=(ok,code,message,connected=false)=>({stdout:JSON.stringify({ok,code,message,action,profile:'TCF VPN',location,available,connected,officeRouteActive:connected,needsCredentials:false}),stderr:''})
  assert.ok(!args.some(arg=>String(arg).includes('smoke-vpn-credential')),'No provisioning in argv')
  if(action==='status')return packet(available,available?'DISCONNECTED':'PROFILE_NOT_FOUND',available?'Disconnected.':'TCF VPN is missing.')
  if(args.includes('-ForOfficeRequest')){
   demandCalls++
   assert.equal(args.includes('-OwnerWindow'),false)
   assert.equal(received,undefined)
   return available?packet(true,'CONNECTED','Windows saved account connected.',true):packet(false,'PROFILE_NOT_FOUND','Setup required.')
  }
  assert.deepEqual(JSON.parse(received),{credential:'smoke-vpn-credential',psk:'smoke-ipsec-key'},'Both authenticated secrets are delivered over stdin')
  assert.equal(args[args.indexOf('-Username')+1],'fixture-vpn-user')
  if(action==='setup'){available=true;return packet(true,'CONFIGURED','TCF VPN configured.')}
  assert.equal(action,'connect','Changing modes must never disconnect the VPN automatically')
  assert.ok(args.includes('-OwnerWindow') && Number(args[args.indexOf('-OwnerWindow')+1])>0,'Windows Hello needs the desktop window')
  if(profilePhase)return packet(false,'WINDOWS_AUTH_CANCELLED','Windows verification was cancelled. VPN was not connected.')
  const current=await(await nativeFetch(new URL('/api/v1/network-monitor/connection',fixture),{headers:{Authorization:'Bearer t-modes-it'}})).json()
  assert.equal(current.data.mode,'dev-remote','Save Dev Remote before dialing')
  vpnCalls.push(action)
  await new Promise(resolve=>{vpnRelease=resolve})
  if(vpnOutcome==='credentials')return packet(false,'WINDOWS_AUTH_FAILED','Windows could not verify your current account.')
  return vpnOutcome==='connected'?packet(true,'CONNECTED','TCF VPN is connected and the office routes use this VPN.', true):packet(false,'VPN_CONNECTION_FAILED','Windows could not complete the TCF VPN action (RAS 628).')
 })
 task.child={stdin:{on(){},end(input){received=input}}}
 return task
}
childProcess.spawn=function(file,args,options){
 if(String(file).toLowerCase().endsWith('rasphone.exe')){
  assert.deepEqual(args,['-d','TCF VPN']);vpnPrompts++
  const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child
 }
 return nativeSpawn(file,args,options)
}
global.fetch=async(input,options)=>{
 const url=new URL(typeof input==='string'||input instanceof URL?input:input.url)
 if(url.origin!==fixture.origin&&url.origin!=='http://127.0.0.1:9060'){externalRequests.push(url.origin);throw Error('Desktop left the Local API')}
 paths.add(`${options?.method??'GET'} ${url.pathname}`)
 if(options?.method==='PUT'&&url.pathname==='/api/v1/network-monitor/connection'){
  modeWrites++
  if(rejectModeWrite)return new Response(JSON.stringify({success:false,error:{code:'CONFLICT',message:'Fixture connection change rejected.'}}),{status:409,headers:{'Content-Type':'application/json'}})
 }
 // Keep the installed Local IPC's real 9060 guard. Redirect only test transport;
 // no request is sent to the user's running Development process.
 return nativeFetch(new URL(url.pathname+url.search,fixture),options)
}
app.setAppPath(join(installed,'..','isolated-test-harness'))
require(join(installed,'out/main/index.js'))
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
app.whenReady().then(async()=>{
 let window
 try {
  for(let i=0;i<100;i++){window=BrowserWindow.getAllWindows()[0];if(window)break;await pause(100)}
  assert.ok(window)
  const run=expression=>window.webContents.executeJavaScript(expression)
  const wait=async expression=>{for(let i=0;i<180;i++){if(await run(expression))return;await pause(250)}throw Error('Timed out: '+expression)}
  const waitDial=async count=>{for(let i=0;i<100;i++){if(vpnCalls.length===count)return;await pause(100)}throw Error('Expected VPN calls: '+count)}
  const click=async(selector,text)=>{
   if(!window.isVisible())window.showInactive()
   await run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e||e.disabled)throw Error('Missing action');e.click()})()`);await pause(150)
  }
  const control=async value=>{const response=await nativeFetch(new URL('/smoke/state',fixture),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});assert.equal(response.status,200)}
  const shot=async name=>{await pause(400);writeFileSync(join(__dirname,'../out',name),(await window.webContents.capturePage()).toPNG())}
  await wait("document.querySelector('.signin-card')?.getAttribute('aria-busy')==='false'")
  assert.equal((await run('window.api.networkMonitor.connection()')).ok,false)
  await run(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [selector,value] of [['input[autocomplete=username]','DEV-MODES'],['input[autocomplete=current-password]','local-smoke-only']]){const e=document.querySelector(selector);set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}))}})()`)
  await wait("!!document.querySelector('.signin-submit:not(:disabled)')")
  await run("document.querySelector('.signin-card').requestSubmit()")
  await wait("!!document.querySelector('.daily-department__open')")
  assert.equal((await run("window.api.asset.request({method:'POST',path:'/profile-vpn/provisioning'})")).ok,false,'Generic renderer API cannot request provisioning')
  assert.equal(await run("!!document.querySelector('.vpn-settings')"),false,'A legacy marker must not prompt on login')
  assert.equal(demandCalls,0,'Ordinary signed-in Home activity must never dial')
  location='Office'
  await run("document.querySelector('.home-profile summary').click()")
  await click('.home-profile__menu button','TCF VPN')
  await wait("document.querySelector('.vpn-settings__hint')?.textContent.includes('on the office network')")
  assert.ok(await run("document.querySelector('.vpn-settings__primary').disabled && document.querySelector('#vpn-username').disabled"))
  await run("document.querySelector('.vpn-settings__close').click()")
  location='Remote'
  // A real signed-in IT device check, with only the Windows RAS boundary mocked.
  await run("void (async()=>{const rows=await window.api.asset.request({path:'/network-monitor'});const device=rows.value.find(d=>d.enabled && d.ip==='192.168.1.50');window.__vpnDevice=await window.api.asset.request({method:'POST',path:'/network-monitor/devices/'+device.id+'/check',body:{}})})()")
  await wait("document.querySelector('.vpn-settings__status')?.textContent === 'Not set up'")
  assert.equal(await run("document.querySelectorAll('.vpn-settings input[type=password]').length"),0)
  await run("(()=>{const field=document.querySelector('#vpn-username');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'fixture-vpn-user');field.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await click('.vpn-settings button','Finish VPN installation')
  await wait("!document.querySelector('.vpn-settings')")
  await wait("!!window.__vpnDevice")
  assert.equal(await run("window.__vpnDevice.ok"),true,'The original office operation resumes after setup')
  assert.equal(demandCalls,2,'Missing profile is configured, then the original demand connects once')
  await run("document.querySelector('.home-profile summary').click()")
  await click('.home-profile__menu button','TCF VPN')
  await wait("document.querySelector('#vpn-username')?.value === 'fixture-vpn-user'")
  assert.ok(await run("document.querySelector('.vpn-settings__verification').textContent.includes('Windows Hello')"))
  const geometry=await run(`(()=>{const d=document.querySelector('.vpn-settings'),r=d.getBoundingClientRect(),f=document.querySelector('#vpn-username').getBoundingClientRect(),style=getComputedStyle(d); return {modal:d.matches(':modal'),box:r.toJSON(),field:f.toJSON(),width:innerWidth,height:innerHeight,transform:style.transform,display:style.display,position:style.position,margin:style.margin,hit:document.elementFromPoint(f.x+10,f.y+10)?.id}})()`)
  console.log('VPN geometry',JSON.stringify(geometry))
  assert.ok(geometry.modal && geometry.box.x>=0 && geometry.box.y>=0 && geometry.box.right<=geometry.width+1 && geometry.box.bottom<=geometry.height+1 && geometry.hit==='vpn-username','VPN dialog and username must be visible and interactive')
  await shot('profile-vpn-installed.png')
  await click('.vpn-settings__actions button','Connect')
  await wait("document.querySelector('.vpn-settings__error')?.textContent.includes('cancelled')")
  await run("document.querySelector('.vpn-settings__close').click()")
  profilePhase=false
  await click('.daily-department__open','Systems, accounts and support')
  await wait("!!document.querySelector('.it-category-entrance--network')")
  await run("document.querySelector('.home-profile summary').click()")
  await click('.home-profile__menu button','TCF VPN')
  await wait("document.querySelector('#vpn-username')?.value === 'fixture-vpn-user'")
  await run("document.querySelector('.vpn-settings__close').click()")
  if(process.env.PROFILE_VPN_SMOKE_ONLY==='1'){console.log('PASS installed profile VPN menus, setup, cancellation and per-user username persistence.');return app.exit(0)}
  await run("document.querySelector('.it-category-entrance--network').click()")
  await wait("[...document.querySelectorAll('.program-card')].some(e=>e.textContent.includes('Network Monitor'))")
  await click('.program-card','Network Monitor')
  await wait("!!document.querySelector('[aria-label=\"Development connection\"]')")
  await wait("document.querySelectorAll('.network-status--up').length===4")
  const office=await run('window.api.networkMonitor.live()')
  assert.equal(office.ok,true);assert.equal(office.value.connection.mode,'dev-office');assert.equal(office.value.connection.status,'ready')
  assert.equal(office.value.internetSource.expectedIp,'192.168.1.253');assert.equal(office.value.internetSource.status,'online')
  assert.ok(office.value.samples.some(row=>row.downloadMbps===62.75))
  assert.ok(await run("(()=>{const connection=getComputedStyle(document.querySelector('.network-connection')),internet=getComputedStyle(document.querySelector('.network-internet')),tag=getComputedStyle(document.querySelector('.network-internet__status'));return connection.backgroundImage===internet.backgroundImage&&connection.borderTopColor===internet.borderTopColor&&connection.boxShadow===internet.boxShadow&&tag.backgroundImage===internet.backgroundImage})()"),'Development connection and reachable tag share the Internet panel gradient')
  assert.equal(await run("document.querySelector('[role=tab][aria-selected=true]').id"),'network-tab-internet')
  assert.equal(await run("document.querySelectorAll('[role=tabpanel]:not([hidden])').length"),1)
  assert.ok(await run("(()=>{const v=getComputedStyle(document.querySelector('.network-internet__status')).color.match(/[\\d.]+/g).map(Number);return v[2]>v[1]&&v[1]>v[0]})()"),'Reachable text is blue')
  await run('window.__tabGraph=document.querySelector(".network-signal");document.getElementById("network-tab-servers").click()')
  await wait("document.querySelectorAll('#network-panel-servers .network-device').length===3")
  await wait("document.querySelector('#network-panel-servers').textContent.includes('1,000 GB') && document.querySelector('#network-panel-servers').textContent.includes('L2TP/IPsec')")
  assert.equal(await run("document.querySelectorAll('[role=tabpanel]:not([hidden])').length"),1)
  assert.equal(await run("document.querySelectorAll('.network-server-addresses code').length"),4,'Both NAS IP addresses appear on one server card')
  assert.ok(await run("document.querySelector('#network-panel-servers').textContent.includes('600 GB') && document.querySelector('#network-panel-servers').textContent.includes('400 GB')"))
  const serverCards=await run("Array.from(document.querySelectorAll('#network-panel-servers .network-device'),e=>e.textContent)")
  const diskCard=serverCards.find(text=>text.includes('192.168.1.10'))
  const nasCard=serverCards.find(text=>text.includes('192.168.1.128'))
  assert.ok(diskCard.includes('2 TB') && diskCard.includes('1.2 TB') && diskCard.includes('60% used'))
  assert.match(diskCard,/Avg\. daily growth[\d.]+ GB\/dayEstimated full date\d{2}\/\d{2}\/\d{4}/)
  assert.ok(nasCard.includes('1,000 GB') && nasCard.includes('60% used') && nasCard.includes('Collecting history'))
  assert.ok(await run("(()=>{const h=[...document.querySelectorAll('#network-panel-servers .network-device')].map(e=>e.getBoundingClientRect().height);return Math.max(...h)-Math.min(...h)<1})()"),'Server cards have equal height')
  assert.ok(await run("[...document.querySelectorAll('#network-panel-servers .network-device')].every(e=>{const bg=getComputedStyle(e).backgroundImage;return bg.includes('linear-gradient')&&!bg.includes('radial-gradient')})"))
  const held=await run("document.querySelector('.network-signal__scroll').getAttribute('transform')");await pause(400)
  assert.equal(await run("document.querySelector('.network-signal__scroll').getAttribute('transform')"),held,'Hidden graph pauses its animation clock')
  await run("document.querySelector('#network-panel-servers .network-device').scrollIntoView({block:'center',behavior:'instant'})")
  await shot('network-server-tabs.png')
  await run("document.getElementById('network-tab-servers').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))")
  await wait("document.querySelector('[role=tab][aria-selected=true]').id==='network-tab-internet'")
  assert.equal(await run('window.__tabGraph===document.querySelector(".network-signal")'),true,'Tab switch keeps the existing graph')
  await shot('network-dev-office.png')
  assert.equal(vpnCalls.length,0,'Opening Network Monitor must not dial')
  await run('window.__modeGraph=document.querySelector(".network-signal")')
  assert.equal(await run('!!window.__modeGraph'),true,'A real graph node must exist before checking preservation')
  await run(`(()=>{const e=document.querySelector('[aria-label="Development connection"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'dev-remote');e.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await wait("document.querySelector('[aria-label=\"Development connection\"]').value==='dev-remote'")
  await pause(500)
  console.log('Automatic VPN state:',JSON.stringify({vpnCalls,ui:await run("({busy:!!document.querySelector('.network-connection button[aria-busy=true]'),errors:[...document.querySelectorAll('.network-monitor__error')].map(e=>e.textContent)})")}))
  await wait("!!document.querySelector('.network-connection button[aria-busy=true]:disabled')")
  await waitDial(1)
  assert.equal(vpnCalls.length,1,'Selecting Remote automatically dials once')
  assert.equal(await run("document.querySelector('[aria-label=\"Development connection\"]').disabled"),true)
  assert.equal(await run("document.querySelector('.network-connection').dataset.status"),'checking')
  await run(`(()=>{const e=document.querySelector('[aria-label="Development connection"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'dev-office');e.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  assert.equal(modeWrites,1,'A concurrent selection is ignored while connecting')
  await shot('network-vpn-connecting.png')
  vpnRelease()
  await wait("!document.querySelector('[aria-label=\"Development connection\"]').disabled")
  await wait("document.querySelector('.network-connection')?.textContent.includes('TCF VPN')")
  const remote=await run('window.api.networkMonitor.connection()')
  assert.equal(remote.ok,true);assert.equal(remote.value.mode,'dev-remote');assert.equal(remote.value.status,'ready')
  await wait("document.querySelectorAll('.network-status--up').length===4")
  const remoteLive=await run('window.api.networkMonitor.live()')
  assert.equal(remoteLive.ok,true);assert.equal(remoteLive.value.monitor.status,'online');assert.equal(remoteLive.value.connection.mode,'dev-remote')
  assert.equal(await run('window.__modeGraph===document.querySelector(".network-signal")'),true,'Mode switches preserve the graph node')
  await shot('network-dev-remote.png')
  await control({pathReady:false})
  await wait("document.querySelectorAll('.network-status--stale').length===4")
  assert.equal(await run("document.querySelectorAll('.network-status--down,.network-device.network-alarm').length"),0,'Lost VPN is unavailable, not a device fault')
  const lost=await run('window.api.networkMonitor.live()')
  assert.equal(lost.value.connection.status,'unavailable');assert.equal(lost.value.internetSource.status,'online','NAS is read independently of the Dev VPN')
  await shot('network-dev-vpn-unavailable.png')
  await control({nasReady:false})
  const nasLost=await run('window.api.networkMonitor.live()')
  assert.equal(nasLost.ok,true);assert.notEqual(nasLost.value.internetSource.status,'online');assert.ok(nasLost.value.internetSource.error)
  await wait("document.querySelector('.network-internet__status').textContent.includes('Office collector readings unavailable')")
  assert.equal(await run("document.querySelector('.network-internet aside>strong').textContent.includes('—')"),true,'Unavailable NAS must not present the historical speed as current')
  await shot('network-dev-nas-unavailable.png')
  await control({pathReady:true,nasReady:true})
  const switched=await run("window.api.networkMonitor.setConnection('dev-office')")
  assert.equal(switched.ok,true)
  await wait("document.querySelector('[aria-label=\"Development connection\"]').value==='dev-office'")
  await wait("document.querySelectorAll('.network-status--up').length===4")
  window.setSize(1120,800);await pause(300)
  assert.equal(await run('document.querySelector(".network-monitor").scrollWidth<=document.querySelector(".network-monitor").clientWidth+1'),true)
  await shot('network-dev-recovered.png')
  await run("document.getElementById('network-tab-office').click()");await pause(150)
  await run("document.querySelector('#network-panel-office .network-device').scrollIntoView({block:'center'})")
  await shot('network-dev-devices.png')
  const evidence=await(await nativeFetch(new URL('/smoke/evidence',fixture))).json()
  assert.equal(vpnCalls.length,1,'Polling, lost paths and Dev Office do not dial or disconnect')
  // A rejected mode write never reaches the native VPN helper.
  const change=mode=>run(`(()=>{const e=document.querySelector('[aria-label="Development connection"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(mode)});e.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  rejectModeWrite=true;await change('dev-remote')
  await wait("document.querySelector('.network-monitor__error')?.textContent.includes('Fixture connection change rejected')")
  assert.equal(vpnCalls.length,1,'A rejected mode change must not dial')
  rejectModeWrite=false
  await control({pathReady:false})
  vpnOutcome='failed';await change('dev-remote')
  await wait("!!document.querySelector('.network-connection button[aria-busy=true]:disabled')")
  await waitDial(2)
  assert.equal(vpnCalls.length,2);vpnRelease()
  await wait("document.querySelector('.network-monitor__error')?.textContent.includes('RAS 628')")
  await wait("!document.querySelector('[aria-label=\"Development connection\"]').disabled")
  await pause(5500)
  assert.equal(vpnCalls.length,2,'A failed connection does not retry on polling')
  assert.equal(await run("document.querySelector('.network-connection').dataset.status"),'unavailable')
  await shot('network-vpn-failed.png')
  vpnOutcome='credentials';await click('.network-connection button','Connect TCF VPN')
  await wait("!!document.querySelector('.network-connection button[aria-busy=true]:disabled')")
  await waitDial(3)
  assert.equal(vpnCalls.length,3);vpnRelease()
  await wait("document.querySelector('.network-monitor').textContent.includes('Windows could not verify your current account')")
  assert.equal(vpnPrompts,0,'Failed Windows verification must never request the VPN password')
  assert.equal(evidence.localInternetSamples.count,0,'Shared NAS samples are not imported into the Dev database')
  assert.equal(evidence.connectionStartupFailures,1,'The selector recovers from a transient initial connection metadata failure')
  assert.ok(evidence.checkedRoutes.some(row=>row.mode==='dev-office')&&evidence.checkedRoutes.some(row=>row.mode==='dev-remote'))
  assert.deepEqual(externalRequests,[])
  writeFileSync(join(__dirname,'../out/network-dev-modes-verification.json'),JSON.stringify({version,office:office.value.connection,remote:remote.value,automaticVpn:{calls:vpnCalls.length,prompts:vpnPrompts,selectRemoteConnectsOnce:true,concurrentSelectionBlocked:true,failureShown:true,noPollingRetry:true,manualRetry:true},fourTabs:true,defaultInternetTab:true,serverStorageAndVpn:true,equalServerCards:true,matchingPanelAndTagGradients:true,remoteWorkerOnline:true,pathFailureHandled:true,nasFailureHandled:true,nasUnavailableUi:true,graphNodePreserved:true,desktopExternalRequests:externalRequests,apiPaths:[...paths],...evidence},null,2))
  console.log('PASS installed Dev modes: Office LAN, Remote VPN, safe unavailable/recovery, genuine-source NAS fixture, isolated Local data, stable graph, no hardware commands.')
  app.exit(0)
 }catch(error){console.error(error);if(window){console.error('UI errors:',await window.webContents.executeJavaScript("[...document.querySelectorAll('.network-monitor__error')].map(e=>e.textContent)"));writeFileSync(join(__dirname,'../out/network-dev-modes-failure.png'),(await window.webContents.capturePage()).toPNG())}app.exit(1)}
})

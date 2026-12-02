// Real installed main/preload/renderer against the real central TEST API/DB.
// Provider/probe fixtures live on the API side; this process supplies no measurements.
const { app,BrowserWindow,shell }=require('electron')
const { mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync }=require('node:fs')
const { request:httpRequest }=require('node:http')
const { tmpdir }=require('node:os')
const { join }=require('node:path')
const assert=require('node:assert/strict')
const fixture=new URL(process.env.MONITOR_SMOKE_URL)
assert.equal(fixture.protocol,'http:');assert.equal(fixture.hostname,'127.0.0.1');assert.ok(fixture.port)
const profile=mkdtempSync(join(tmpdir(),'tcf-network-central-'))
app.setPath('appData',profile)
mkdirSync(join(profile,'tcf-connect-local'))
app.setPath('userData',join(profile,'tcf-connect-local'))
const nativeFetch=global.fetch,externalRequests=[],apiPaths=new Map(),opened=[]
global.fetch=async(input,options)=>{
  const target=new URL(typeof input==='string'||input instanceof URL?input:input.url)
  if(target.origin!==fixture.origin){externalRequests.push(target.origin);throw Error('Unexpected desktop network request outside the central fixture')}
  const key=`${options?.method??'GET'} ${target.pathname}`;apiPaths.set(key,(apiPaths.get(key)??0)+1)
  return nativeFetch(input,options)
}
shell.openExternal=async value=>{
  const url=new URL(value)
  assert.equal(url.protocol,'http:');assert.match(url.hostname,/^tcf-device-[a-f0-9]+\.localhost$/)
  opened.push(url)
}
const control=async(path,body)=>{
  const response=await nativeFetch(new URL(path,fixture),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body??{})})
  assert.equal(response.ok,true,`Fixture control ${path}`)
  return response
}
const rebootCount=async()=>Number((await(await nativeFetch(new URL('/smoke/provider',fixture))).json()).rebootCalls)
const loopback=(url,path,headers={})=>new Promise((resolve,reject)=>{
  assert.match(url.hostname,/^tcf-device-[a-f0-9]+\.localhost$/)
  const request=httpRequest({hostname:'127.0.0.1',port:url.port,path,headers:{Host:url.host,...headers}},response=>{
    const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.once('end',()=>resolve({status:response.statusCode,headers:response.headers,body:Buffer.concat(chunks).toString()}))
  });request.once('error',reject);request.setTimeout(10000,()=>request.destroy(Error('Management fixture deadline')));request.end()
})
const installed=join(process.env.LOCALAPPDATA,'Programs','TCF Connect Local','resources','app.asar')
// Resolve real installed icon/templates while using the test runtime/profile.
// A non-asar harness path also keeps the Production updater out of this test.
app.setAppPath(join(installed,'..','isolated-test-harness'))
const shippedVersion=JSON.parse(readFileSync(join(installed,'package.json'),'utf8')).version
assert.equal(shippedVersion,require('../package.json').version,'Install the current Local package before running this smoke')
require(join(installed,'out','main','index.js'))
app.whenReady().then(async()=>{
 const pause=ms=>new Promise(done=>setTimeout(done,ms));let window
 try{
  for(let n=0;n<100&&!window;n++){window=BrowserWindow.getAllWindows()[0];await pause(100)}
  assert.ok(window);const run=code=>window.webContents.executeJavaScript(code)
  const wait=async code=>{for(let n=0;n<180;n++){if(await run(code))return;await pause(200)}throw Error('Timed out: '+code)}
  const shot=async name=>writeFileSync(join(__dirname,'../out',name),(await window.webContents.capturePage()).toPNG())
  await wait("!!document.querySelector('input[autocomplete=username]')")
  await run(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [selector,value] of [['input[autocomplete=username]','MONITOR'],['input[autocomplete=current-password]','local-smoke-only']]){const e=document.querySelector(selector);set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}))}})()`)
  await pause(100);await run("document.querySelector('input[autocomplete=username]').closest('form').requestSubmit()")
  await wait("!!document.querySelector('.daily-department__open')")
  await run("[...document.querySelectorAll('.daily-department__open')].find(e=>e.textContent.includes('Systems, accounts and support')).click()")
  await wait("[...document.querySelectorAll('.program-card')].some(e=>e.textContent.includes('Network Monitor'))")
  await run("[...document.querySelectorAll('.program-card')].find(e=>e.textContent.includes('Network Monitor')).click()")
  await wait("!!document.querySelector('#network-device-8')")
  await run("document.getElementById('network-tab-office').click();document.querySelectorAll('.network-device__photo img').forEach(img=>img.loading='eager')")
  await wait("[3,6,8].every(id=>{const img=document.querySelector('#network-device-'+id+' .network-device__photo img');return img?.complete&&img.naturalWidth>0})")
  assert.ok(await run("[3,6].every(id=>{const card=document.querySelector('#network-device-'+id),address=card.querySelector('.network-device__address'),img=card.querySelector('.network-device__photo img');return address.textContent.includes(id===3?'192.168.1.163':'192.168.10.10')&&address.textContent.includes('Location')&&address.textContent.includes('Isolated central smoke fixture')&&img.src.includes(id===3?'finger-scanner-tcf':'finger-scanner-iapf')&&getComputedStyle(img).objectFit==='contain'&&card.querySelector('.network-device__toggle').getAttribute('aria-expanded')==='false'})"),'Collapsed scanners show their own photograph, IP and saved location')
  assert.ok(await run("(()=>{const cards=[3,6,8].map(id=>document.querySelector('#network-device-'+id));return Math.max(...cards.map(c=>c.getBoundingClientRect().height))-Math.min(...cards.map(c=>c.getBoundingClientRect().height))<2})()"),'Scanner cards match the printer card height')
  await pause(900);window.webContents.invalidate();await pause(150)
  await shot('network-scanner-cards.png')
  const expand=async id=>{
   await run(`(()=>{const card=document.getElementById('network-device-${id}'),panel=card.closest('[role=tabpanel]');document.getElementById(panel.getAttribute('aria-labelledby')).click();const b=card.querySelector('.network-device__toggle');if(b.getAttribute('aria-expanded')==='false')b.click();card.scrollIntoView({block:'center'})})()`)
   await wait(`!!document.querySelector('#network-device-${id} footer')`)
  }
  const checked=[]
  const check=async(id,state)=>{
   await expand(id)
   const key=`POST /api/v1/network-monitor/devices/${id}/check`,before=apiPaths.get(key)??0
   await run(`(()=>{const b=[...document.querySelectorAll('#network-device-${id} footer button')].find(b=>b.textContent==='Check now');b.click();b.click()})()`)
   await wait(`document.querySelector('#network-device-${id} .network-device__check-result')?.textContent==='Checking…'`)
   assert.ok(await run(`!!document.querySelector('#network-device-${id} button[aria-busy=true]:disabled')`))
   assert.equal(await run(`document.querySelector('#network-device-${id} .network-status').textContent`),'Checking…')
   if(id===6)await shot('network-iapf-checking.png')
   await wait(`document.querySelector('#network-device-${id} .network-device__check-result')?.dataset.state===${JSON.stringify(state)}`)
   const message=await run(`document.querySelector('#network-device-${id} .network-device__check-result').textContent`)
   assert.equal(apiPaths.get(key),before+1,'Repeated click is disabled')
   assert.ok(!message.includes('queued'))
   assert.ok(await run(`[...document.querySelectorAll('#network-device-${id} footer button')].some(b=>b.textContent==='Check now'&&!b.disabled)`))
   checked.push({id,state,message});return message
  }
  assert.match(await check(1,'failure'),/Connection refused/)
  // Router, TCF scanner, AP, switch, IAPF scanner, Other, printer.
  for(const id of [2,3,4,5,6,7,8])assert.match(await check(id,'success'),/Connected/)
  const nas=await run("Number([...document.querySelectorAll('.network-device')].find(c=>c.querySelector('.network-device__name').textContent==='TCF-NAS').id.split('-').at(-1))")
  const both=await check(nas,'success');assert.ok(both.includes('192.168.1.128')&&both.includes('192.168.1.129'))
  await control('/smoke/check-path',{iapf:true,tcf:false})
  assert.match(await check(6,'success'),/192\.168\.10\.10:5005: Connected/)
  await shot('network-iapf-independent-success.png')
  assert.match(await check(3,'error'),/TCF office connection is unavailable/)
  await control('/smoke/check-path',{iapf:false,tcf:true})
  assert.match(await check(6,'error'),/Check could not complete/)
  await shot('network-iapf-check-unavailable.png')
  assert.match(await check(3,'success'),/192\.168\.1\.163:4370: Connected/)
  await control('/smoke/check-path',{iapf:true,tcf:true});await check(6,'success')
  await shot('network-iapf-check-complete.png')
  assert.deepEqual(externalRequests,[])
  writeFileSync(join(__dirname,'../out/network-check-verification.json'),JSON.stringify({version:shippedVersion,checked,checkingVisible:true,duplicateClickDisabled:true,allDeviceKinds:true,scannerPhotosByIp:true,scannerIpLocation:true,scannerCardHeightMatchesPrinter:true,nasBothIps:true,independentSites:true,desktopExternalRequests:externalRequests},null,2))
  console.log('PASS installed UI: Checking, success/failure/error, all device kinds, duplicate clicks, both NAS IPs, and independent TCF/IAPF paths.');app.exit(0)
 }catch(error){console.error(error);if(window)writeFileSync(join(__dirname,'../out/network-check-failure.png'),(await window.webContents.capturePage()).toPNG());app.exit(1)}
})
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

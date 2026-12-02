const {app,BrowserWindow}=require('electron')
const {join}=require('node:path')
const {writeFile}=require('node:fs/promises')
const assert=require('node:assert/strict')
app.disableHardwareAcceleration()
process.env.SMOKE_VIEWER='it';process.env.SMOKE_IT_ASSETS='1'
app.setPath('userData',join(app.getPath('temp'),`tcf-it-assets-${Date.now()}`))
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1600,height:1100,show:false,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:true,preload:join(__dirname,'smoke-ui-preload.cjs')}})
 win.webContents.on('console-message',(_event,level,message)=>{if(level>=2)console.error(message)})
 const run=s=>win.webContents.executeJavaScript(s),pause=ms=>new Promise(r=>setTimeout(r,ms))
 const wait=async s=>{for(let i=0;i<100;i++){if(await run(s))return;await pause(200)}throw Error('Timeout '+s)}
 const click=async(selector,text)=>{await run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e||e.disabled)throw Error('Missing action ${text}');e.click()})()`);await pause(200)}
 const field=async(label,value)=>{await run(`(()=>{const l=[...document.querySelectorAll('.it-asset-dialog[open] label')].find(l=>l.firstChild.textContent.trim()===${JSON.stringify(label)});const e=l?.querySelector('input,textarea,select');if(!e)throw Error('Missing field ${label}');const p=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`)}
 const capture=async name=>{await pause(500);win.webContents.invalidate();await pause(250);await writeFile(join(__dirname,'../out',name),(await win.webContents.capturePage()).toPNG())}
 try{
  await win.loadFile(join(process.env.PC_SETUP_BUNDLE||join(__dirname,'../out'),'renderer/index.html'));await wait("!!document.querySelector('.daily-department__open')")
  await click('.daily-department__open','Systems, accounts and support');await wait("!!document.querySelector('.program-card')")
  await click('.program-card','IT ASSET');await wait("document.querySelectorAll('.it-asset-row').length===6");await pause(1000)
  await wait("document.querySelector('.it-register__hero-art img')?.complete && document.querySelector('.it-register__hero-art img')?.naturalWidth>0")
  const edges=await run("[...document.querySelectorAll('.it-register__hero,.it-metric,.it-category,.it-collection')].map(e=>[e.className,getComputedStyle(e).borderTopWidth])")
  assert.ok(edges.every(([,width])=>parseFloat(width)>0&&parseFloat(width)<=1.05&&width===edges[0][1]),JSON.stringify(edges))
  await capture('it-asset-register-desktop.png')
  await run("document.querySelector('.it-metrics').scrollIntoView({block:'center'})");await capture('it-asset-metrics.png')
  await run("document.querySelector('.it-collection').scrollIntoView({block:'start'})");await capture('it-asset-inventory.png')
  await click('.it-asset-row','ThinkPad T14');await wait("!!document.querySelector('.it-asset-dialog[open]')")
  await click('.it-detail-tabs button','PC Setup history');await wait("document.querySelector('.it-timeline').textContent.includes('Prepared')")
  assert.equal(await run("document.querySelector('.it-timeline').textContent.includes('Slow or unstable computer')"),true)
  await run("document.querySelector('.it-history-changes summary').click()")
  await wait("document.querySelector('.it-history-changes').textContent.includes('Memory / RAM')")
  await capture('it-asset-pc-history.png')
  await run("document.querySelector('[aria-label=\"Close asset dialog\"]').click()")
  await click('.it-category','Computers');assert.equal(await run("document.querySelectorAll('.it-asset-row').length"),4)
  await click('.it-category','All assets');await click('.it-asset-row','MacBook Air');await wait("!!document.querySelector('.it-asset-dialog[open]')")
  await capture('it-asset-detail.png');await click('.it-detail-actions button','Assign');await field('Employee *','2');await field('Handover / return notes','Device and charger delivered.');await click('.it-form-footer button','Assign to employee')
  await wait("document.querySelector('.it-detail-owner').textContent.includes('Pimchanok Sample')")
  await capture('it-asset-ownership.png');await click('.it-detail-actions button','Receive back');await click('.it-form-footer button','Receive back');await wait("document.querySelector('.it-detail-owner').textContent.includes('Available at IT')")
  await click('.it-detail-actions button','Repair');await field('Repair provider *','Demo Repair Centre');await field('Problem / symptoms *','Battery does not charge');await click('.it-form-footer button','Send for repair')
  await wait("document.querySelector('.it-detail-banner').textContent.includes('In repair')");await click('.it-detail-actions button','Complete repair');await field('Repair cost (THB) *','1200');await field('Repair outcome *','Replaced the battery');await click('.it-form-footer button','Complete repair')
  await wait("document.querySelector('.it-timeline').textContent.includes('Replaced the battery')");await capture('it-asset-repair-history.png')
  await run("document.querySelector('[aria-label=\"Close asset dialog\"]').click()")
  await click('.it-section-head button','Manage categories');await field('Name *','Networking');await click('.it-form-footer button','Add category');await wait("document.querySelector('.it-managed-categories').textContent.includes('Networking')")
  await capture('it-asset-categories.png');await run("[...document.querySelectorAll('.it-managed-category')].find(e=>e.textContent.includes('Networking')).querySelectorAll('button')[3].click()")
  await click('.it-category-confirm button','Confirm delete');await wait("!document.querySelector('.it-managed-categories').textContent.includes('Networking')");await run("document.querySelector('[aria-label=\"Close asset dialog\"]').click()")
  await click('.it-section-head button','Add asset');await field('Asset name *','Smoke test laptop');await field('Asset tag *','IT-SMOKE-007');await field('Serial number','SMOKE-007');await click('.it-form-footer button','Register asset');await wait("document.querySelector('.it-detail-banner').textContent.includes('IT-SMOKE-007')");await run("document.querySelector('[aria-label=\"Close asset dialog\"]').click()")
  for(const width of [1100,800]){win.setSize(width,1000);await pause(400);assert.equal(await run("document.querySelector('.it-register').scrollWidth<=document.querySelector('.it-register').clientWidth+1"),true);await capture(`it-assets-${width}.png`)}
  console.log('PASS: IT register; categories/filter; add asset; assign/return; current employee and dated history; repair/complete/cost; category add/delete; desktop and compact layouts. Mock data only.');app.quit()
 }catch(e){console.error(e);app.exit(1)}
})

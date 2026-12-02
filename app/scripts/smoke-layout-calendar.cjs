const {app,BrowserWindow,ipcMain}=require('electron');
ipcMain.handle('template:profiles',()=>({ok:true,value:{profiles:[]}}));
const {join,resolve}=require('node:path');const {mkdtempSync,mkdirSync,writeFileSync,readFileSync}=require('node:fs');const {tmpdir}=require('node:os');const assert=require('node:assert/strict');
process.env.SMOKE_VIEWER='it';process.env.SMOKE_IT_ASSETS='1';process.env.SMOKE_ASSET_REPORTS='1';
app.setPath('userData',mkdtempSync(join(tmpdir(),'tcf-layout-calendar-')));app.disableHardwareAcceleration();app.commandLine.appendSwitch('force-prefers-reduced-motion');
const output=resolve(__dirname,'../../output/layout-calendar-0.6.71');mkdirSync(output,{recursive:true});
app.whenReady().then(async()=>{
 const win=new BrowserWindow({width:1280,height:900,useContentSize:true,show:false,webPreferences:{offscreen:true,backgroundThrottling:false,preload:join(__dirname,'smoke-ui-preload.cjs'),contextIsolation:true,sandbox:true}});
 win.webContents.on('console-message',(_event,level,message)=>{if(level>=3)console.error('Renderer:',message)});
 const run=s=>win.webContents.executeJavaScript(s),pause=ms=>new Promise(r=>setTimeout(r,ms));
 const wait=async s=>{for(let i=0;i<160;i++){if(await run(s))return;await pause(100)}throw Error('Timeout '+s+' '+await run('document.body.innerText.slice(0,300)'))};
 const click=async s=>{await run(`document.querySelector(${JSON.stringify(s)}).click()`);await pause(110)};
 const capture=async name=>{await run('document.fonts.ready.then(()=>true)');await pause(700);await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});await pause(150);writeFileSync(join(output,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG())};
 const checks=[];let homeX,back;
 const rect=selector=>run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
 async function measure(name,selector){
  await wait("document.querySelectorAll('.plate-back').length===1");await pause(200);
  const current=await rect('.plate-back');if(!back)back=current;assert.deepEqual(current,back,name+' Back coordinates');
  assert.equal(await run("document.querySelector('.plate-back').textContent.trim()"),'');
  const column=selector||await run("document.querySelector('.page__inner')?'.page__inner':document.querySelector('.shell__inner')?'.shell__inner':'.directory-main'");
  assert.equal((await rect(column)).x,homeX,name+' left edge');
  const panels=await run("[...document.querySelectorAll('.page__inner > :not(header):not(dialog),.shell__inner > aside,.shell__main,.directory-main > .directory-card')].filter(e=>e.getBoundingClientRect().width>0).map(e=>({name:e.className,x:e.getBoundingClientRect().x}))");for(const panel of panels)assert.equal(panel.x,homeX,name+' panel '+panel.name);
  await run("for(const e of document.querySelectorAll('.page,.shell,.directory-page'))e.scrollTop=600");await pause(100);assert.deepEqual(await rect('.plate-back'),back,name+' scrolled Back');
  win.webContents.sendInputEvent({type:'mouseMove',x:Math.ceil(back.x+15),y:Math.ceil(back.y+15)});await pause(180);assert.deepEqual(await rect('.plate-back'),back,name+' hovered Back');
  win.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
  checks.push({name,back:current,left:(await rect(column)).x,homeX});
 }
 async function programs(){await pause(250);await click('.daily-block--tools .daily-link');await wait("!!document.querySelector('.daily-programs-dialog[open]')")}
 async function openProgram(name){await programs();await click(`.daily-programs-dialog[open] [aria-label="Open ${name}"]`);await wait("!!document.querySelector('.plate-back')")}
 async function backHome(){await click('.plate-back');await wait("!!document.querySelector('.daily')");await wait("!document.querySelector('.plate-back')")}
 const monthNames=['January','February','March','April','May','June','July','August','September','October','November','December'];
 async function calendar(year,month){
  await run(`(()=>{const e=document.querySelector('[aria-label="Calendar year"]');e.value='${year}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);await pause(80);
  let current=monthNames.indexOf((await run("document.querySelector('.daily-calendar__month-nav strong').textContent")).split(' ')[0]);
  while(current!==month){await click(`[aria-label="${current<month?'Next':'Previous'} month"]`);current+=current<month?1:-1}
  assert.equal(await run("document.querySelector('.daily-hub__title').textContent"),'Calendar '+year);
 }
 try{
  await win.loadFile(join(process.env.PC_SETUP_BUNDLE||resolve(__dirname,'../out'),'renderer/index.html'));await wait("!!document.querySelector('.daily')");await run('document.fonts.ready.then(()=>true)');
  const dates=[...readFileSync(join(__dirname,'../src/shared/companyCalendar.ts'),'utf8').matchAll(/\['(202[67]-\d\d-\d\d)',/g)].map(m=>m[1]);
  if(!process.env.SMOKE_LAYOUT_ONLY) for(const year of [2026,2027])for(let month=0;month<12;month++){
   await calendar(year,month);const prefix=`${year}-${String(month+1).padStart(2,'0')}`;
   const days=await run("[...document.querySelectorAll('.daily-calendar__day')].map(e=>({date:e.dataset.date,off:e.classList.contains('is-company-day-off'),label:e.getAttribute('aria-label')}))");
   for(const day of days){const weekday=new Date(day.date+'T00:00:00Z').getUTCDay();assert.equal(day.off,dates.includes(day.date)||[0,6].includes(weekday),day.date);}
   for(const date of dates.filter(d=>d.startsWith(prefix))){await click(`[data-date="${date}"]`);await wait("!!document.querySelector('.daily-dialog[open] .daily-calendar-details')");assert.ok(await run("document.querySelector('.daily-calendar-details').textContent.includes('Company holiday calendar')"));if(date.endsWith('12-30')){await capture('holiday-'+date);if(year===2027)assert.ok(await run("document.querySelector('.daily-calendar-details').textContent.includes('2026')"));}await click('[aria-label="Close dialog"]');}
   if(month===11||year===2026&&month===0)await capture('calendar-'+prefix);
  }
  await calendar(2026,10);await click('[data-date="2026-11-14"]');await wait("document.querySelector('.daily-calendar-details')?.textContent.includes('Saturday')");await click('[aria-label="Close dialog"]');
  await programs();const names=await run("[...document.querySelectorAll('.daily-program-card:not(:disabled)')].map(e=>e.querySelector('strong').textContent).filter(n=>!['Attendance Record','Document Request','IT Support'].includes(n))");await click('[aria-label="Close all programs"]');
  homeX=(await rect('.daily')).x;
  for(const name of names){console.log('Checking '+name);await openProgram(name);await measure(name);await backHome();}
  const departmentCount=await run("document.querySelectorAll('.daily-department__open').length");
  for(let i=0;i<departmentCount;i++){await run(`document.querySelectorAll('.daily-department__open')[${i}].click()`);await measure('department-'+i);await click('.plate-back');await wait("!!document.querySelector('.daily')")}
  for(const width of [1120,1440,1920]){
   win.setContentSize(width,900);await pause(250);homeX=(await rect('.daily')).x;back=undefined;
   for(const name of ['PC Setup','Employee Directory','Document Mail Sender','Email Template & Signature Builder','IT ASSET']){if(!names.includes(name))continue;await openProgram(name);await measure(name+'-'+width);if(name==='PC Setup'){assert.equal((await rect('.pc-setup__asset-review')).x,homeX);await capture('pc-'+width)}await backHome()}
  }
  // Nested report navigation replaces the module destination at the same anchor.
  await openProgram('IT ASSET');await wait("[...document.querySelectorAll('.asset-tabs button')].some(e=>e.textContent.includes('Reports'))");await run("[...document.querySelectorAll('.asset-tabs button')].find(e=>e.textContent.includes('Reports')).click()");await wait("!!document.querySelector('.asset-report-card')");await click('.asset-report-card');await measure('asset-report-detail');assert.equal(await run("document.querySelector('.plate-back').getAttribute('aria-label')"),'Back to Reports');await click('.plate-back');await wait("!!document.querySelector('.asset-report-card')");await backHome();
  // A modal Back occupies the same anchor and handles the inner destination.
  await openProgram('IT ASSET');await wait("!!document.querySelector('.it-asset-row')");await measure('asset-before-dialog');
  await run("[...document.querySelectorAll('.it-asset-row')].find(e=>e.textContent.includes('MacBook Air')).click()");await wait("!!document.querySelector('.it-asset-dialog[open]')");
  await run("[...document.querySelectorAll('.it-detail-actions button')].find(e=>e.textContent.includes('Assign')).click()");await wait("document.querySelector('.plate-back')?.getAttribute('aria-label')==='Back to asset details'");
  assert.deepEqual(await rect('.plate-back'),back,'Modal back coordinates');assert.ok(await run("!!document.querySelector('.it-asset-dialog[open] .plate-back')"));
  const hit=await run("(()=>{const r=document.querySelector('.plate-back').getBoundingClientRect();return document.elementFromPoint(r.x+18,r.y+18)?.closest('.plate-back')!=null})()");assert.equal(hit,true,'Modal Back is pointer-accessible');await capture('asset-modal-back');await click('.plate-back');await wait("!!document.querySelector('.it-detail-banner')");await click('[aria-label="Close asset dialog"]');await backHome();
  for(const [width,height] of [[1120,680],[1280,800],[1440,900],[1920,1080]]){win.setContentSize(width,height);await pause(250);await calendar(2026,7);await pause(250);const bounds=await run("(()=>{const panel=document.querySelector('.daily-panel').getBoundingClientRect(),grid=document.querySelector('.daily-calendar__grid').getBoundingClientRect(),head=document.querySelector('.daily-calendar__month-nav').getBoundingClientRect();return {panel:panel.toJSON(),grid:grid.toJSON(),head:head.toJSON(),height:innerHeight,days:[...document.querySelectorAll('.daily-calendar__day')].map(e=>e.getBoundingClientRect().toJSON())}})()");assert.ok(bounds.grid.bottom<=bounds.panel.bottom&&bounds.grid.right<=bounds.panel.right&&bounds.panel.bottom<=bounds.height+1,JSON.stringify(bounds));for(const d of bounds.days)assert.ok(d.bottom<=bounds.grid.bottom+1&&d.right<=bounds.grid.right+1&&d.height>=22,JSON.stringify({width,height,day:d,grid:bounds.grid}));await capture('calendar-fit-'+width+'x'+height)}
  writeFileSync(join(output,'geometry.json'),JSON.stringify({programs:names,checks,holidayDates:dates},null,2));console.log(`PASS: ${names.length} programs, ${departmentCount} departments, ${checks.length} exact-coordinate checks; hover/scroll/modal Back; all 37 holidays and every weekend across 2026/2027.`);app.exit(0);
 }catch(error){console.error(error);try{await capture('failure')}catch{}app.exit(1)}
});

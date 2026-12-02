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
  for(const [width,height] of [[1120,680],[1280,800],[1440,900],[1920,1080]]){win.setContentSize(width,height);await pause(250);await calendar(2026,7);await pause(250);const bounds=await run("(()=>{const panel=document.querySelector('.daily-panel').getBoundingClientRect(),grid=document.querySelector('.daily-calendar__grid').getBoundingClientRect(),head=document.querySelector('.daily-calendar__month-nav').getBoundingClientRect();return {panel:panel.toJSON(),grid:grid.toJSON(),head:head.toJSON(),height:innerHeight,days:[...document.querySelectorAll('.daily-calendar__day')].map(e=>e.getBoundingClientRect().toJSON())}})()");assert.ok(bounds.grid.bottom<=bounds.panel.bottom&&bounds.grid.right<=bounds.panel.right&&bounds.panel.bottom<=bounds.height+1,JSON.stringify(bounds));for(const d of bounds.days)assert.ok(d.bottom<=bounds.grid.bottom+1&&d.right<=bounds.grid.right+1&&d.height>=22,JSON.stringify({width,height,day:d,grid:bounds.grid}));await capture('calendar-fit-'+width+'x'+height)}
  console.log('PASS: six-week calendar fits all day cells at 1120x680, 1280x800, 1440x900 and 1920x1080.');app.exit(0);
 }catch(error){console.error(error);try{await capture('failure')}catch{}app.exit(1)}
});

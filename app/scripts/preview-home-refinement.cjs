/** Offline Home visual review. Runs only the renderer with the browser fixture.
 * No application main process, credentials, office probes or real API calls. */
const { app, BrowserWindow, session } = require('electron')
const { join } = require('node:path')
const { mkdir, writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')
const output = join(__dirname, '../../output/home-refinement-20261123')
app.setPath('userData', join(app.getPath('temp'), `tcf-home-refinement-${Date.now()}`))
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const blocked = [], errors = []
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = /^(http|ws):\/\/127\.0\.0\.1:5199\//.test(details.url) || /^(data|blob):/.test(details.url)
    if (!allowed) blocked.push(details.url)
    callback({ cancel: !allowed })
  })
  const win = new BrowserWindow({ width: 1360, height: 843, show: false, frame: false,
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true } })
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
  const run = source => win.webContents.executeJavaScript(source)
  const settle = () => new Promise(resolve => setTimeout(resolve, 250))
  const waitFor = async selector => {
    for (let i = 0; i < 80; i++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return
      await settle()
    }
    throw new Error(`Missing ${selector}`)
  }
  const click = async selector => { await run(`document.querySelector(${JSON.stringify(selector)}).click()`); await settle() }
  const fill = async (selector, value) => {
    await run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', {bubbles:true})); })()`)
    await settle()
  }
  const layout = () => run(`(() => {
    const home = document.querySelector('.home');
    const selectors = '.daily-tool, .daily-department, .daily-panel, .daily-announcements, .daily-hub-actions';
    return { width:innerWidth, height:innerHeight, horizontalOverflow:home.scrollWidth > home.clientWidth + 1,
      verticalScroll:home.scrollHeight > home.clientHeight + 1,
      clipped:[...document.querySelectorAll(selectors)].filter(el => { const b=el.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth+1; }).map(el=>el.className),
      brokenImages:[...document.querySelectorAll('.daily img')].filter(el=>!el.complete || !el.naturalWidth).map(el=>el.src),
      calendarCells:document.querySelectorAll('.daily-calendar__day').length,
      calendarCellHeight:document.querySelector('.daily-calendar__day').getBoundingClientRect().height,
      video:(()=>{const v=document.querySelector('.daily-cosmic-logo video');return {ready:v.readyState,error:v.error?.message,time:v.currentTime}})() };
  })()`)
  const capture = async (width, height) => {
    win.setContentSize(width, height)
    await settle()
    await run('document.fonts.ready.then(() => true)')
    await run(`(async () => {
      const v=document.querySelector('.daily-cosmic-logo video');
      if(!v) return;
      v.pause();
      if(Math.abs(v.currentTime-1.5)<.01 && v.readyState>=2) return;
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,10000);
        v.addEventListener('seeked',()=>{clearTimeout(timeout);resolve();},{once:true});
        v.currentTime=1.5;
      });
    })()`)
    await settle()
    await writeFile(join(output, `home-${width}x${height}.png`), (await win.webContents.capturePage()).toPNG())
    const result = await layout()
    assert.equal(result.horizontalOverflow, false, JSON.stringify(result))
    assert.deepEqual(result.clipped, [], JSON.stringify(result))
    assert.deepEqual(result.brokenImages, [], JSON.stringify(result))
    assert.ok(result.calendarCellHeight >= 24, 'Calendar dates must keep a usable hit target')
    return result
  }
  try {
    await mkdir(output, {recursive:true})
    await win.loadURL('http://127.0.0.1:5199/')
    await waitFor('.signin-card')
    await run(`(async () => {
      const ok = value => ({ok:true,value});
      const {MODULES} = await import('/@fs/C:/Users/sakna/Desktop/autoEmail/app/src/shared/departments.ts');
      const {emptyHomeData,saveHomeData} = await import('/@fs/C:/Users/sakna/Desktop/autoEmail/app/src/shared/homeData.ts');
      const now = new Date().toISOString();
      const data = emptyHomeData();
      ['configuration-reminders','email-signature','new-employee-computers'].forEach((id,i)=>data.programUsage[id]={count:12-i,lastUsedAt:now});
      saveHomeData(localStorage,'preview-user',data);
      window.api.auth.login = async () => ok({user:{id:'preview-user',employeeId:'TH5002',name:'Surasak Nakngam',username:'preview-user',role:'IT',designation:'Senior',email:null,status:'Active',entityId:'entity_tcf'},signedInAt:now,expiresAt:null});
      const employees=window.api.organization.employees;
      window.api.organization.employees=async()=>{const result=await employees();result.value=result.value.map(e=>({...e,fullName:'Surasak Nakngam',firstName:'Surasak',lastName:'Nakngam',positionName:'Senior',externalPosition:'Senior',externalDepartment:'Information Technology',organizationUnitId:'unit-it'}));return result;};
      window.api.organization.catalog=async()=>ok({units:[{id:'unit-it',code:'IT',name:'Information Technology',type:'DEPARTMENT',parentId:null,depth:0,employeeCount:1}],positions:[]});
      const request=window.api.asset.request;
      window.api.asset.request=async args=>{
        if(args.path==='/app-control') return ok({disabled:[],enabled:MODULES.map(m=>m.id),access:Object.fromEntries(MODULES.map(m=>[m.id,'manage'])),matrix:[],catalog:[],department:'it',canManage:true});
        return request(args);
      };
      const {useAuth}=await import('/src/state/auth.ts');
      await useAuth.getState().login('HOME-DESIGN-PREVIEW','fixture-only');
    })()`)
    await waitFor('.daily-tool')
    await new Promise(resolve => setTimeout(resolve, 1800))
    for(let i=0;i<80;i++) {
      if(await run("document.querySelector('.daily-cosmic-logo video').readyState >= 2")) break
      await settle()
    }
    const sizes=[]
    for (const [width,height] of [[1360,843],[1440,900],[1280,720],[1000,800],[620,900],[390,844]]) sizes.push(await capture(width,height))
    await run("document.querySelector('.daily-hub').scrollIntoView({block:'start'})")
    await settle()
    await writeFile(join(output,'home-mobile-calendar.png'),(await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.home').scrollTop=0")
    win.setContentSize(1360,843); await settle()
    assert.equal(await run("document.querySelectorAll('.daily-department').length"),6)
    await click('.daily-block--tools .daily-link')
    await waitFor('.daily-programs-dialog[open]')
    await click('.daily-programs-dialog__head > button')
    await fill('.home-search--bar input','signature')
    assert.equal(await run("document.querySelectorAll('.daily-tool').length"),1)
    await fill('.home-search--bar input','no-match-qa')
    assert.equal(await run("document.querySelectorAll('.daily-tool').length"),0)
    await fill('.home-search--bar input','')
    await click('[aria-label="Next month"]')
    await click('[aria-label="Next month"]')
    const sixWeekLayout = await layout()
    assert.ok(sixWeekLayout.calendarCellHeight >= 24, JSON.stringify(sixWeekLayout))
    await writeFile(join(output,'home-six-week-calendar.png'),(await win.webContents.capturePage()).toPNG())
    await click('[aria-label="Previous month"]')
    await click('[aria-label="Previous month"]')
    await click('.daily-calendar__day')
    await waitFor('.daily-dialog[open]')
    await click('.daily-dialog .home-dialog__head > button')
    await click('[aria-label="Open Calendar menu"]')
    await waitFor('.daily-hub-menu-panel')
    await click('[aria-label="Open Calendar menu"]')
    await click('[aria-label="My Request"]')
    await waitFor('.daily-dialog[open]')
    await click('.daily-dialog .home-dialog__head > button')
    assert.equal(blocked.length,0,`Unexpected outbound request: ${blocked.join(', ')}`)
    const report={fixtureOnly:true,sizes,blockedRequests:blocked,consoleErrors:errors,checks:['six departments','all programs dialog','search match and empty state','month navigation','day dialog','calendar menu','request drafts dialog']}
    await writeFile(join(output,'visual-review.json'),JSON.stringify(report,null,2))
    console.log(JSON.stringify(report,null,2))
    app.exit(0)
  } catch(error) {
    await writeFile(join(output,'failure.png'),(await win.webContents.capturePage()).toPNG())
    console.error(error); console.error(errors); app.exit(1)
  }
})

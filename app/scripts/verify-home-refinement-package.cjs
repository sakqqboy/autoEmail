/** Render the installed Local archive with fixture-only preload; never start its main process. */
const {app,BrowserWindow,session}=require('electron')
const {join}=require('node:path')
const {writeFile}=require('node:fs/promises')
const assert=require('node:assert/strict')
const output=join(__dirname,'../../output/home-refinement-20261123')
const archive=join(process.env.LOCALAPPDATA,'Programs/TCF Connect Local/resources/app.asar')
app.setPath('userData',join(app.getPath('temp'),`tcf-home-package-${Date.now()}`))
app.commandLine.appendSwitch('force-device-scale-factor','1')
app.disableHardwareAcceleration()
process.env.SMOKE_VIEWER='it'
app.whenReady().then(async()=>{
  const blocked=[],errors=[]
  session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{
    const allowed=/^(file|data|blob):/.test(details.url)
    if(!allowed)blocked.push(details.url)
    callback({cancel:!allowed})
  })
  const win=new BrowserWindow({width:1440,height:900,frame:false,show:false,
    webPreferences:{offscreen:true,contextIsolation:true,sandbox:true,preload:join(__dirname,'smoke-ui-preload.cjs')}})
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message)})
  const run=code=>win.webContents.executeJavaScript(code)
  try{
    await win.loadFile(join(archive,'out/renderer/index.html'))
    for(let i=0;i<80;i++){
      if(await run("document.querySelectorAll('.daily-department').length===6"))break
      await new Promise(resolve=>setTimeout(resolve,200))
    }
    await run('document.fonts.ready.then(()=>true)')
    await new Promise(resolve=>setTimeout(resolve,1800))
    const result=await run(`(()=>({
      heading:document.querySelector('.profile-card__welcome > span')?.textContent,
      departments:document.querySelectorAll('.daily-department').length,
      surface:getComputedStyle(document.querySelector('.home')).getPropertyValue('--home-surface').trim(),
      workforcePosition:getComputedStyle(document.querySelector('.daily-workforce')).position,
      quickActionLabel:getComputedStyle(document.querySelector('.daily-hub-action > span')).visibility,
      horizontalOverflow:document.querySelector('.home').scrollWidth>document.querySelector('.home').clientWidth+1,
      brokenImages:[...document.querySelectorAll('.daily img')].filter(el=>!el.complete||!el.naturalWidth).length
    }))()`)
    assert.equal(result.heading,'Welcome to your workspace')
    assert.equal(result.departments,6)
    assert.equal(result.surface,'#0b2036')
    assert.equal(result.workforcePosition,'relative')
    assert.equal(result.quickActionLabel,'visible')
    assert.equal(result.horizontalOverflow,false)
    assert.equal(result.brokenImages,0)
    assert.deepEqual(blocked,[])
    assert.deepEqual(errors,[])
    await writeFile(join(output,'installed-local-preview.png'),(await win.webContents.capturePage()).toPNG())
    const report={archive,fixtureOnly:true,result,blockedRequests:blocked,consoleErrors:errors}
    await writeFile(join(output,'installed-renderer-review.json'),JSON.stringify(report,null,2))
    console.log(JSON.stringify(report,null,2));app.exit(0)
  }catch(error){console.error(error);console.error(errors);app.exit(1)}
})

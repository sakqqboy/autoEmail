// Exercise shipped main/preload/renderer using the isolated API TEST fixture.
const {app,BrowserWindow}=require('electron')
const {mkdtempSync,mkdirSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const assert=require('node:assert/strict')
const profile=mkdtempSync(join(tmpdir(),'tcf-it-issue-'))
app.setPath('appData',profile);mkdirSync(join(profile,'tcf-connect-local'));app.setPath('userData',join(profile,'tcf-connect-local'))
const installed=join(process.env.LOCALAPPDATA,'Programs','TCF Connect Local','resources','app.asar')
app.setAppPath(join(installed,'..','isolated-it-issue-harness'))
require(join(installed,'out','main','index.js'))
const pause=ms=>new Promise(r=>setTimeout(r,ms))
app.whenReady().then(async()=>{
  let window
  try{
    for(let n=0;n<100;n++){window=BrowserWindow.getAllWindows()[0];if(window)break;await pause(100)}
    assert.ok(window,'Desktop window did not open')
    const run=expression=>window.webContents.executeJavaScript(expression)
    const wait=async expression=>{for(let n=0;n<160;n++){if(await run(expression))return;await pause(250)}throw Error('UI deadline: '+expression)}
    const click=async(selector,label)=>{await run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.includes(${JSON.stringify(label)}));if(!e||e.disabled)throw Error('Missing enabled action '+${JSON.stringify(label)});e.click()})()`);await pause(150)}
    const field=async(container,label,value)=>run(`(()=>{const l=[...document.querySelectorAll(${JSON.stringify(container+' label')})].find(l=>l.firstChild.textContent.trim()===${JSON.stringify(label)});const e=l?.querySelector('input,select,textarea');if(!e)throw Error('Missing field '+${JSON.stringify(label)});const proto=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`)
    const shot=async name=>{await pause(500);writeFileSync(join(__dirname,'../out',name),(await window.webContents.capturePage()).toPNG())}
    const login=async name=>{
      await wait("!!document.querySelector('input[autocomplete=username]')")
      await wait("document.querySelector('.signin-card')?.getAttribute('aria-busy')==='false'")
      await run(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [selector,value] of [['input[autocomplete=username]',${JSON.stringify(name)}],['input[autocomplete=current-password]','local-smoke-only']]){const e=document.querySelector(selector);set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}))}})()`)
      await wait("!!document.querySelector('.signin-card button[type=submit]:not(:disabled)')")
      await run("document.querySelector('input[autocomplete=username]').closest('form').requestSubmit()")
      await wait("!document.querySelector('.signin-card') && !!document.querySelector('.home-profile')")
    }
    const open=async()=>{
      await wait("!!document.querySelector('.daily-department__open,.it-issues__scope')")
      // A new session may resume the same program after logout.
      if(!await run("!!document.querySelector('.it-issues__scope')")){
        await click('.daily-department__open','Systems, accounts and support');await wait("!!document.querySelector('.program-card--it-issue-report')")
        await click('.program-card--it-issue-report','IT Issue Case Report')
      }
      await wait("!!document.querySelector('.it-issues__scope')");await wait("!document.querySelector('.it-issues__list [role=status]')")
    }
    const logout=async()=>{await run("document.querySelector('.home-profile').open=true");await click('.home-profile__signout','Sign out');await wait("!!document.querySelector('input[autocomplete=username]')")}
    await login('ISSUE-HR');await open()
    assert.ok(await run("document.querySelector('.it-issues__scope').textContent.includes('My cases')"))
    await click('.it-issues__toolbar button','Report an issue')
    await field('.it-issues__new','Subject','Printer cannot print')
    await field('.it-issues__new','Category','PRINTER')
    await field('.it-issues__new','What happened?','The printer is unreachable from the HR workstation.')
    await pause(100);await run("document.querySelector('.it-issues__new').requestSubmit()")
    await wait("document.querySelector('.it-issues__detail h2')?.textContent==='Printer cannot print'")
    assert.equal(await run("!!document.querySelector('.it-issues__manage')"),false,'Reporter has no IT triage controls')
    await field('.it-issues__comment','Add a comment','The printer is powered on.')
    await pause(100);await run("document.querySelector('.it-issues__comment').requestSubmit()")
    await wait("document.querySelector('.it-issues__history').textContent.includes('The printer is powered on.')")
    await shot('it-issues-reporter.png')
    await logout();await login('ISSUE-IT');await open()
    assert.ok(await run("document.querySelector('.it-issues__scope').textContent.includes('IT queue')"))
    await click('.it-issues__row','Printer cannot print');await wait("!!document.querySelector('.it-issues__manage')")
    await field('.it-issues__manage','Status','IN_PROGRESS');await field('.it-issues__manage','Priority','HIGH')
    await field('.it-issues__manage','Work note / resolution','Checking the printer network connection.')
    await pause(100);await run("document.querySelector('.it-issues__manage').requestSubmit()")
    await wait("document.querySelector('.it-issues__history').textContent.includes('Checking the printer network connection.')")
    await field('.it-issues__manage','Status','RESOLVED');await pause(100)
    assert.equal(await run("document.querySelector('.it-issues__manage').checkValidity()"),false,'Resolution required')
    await field('.it-issues__manage','Work note / resolution','Restored the printer connection.')
    await pause(100);await run("document.querySelector('.it-issues__manage').requestSubmit()")
    await wait("document.querySelector('.it-issues__detail>header').textContent.includes('Resolved')")
    await shot('it-issues-it-resolved.png')
    window.setSize(1120,800);await pause(250)
    assert.ok(await run("document.querySelector('.it-issues').scrollWidth<=document.querySelector('.it-issues').clientWidth+1"),'No horizontal overflow')
    await logout();await login('ISSUE-HR');await open();await click('.it-issues__row','Printer cannot print')
    await wait("document.querySelector('.it-issues__history')?.textContent.includes('Restored the printer connection.')")
    assert.equal(await run("!!document.querySelector('.it-issues__manage')"),false)
    await shot('it-issues-reporter-resolved.png')
    console.log('PASS installed IT issues: reporter creates/comments, IT triages/resolves with resolution note, reporter follows shared history, role controls and compact viewport. TEST data only.')
    app.exit(0)
  }catch(error){console.error(error);if(window)writeFileSync(join(__dirname,'../out/it-issues-failure.png'),(await window.webContents.capturePage()).toPNG());app.exit(1)}
})

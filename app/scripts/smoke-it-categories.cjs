// Packaged renderer QA with the established isolated fixture preload; no business writes.
const { app, BrowserWindow } = require('electron')
const { join, resolve } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
process.env.SMOKE_VIEWER = 'it'
const root = resolve(__dirname, '..')
const output = resolve(root, '../output/it-categories-0.6.55')
const bundle = process.env.IT_CATEGORY_BUNDLE || join(root, 'out')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'tcf-it-categories-')))
app.commandLine.appendSwitch('force-prefers-reduced-motion')
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 1000, useContentSize: true, show: false,
    webPreferences: { preload: join(__dirname, 'smoke-ui-preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false } })
  const run = source => Promise.race([win.webContents.executeJavaScript(source), new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error(`Renderer did not respond: ${source}`)), 10000); timer.unref()
  })])
  const pause = () => new Promise(resolve => setTimeout(resolve, 100))
  const wait = async expression => {
    for (let attempt = 0; attempt < 120; attempt++) { if (await run(expression)) return; await pause() }
    throw new Error(`Timed out: ${expression}`)
  }
  const shot = async name => {
    win.webContents.invalidate(); await pause()
    writeFileSync(join(output, name), (await win.webContents.capturePage()).toPNG())
  }
  const search = async value => {
    await run(`(() => {const input=document.querySelector('.it-programs__search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await pause()
  }
  try {
    mkdirSync(output, { recursive: true })
    await win.loadFile(join(bundle, 'renderer/index.html'))
    await wait("!!document.querySelector('.daily-departments')")
    await run("[...document.querySelectorAll('.daily-department__open')].find(e=>e.textContent.includes('Systems, accounts and support')).click()")
    await wait("document.querySelectorAll('.it-category-entrance').length===5")
    await wait("[...document.querySelectorAll('.it-category-entrance img')].every(img=>img.complete&&img.naturalWidth>0)")
    await run('document.fonts.ready.then(()=>true)')
    const artLayout=await run("[...document.querySelectorAll('.it-category-entrance')].map(card=>{const img=card.querySelector('img'),art=img.parentElement,title=card.querySelector('strong');return {image:img.getBoundingClientRect().toJSON(),art:art.getBoundingClientRect().toJSON(),title:title.getBoundingClientRect().toJSON(),imageHeight:getComputedStyle(img).height,artHeight:getComputedStyle(art).height,display:getComputedStyle(art).display}})")
    assert.ok(artLayout.every(item=>item.image.bottom<=item.title.top),JSON.stringify(artLayout))
    const order = ['network','email','support','access','people']
    assert.deepEqual(await run("[...document.querySelectorAll('.it-category-entrance')].map(e=>e.getAttribute('aria-controls').replace('it-category-panel-',''))"), order)
    assert.deepEqual(await run("[...document.querySelectorAll('.it-category-entrance strong')].map(e=>e.textContent)"), ['Network & System','Email & Documents','IT Support & Equipment','Program Permission','People and Announcement'])
    assert.equal(await run("document.querySelectorAll('.it-category-section .program-card').length"), 0)
    assert.equal(await run("document.querySelectorAll('.it-category-entrance[aria-expanded=true]').length"), 0)
    assert.ok(await run("[...document.querySelectorAll('.it-category-entrance')].every(e=>getComputedStyle(e).boxShadow==='none'&&getComputedStyle(e.querySelector('img')).filter==='none')"))
    assert.equal(await run("document.querySelectorAll('.requests-strip .request-action').length"), 2)
    await shot('desktop.png')
    const programs = []
    for (const id of order) {
      await run(`document.querySelector('.it-category-entrance--${id}').click()`)
      await wait(`document.querySelector('.it-category-entrance--${id}').getAttribute('aria-expanded')==='true'`)
      assert.deepEqual(await run("[...document.querySelectorAll('.it-category-section:not([hidden])')].map(e=>e.id)"), [`it-category-panel-${id}`])
      programs.push(...await run("[...document.querySelectorAll('.it-category-section .program-card strong')].map(e=>e.textContent)"))
      await run(`document.querySelector('#it-category-${id}').closest('section').querySelector('.it-category-section__back').click()`)
      assert.ok(await run(`document.activeElement.classList.contains('it-category-entrance--${id}')`))
      assert.equal(await run("document.querySelectorAll('.it-category-section .program-card').length"), 0)
    }
    assert.equal(programs.length, 12)
    assert.equal(new Set(programs).size, 12)
    assert.ok(!programs.includes('Email for New Employee'))
    console.log('PASS: default collapsed, order and category click/hide')
    // Native keyboard activation must both open and close the disclosure.
    win.show(); win.focus(); win.webContents.focus(); await pause()
    await run("document.querySelector('.it-category-entrance--network').focus()")
    for (const expanded of ['true','false']) {
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'})
      win.webContents.sendInputEvent({type:'char',keyCode:'\r'})
      win.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'})
      await wait(`document.querySelector('.it-category-entrance--network').getAttribute('aria-expanded')==='${expanded}'`)
    }
    console.log('PASS: native keyboard toggle')
    for (const [query, expected] of [['รหัสผ่าน','Reset email password'],['เครื่องพิมพ์','Network Monitor'],['SIGNATURE','Email Template & Signature Builder']]) {
      await search(query)
      assert.equal(await run("document.querySelectorAll('.it-category-section .program-card').length"), 0)
      await run("document.querySelector('.it-category-entrance').click()")
      await pause()
      assert.deepEqual(await run("[...document.querySelectorAll('.it-category-section .program-card strong')].map(e=>e.textContent)"), [expected])
    }
    await shot('search.png')
    console.log('PASS: English/Thai search')
    await search('no-such-program')
    assert.equal(await run("document.querySelector('.it-programs__empty strong').textContent"), 'No matching programs')
    await run("document.querySelector('[aria-label=\"Clear program search\"]').click()")
    await wait("document.querySelectorAll('.it-category-entrance').length===5")
    assert.equal(await run("document.activeElement.getAttribute('aria-label')"), 'Search IT programs')
    assert.equal(await run("document.querySelectorAll('.it-category-section .program-card').length"), 0)
    // Selecting a different category replaces the open section without a manual close.
    for (const id of order) {
      await run(`document.querySelector('.it-category-entrance--${id}').click()`)
      await wait(`document.querySelector('.it-category-entrance--${id}').getAttribute('aria-expanded')==='true'`)
      assert.equal(await run("document.querySelectorAll('.it-category-entrance[aria-expanded=true]').length"), 1)
      assert.deepEqual(await run("[...document.querySelectorAll('.it-category-section:not([hidden])')].map(e=>e.id)"), [`it-category-panel-${id}`])
      assert.ok(await run("[...document.querySelectorAll('.it-category-section[hidden]')].every(e=>e.querySelectorAll('.program-card').length===0)"))
      if (id === 'network' || id === 'email') await shot(`${id}-expanded.png`)
    }
    console.log('PASS: switching categories hides the previous programs')
    await run("document.querySelector('.it-category-entrance--support').click()")
    await wait("document.querySelectorAll('.it-category-section .program-card').length===4")
    await run("document.querySelector('.department-page .page').scrollTop=0")
    await shot('selected-category.png')
    const layouts=[]
    for (const width of [1280, 900, 600]) {
      win.setContentSize(width, 1000); await pause()
      const layout=await run("(()=>{const elements=[...document.querySelectorAll('.it-category-entrance,.it-category-section .program-card')];return {width:innerWidth,overflow:elements.some(e=>{const r=e.getBoundingClientRect();return r.left<0||r.right>innerWidth}),columns:getComputedStyle(document.querySelector('.it-category-entrances')).gridTemplateColumns.split(' ').length}})()")
      assert.equal(layout.overflow,false,JSON.stringify(layout)); layouts.push(layout)
      assert.ok(await run("[...document.querySelectorAll('.it-category-entrance')].every(card=>card.querySelector('img').getBoundingClientRect().bottom<=card.querySelector('strong').getBoundingClientRect().top)"),'Artwork fits above the title at every width')
      await run("document.querySelector('.department-page .page').scrollTop=0")
      await shot(`width-${width}.png`)
    }
    win.setContentSize(1440, 1000); await pause()
    await run("document.querySelector('.programs-panel__all').click()")
    await wait("!!document.querySelector('.department-apps-dialog[open]')")
    assert.equal(await run("document.querySelectorAll('.department-apps-dialog[open] .department-apps-dialog__group').length"),6)
    await run("document.querySelector('[aria-label=\"Close all system apps\"]').click()")
    await run("document.querySelector('.it-category-entrance--access').click()")
    await wait("!!document.querySelector('.it-category-section .program-card--app-control')")
    await run("document.querySelector('.it-category-section .program-card--app-control').click()")
    await wait("!document.querySelector('.department-page')")
    assert.ok(await run("document.body.textContent.includes('App control')"))
    writeFileSync(join(output,'verification.json'),JSON.stringify({bundle,programs,layouts,checks:['requested category order and names','all programs collapsed by default','five matte category images loaded without CSS shadows','all 12 programs reachable across categories','requests preserved','only one category open; switching hides and removes previous programs','hide return focus and same-category close','keyboard open and close','English and Thai search stays collapsed until clicked','empty results and clear resets disclosures','all apps dialog','App control navigation'],passed:true},null,2))
    console.log('PASS: IT categories, search, navigation, images and responsive layout; '+output)
    app.exit(0)
  } catch(error) { console.error(error); await shot('failure.png'); app.exit(1) }
})

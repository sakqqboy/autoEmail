/** Visual/layout regression check for the department workspace. */
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')

const root = join(__dirname, '..')
const targetDepartment = process.env.DEPARTMENT_QA || 'HR'
const screenshotName = targetDepartment === 'HR'
  ? 'department-layout-2048.png'
  : `department-layout-${targetDepartment.toLowerCase()}-2048.png`
app.setPath('userData', mkdtempSync(join(tmpdir(), 'tcf-department-layout-')))
app.commandLine.appendSwitch('force-prefers-reduced-motion')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 2048,
    height: 1098,
    useContentSize: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, 'smoke-ui-preload.cjs'),
      contextIsolation: true,
      sandbox: true
    }
  })
  const run = async (source) => {
    try { return await win.webContents.executeJavaScript(source) }
    catch (error) { console.error('Renderer script:', source); throw error }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 180))
  const waitFor = async (source) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(source)) return
      await settle()
    }
    throw new Error(`Timed out: ${source}`)
  }

  try {
    await win.loadFile(join(root, 'out/renderer/index.html'))
    await waitFor("!!document.querySelector('.daily-departments')")
    await run(`([...document.querySelectorAll('.daily-department')].find((card) => card.textContent.includes(${JSON.stringify(targetDepartment)}))?.querySelector('button')).click()`)
    await waitFor("!!document.querySelector('.department-page')")
    await waitFor(`document.querySelectorAll('.programs-panel .program-card').length >= ${targetDepartment === 'IT' ? 2 : 5}`)
    const departmentId = targetDepartment.toLowerCase()
    const internalPlacement = await run(`(() => {
      const id = ${JSON.stringify(departmentId)}
      const announcement = !!document.querySelector('.program-group--internal .program-card--announcement-' + id)
      const misplaced = ['asset-', 'announcement-'].some(prefix =>
        !!document.querySelector('.program-group--service .program-card--' + prefix + id))
      return announcement && !misplaced
    })()`)
    assert.equal(internalPlacement, true, 'Visible ASSET and Announcement cards must appear with department-only programs')
    await run('document.fonts.ready.then(() => true)')
    await settle()

    const layout = await run(`(() => {
      const header = getComputedStyle(document.querySelector('.portal-header'))
      const back = document.querySelector('.page__back').getBoundingClientRect()
      const panel = getComputedStyle(document.querySelector('.programs-panel'))
      const internalCard = document.querySelector('.program-group--internal .program-card')
      const internal = internalCard ? getComputedStyle(internalCard) : null
      const serviceCard = document.querySelector('.program-group--service .program-card')
      const service = serviceCard ? getComputedStyle(serviceCard) : null
      const request = document.querySelector('.requests-strip').getBoundingClientRect()
      const members = document.querySelector('.members-panel').getBoundingClientRect()
      const cards = [...document.querySelectorAll('.programs-panel .program-card')].map((card) => card.getBoundingClientRect())
      return {
        headerBorder: header.borderBottomWidth,
        backLeft: back.left,
        panelBorder: panel.borderTopWidth,
        panelBackground: panel.backgroundColor,
        internalEdge: internal?.borderTopColor,
        internalVariable: internal?.getPropertyValue('--program-card-edge').trim(),
        internalClass: internalCard?.className,
        internalMatches: internalCard?.matches('.programs-panel .program-group--internal .program-card'),
        serviceEdge: service?.borderTopColor,
        alignedTop: Math.abs(request.top - members.top),
        requestArtwork: document.querySelector('.requests-strip__icon img')?.complete,
        itIssueCardVisible: !!document.querySelector('.program-card--it-issue-report'),
        itIssueArtwork: document.querySelector('.program-card--it-issue-report img')?.complete,
        firstRow: cards.slice(0, 4).map((card) => Math.round(card.top)),
        cardOverflow: cards.some((card) => card.left < 0 || card.right > innerWidth)
      }
    })()`)

    assert.equal(layout.headerBorder, '0px')
    assert.ok(layout.backLeft >= 8 && layout.backLeft <= 24, JSON.stringify(layout))
    assert.equal(layout.panelBorder, '0px')
    assert.equal(layout.panelBackground, 'rgba(0, 0, 0, 0)')
    if (layout.internalEdge) {
      if (layout.serviceEdge) assert.notEqual(layout.internalEdge, layout.serviceEdge)
      assert.equal(layout.internalEdge, 'rgb(74, 167, 187)', JSON.stringify(layout))
    }
    assert.ok(layout.alignedTop < 1, JSON.stringify(layout))
    assert.equal(layout.requestArtwork, true)
    if (targetDepartment === 'IT' && layout.itIssueCardVisible) assert.equal(layout.itIssueArtwork, true)
    assert.equal(new Set(layout.firstRow).size, 1)
    assert.equal(layout.cardOverflow, false)
    mkdirSync(join(root, 'out'), { recursive: true })
    if (process.env.DEPARTMENT_QA_NARROW === '1') {
      win.setContentSize(711, 800)
      await settle()
    }
    if (process.env.DEPARTMENT_QA_VISIBLE === '1') win.showInactive()

    await run("document.querySelector('.portal-header .home-profile summary').click()")
    await settle()
    assert.equal(await run("document.querySelector('.portal-header .home-profile').open"), true)
    assert.equal(await run(`(() => {
      const menu = document.querySelector('.portal-header .home-profile__menu')
      const box = menu.getBoundingClientRect()
      return document.elementFromPoint(box.right - 20, box.top + 70)?.closest('.home-profile__menu') === menu
    })()`), true, 'the profile menu should stay above the department content')
    assert.equal(await run(`(() => {
      const color = getComputedStyle(document.querySelector('.portal-header .home-profile__menu button')).color
      return color === getComputedStyle(document.querySelector('.portal-header__brand')).color
    })()`), true, 'profile actions should have readable text on the dark menu')
    win.webContents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.equal(await run("document.querySelector('.portal-header .home-profile').open"), true,
      'the profile menu should stay open while inspected')
    writeFileSync(join(root, 'out', `department-profile-${targetDepartment.toLowerCase()}.png`),
      (await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.portal-header .home-profile summary').click()")

    await run("document.querySelector('.portal-header__account .home-notifications').click()")
    await new Promise((resolve) => setTimeout(resolve, 350))
    assert.equal(await run("!!document.elementFromPoint(40, 35)?.closest('.chat-dock')"), true,
      'the chat panel should cover the header where they overlap')
    const scrimHit = await run(`(() => {
      const element = document.elementFromPoint(innerWidth - 20, 35)
      return { tag: element?.tagName, className: String(element?.className),
        overlay: !!element?.closest('.chat-scrim, .chat-dock') }
    })()`)
    assert.equal(scrimHit.overlay, true,
      `the chat overlay should cover the rest of the header: ${JSON.stringify(scrimHit)}`)
    const chatHeading = await run(`(() => {
      const box = document.querySelector('.chat-list').getBoundingClientRect()
      const element = document.elementFromPoint(box.left + 20, box.top + 20)
      return { top: box.top, hit: String(element?.className),
        visible: !!element?.closest('.chat-list') }
    })()`)
    assert.equal(chatHeading.visible && chatHeading.top < 20, true,
      `the chat heading should be visible from the top of the dock: ${JSON.stringify(chatHeading)}`)
    writeFileSync(join(root, 'out', `department-chat-${targetDepartment.toLowerCase()}.png`),
      (await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.chat-scrim').click()")

    await run("document.querySelectorAll('.portal-header__account .home-notifications')[1].click()")
    await waitFor("document.querySelector('.home-dialog')?.matches(':modal')")
    assert.equal(await run("!!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.home-dialog')"), true,
      'the notifications dialog should remain above the page header')
    writeFileSync(join(root, 'out', `department-dialog-${targetDepartment.toLowerCase()}.png`),
      (await win.webContents.capturePage()).toPNG())
    await run("document.querySelector('.home-dialog__head button').click()")

    if (process.env.DEPARTMENT_QA_NARROW === '1') {
      win.setContentSize(2048, 1098)
      await settle()
    }
    writeFileSync(join(root, 'out', screenshotName), (await win.webContents.capturePage()).toPNG())
    console.log('PASS:', layout)
    app.exit(0)
  } catch (error) {
    console.error(error)
    mkdirSync(join(root, 'out'), { recursive: true })
    writeFileSync(join(root, 'out/department-layout-error.txt'), String(error?.stack || error))
    writeFileSync(join(root, 'out/department-layout-failure.png'), (await win.webContents.capturePage()).toPNG())
    app.exit(1)
  }
})

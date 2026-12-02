/** Visual and structural smoke test for the Phase 10 Reports screen. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync, mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')

if (!app) { console.error('Run under Electron, not Node.'); process.exit(1) }
const root = join(__dirname, '..')
const address = process.env.TCF_PREVIEW_URL || 'http://127.0.0.1:5199/'
app.setPath('userData', mkdtempSync(join(tmpdir(), 'tcf-reports-')))
app.commandLine.appendSwitch('force-prefers-reduced-motion')

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 900, useContentSize: true, show: false, paintWhenInitiallyHidden: true,
    backgroundColor: '#081b2e', webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, offscreen: true } })
  const errors = []
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message) })
  const evaluate = (code) => win.webContents.executeJavaScript(code)
  const waitFor = async (code) => {
    const end = Date.now() + 15000
    while (Date.now() < end) { if (await evaluate(code)) return; await new Promise((resolve) => setTimeout(resolve, 60)) }
    throw new Error(`Timed out: ${code}`)
  }
  const clickText = async (selector, label) => {
    await evaluate(`(() => { const n=[...document.querySelectorAll(${JSON.stringify(selector)})].find((x)=>x.textContent.includes(${JSON.stringify(label)})); if(!n) throw new Error('Missing ${label}'); n.click() })()`)
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  try {
    await win.loadURL(address)
    await waitFor(`!!document.querySelector('.signin-card')`)
    await evaluate(`(() => { const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; for(const [s,v] of [['input[autocomplete="username"]','TH5002'],['input[autocomplete="current-password"]','preview']]) { const i=document.querySelector(s); set.call(i,v); i.dispatchEvent(new Event('input',{bubbles:true})) } document.querySelector('.signin-card').requestSubmit() })()`)
    await waitFor(`document.querySelectorAll('.daily-department').length === 5`)
    await clickText('.daily-department__open', 'IT')
    await waitFor(`document.querySelector('.dept-pinned__open')?.textContent.includes('IT ASSET')`)
    await clickText('.dept-pinned__open', 'IT ASSET')
    await waitFor(`[...document.querySelectorAll('.asset-tab')].some((n)=>n.textContent.includes('Reports'))`)
    await clickText('.asset-tab', 'Reports')
    await waitFor(`document.querySelectorAll('.asset-report-card').length === 6`)
    await clickText('.asset-report-card', 'Low stock')
    await waitFor(`document.querySelectorAll('.asset-report__table tbody tr').length === 4`)
    await evaluate(`document.fonts.ready.then(() => true)`)
    const probe = await evaluate(`({
      title: document.querySelector('#asset-report-title')?.textContent,
      rows: document.querySelectorAll('.asset-report__table tbody tr').length,
      exports: [...document.querySelectorAll('.asset-report__exports button')].map((n)=>n.textContent.trim()),
      outOfStock: document.querySelectorAll('.asset-report__status--out').length,
      pageOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      tableScrolls: document.querySelector('.asset-report__table')?.scrollWidth >= document.querySelector('.asset-report__table')?.clientWidth
    })`)
    if (probe.title !== 'Low stock' || probe.rows !== 4 || probe.exports.length !== 3 || probe.outOfStock !== 1 || probe.pageOverflowX) throw new Error(`Unexpected Reports screen: ${JSON.stringify(probe)}`)
    writeFileSync(join(root, 'out', 'asset-reports-low-stock.png'), (await win.webContents.capturePage()).toPNG())
    console.log(JSON.stringify(probe, null, 2))
    console.log('PASS: Reports layout, low-stock preview and export controls. Screenshot: out/asset-reports-low-stock.png')
    if (errors.length) throw new Error(errors.join('\n'))
    app.exit(0)
  } catch (error) {
    writeFileSync(join(root, 'out', 'asset-reports-failure.png'), (await win.webContents.capturePage()).toPNG())
    console.error(error); app.exit(1)
  }
})

/** Visual and structural smoke test for the Phase 9 Counts screen. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const { writeFileSync, mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')

if (!app) {
  console.error('Run under Electron, not Node. Unset ELECTRON_RUN_AS_NODE.')
  process.exit(1)
}

const root = join(__dirname, '..')
const address = process.env.TCF_PREVIEW_URL || 'http://127.0.0.1:5199/'
app.setPath('userData', mkdtempSync(join(tmpdir(), 'tcf-counts-')))
app.commandLine.appendSwitch('force-prefers-reduced-motion')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    useContentSize: true,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#081b2e',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, offscreen: true }
  })
  const errors = []
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message) })
  const evaluate = (code) => win.webContents.executeJavaScript(code)
  const waitFor = async (code) => {
    const end = Date.now() + 15000
    while (Date.now() < end) {
      if (await evaluate(code)) return
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    throw new Error(`Timed out: ${code}`)
  }
  const clickText = async (selector, text) => {
    await evaluate(`(() => { const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.textContent.includes(${JSON.stringify(text)})); if (!node) throw new Error('Missing ${text}'); node.click() })()`)
    await new Promise((resolve) => setTimeout(resolve, 120))
  }

  try {
    await win.loadURL(address)
    await waitFor(`!!document.querySelector('.signin-card')`)
    await evaluate(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; for (const [selector, value] of [['input[autocomplete="username"]', 'TH5002'], ['input[autocomplete="current-password"]', 'preview']]) { const input = document.querySelector(selector); set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) } document.querySelector('.signin-card').requestSubmit() })()`)
    await waitFor(`document.querySelectorAll('.daily-department').length === 6`)
    await clickText('.daily-department__open', 'IT')
    await waitFor(`document.querySelector('.dept-pinned__open')?.textContent.includes('IT ASSET')`)
    await clickText('.dept-pinned__open', 'IT ASSET')
    await waitFor(`[...document.querySelectorAll('.asset-tab')].some((node) => node.textContent.includes('Counts'))`)
    await clickText('.asset-tab', 'Counts')
    await waitFor(`document.querySelectorAll('.asset-counts tbody tr').length === 2`)
    await evaluate(`document.fonts.ready.then(() => true)`)

    const probe = await evaluate(`({
      title: document.querySelector('.asset-counts__title h2')?.textContent,
      status: document.querySelector('.asset-count-summary .asset-state')?.textContent,
      differences: document.querySelectorAll('.asset-counts tbody tr').length,
      reasons: document.querySelectorAll('.asset-count-reason select').length,
      trackedPieces: document.querySelectorAll('.asset-count-pieces label').length,
      approveDisabled: document.querySelector('.asset-commit')?.disabled,
      pageOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      tableScrolls: [...document.querySelectorAll('.asset-table-wrap')].every((node) => node.scrollWidth >= node.clientWidth)
    })`)
    if (probe.title !== 'Monthly counts' || probe.status?.trim() !== 'review' || probe.differences !== 2 || probe.reasons !== 2 || probe.trackedPieces !== 4 || probe.pageOverflowX) {
      throw new Error(`Unexpected Counts screen: ${JSON.stringify(probe)}`)
    }
    writeFileSync(join(root, 'out', 'asset-counts-review.png'), (await win.webContents.capturePage()).toPNG())
    console.log(JSON.stringify(probe, null, 2))
    console.log('PASS: Counts review layout and tracked-piece controls. Screenshot: out/asset-counts-review.png')
    if (errors.length) throw new Error(errors.join('\n'))
    app.exit(0)
  } catch (error) {
    writeFileSync(join(root, 'out', 'asset-counts-failure.png'), (await win.webContents.capturePage()).toPNG())
    console.error(error)
    app.exit(1)
  }
})

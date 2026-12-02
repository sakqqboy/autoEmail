/**
 * Rasterises the TCG Workspace logo for use in the email.
 *
 *   electron scripts/render-logo.cjs
 *
 * Mail clients do not render SVG — Outlook and Gmail strip it — so the logo
 * has to ship as a PNG. It is drawn at twice its display size so it stays
 * sharp on a high-density screen, and on the card's own fill rather than a
 * transparent background — an offscreen capture of a transparent window comes
 * back empty.
 *
 * That baked-in background is why there is more than one of these. The link
 * card takes its colours from the template around it, and a logo rendered on
 * HR's cream shows as a cream rectangle on Surasak's purple card. One PNG per
 * card colour, named in that template's `<accent logo=…>`.
 *
 * Run this again if `assets/tcg-workspace-logo.svg` is ever replaced, or when
 * a new template arrives with a card colour not in the list below.
 */
const { join } = require('node:path')
const { readFile, writeFile } = require('node:fs/promises')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
if (!app) {
  console.error('Run under Electron. Unset ELECTRON_RUN_AS_NODE.')
  process.exit(1)
}

/** Width the logo is shown at in the email, in CSS pixels. */
const DISPLAY_WIDTH = 150

/**
 * The size the PNG is written at, and why it is stated rather than computed.
 *
 * `capturePage` returns at the display's scale factor, so this script produced
 * a different file on a different monitor — 490x106 on the machine the shipped
 * logo was made on, 326x71 on the next one. Rendering large and resizing down
 * to a fixed size makes the output the same everywhere, and keeps every ground
 * pixel-for-pixel the same as the cream one already in use.
 */
const OUTPUT = { width: 490, height: 106 }

/**
 * One entry per link-card fill in use. `background` must equal the `card` of
 * the template that names the `file` — see `HR_ACCENT` in
 * `core/template/compose.ts` and each template's own `<accent>` element.
 */
const GROUNDS = [
  { file: 'tcg-workspace-logo.png', background: '#FFF7F0' },
  { file: 'tcg-workspace-logo-it.png', background: '#F4F2FB' }
]

app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const svg = await readFile(join(root, 'assets', 'tcg-workspace-logo.svg'), 'utf-8')

  if (!/viewBox="0 0 [\d.]+ [\d.]+"/.test(svg)) {
    throw new Error('the logo has no viewBox to scale from')
  }

  // One window, repainted between captures. A second offscreen window loading
  // a data: URL comes back ERR_FAILED, so the loop moves the colour rather
  // than the window.
  const win = new BrowserWindow({
    width: OUTPUT.width,
    height: OUTPUT.height,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: GROUNDS[0].background,
    frame: false,
    webPreferences: { offscreen: true }
  })

  await win.loadURL(
    'data:text/html;charset=utf-8,' +
      encodeURIComponent(
        `<html><head><meta charset="utf-8"><style>
           html,body{margin:0;padding:0;}
           svg{display:block;width:${OUTPUT.width}px;height:${OUTPUT.height}px;}
         </style></head><body>${svg}</body></html>`
      )
  )

  for (const ground of GROUNDS) {
    await win.webContents.executeJavaScript(
      `document.documentElement.style.background = ${JSON.stringify(ground.background)};` +
        `document.body.style.background = ${JSON.stringify(ground.background)};`
    )
    await new Promise((r) => setTimeout(r, 600))

    const image = (await win.webContents.capturePage()).resize({
      width: OUTPUT.width,
      height: OUTPUT.height,
      quality: 'best'
    })
    const out = join(root, 'templates', ground.file)
    await writeFile(out, image.toPNG())

    console.log(
      `wrote ${out} — ${OUTPUT.width}x${OUTPUT.height} on ${ground.background} ` +
        `(shown at ${DISPLAY_WIDTH}px wide)`
    )
  }

  app.exit(0)
})

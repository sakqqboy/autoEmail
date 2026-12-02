// Renders the <Department> ASSET artwork to PNG masters with a transparent
// ground, using Chrome — the same engine that draws it inside TCF Connect.
//
//   node render-art.mjs            4K masters (3840 × 3840) of every label
//   node render-art.mjs 1000       any other size, e.g. for a quick look
//
// Writes design/art/<label>-<size>.png.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const { assetArt } = require('./asset-art.js')

const SIZE = Number(process.argv[2] ?? 3840)
const OUT = join(here, 'art')
const CHROME = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
if (!CHROME) throw new Error('Chrome or Edge is needed to render the artwork.')

// The department names as TCF Connect shows them, plus the module's own name.
export const LABELS = ['TCF ASSET', 'Accounting ASSET', 'HR ASSET', 'IT ASSET', 'Legal ASSET', 'M&A ASSET']

const font = readFileSync(join(here, '..', '..', 'app', 'node_modules', '@fontsource', 'ibm-plex-sans', 'files', 'ibm-plex-sans-latin-600-normal.woff2')).toString('base64')
const work = join(tmpdir(), `tcf-asset-art-${process.pid}`)
mkdirSync(work, { recursive: true })
mkdirSync(OUT, { recursive: true })

try {
  for (const label of LABELS) {
    const page = join(work, 'art.html')
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>
      @font-face { font-family: 'IBM Plex Sans'; font-weight: 600; src: url(data:font/woff2;base64,${font}) format('woff2'); }
      html, body { margin: 0; background: transparent; }
      svg { display: block; width: ${SIZE}px; height: ${SIZE}px; }
    </style>${assetArt(label)}`)
    const file = join(OUT, `${label.toLowerCase().replace(/&/g, '').replace(/\s+/g, '-')}-${SIZE}.png`)
    execFileSync(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--window-size=${SIZE},${SIZE}`, '--default-background-color=00000000', '--virtual-time-budget=2000',
      `--user-data-dir=${join(work, 'profile')}`, `--screenshot=${file}`, pathToFileURL(page).href
    ], { stdio: 'ignore' })
    console.log(file)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

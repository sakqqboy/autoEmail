/**
 * Launch smoke test.
 *
 * Boots the built renderer behind the real preload bridge, asserts that the
 * shell actually rendered and that the IPC surface arrived, writes a
 * screenshot, and exits non-zero if anything is missing.
 *
 *   npm run smoke
 *
 * CommonJS on purpose: Electron's own module cannot be ESM-imported from a
 * plain script entry, so this file uses require().
 *
 * This checks that the application comes up — it is not a substitute for the
 * unit tests, which cover behaviour.
 */

const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')

if (!app) {
  console.error(
    'This script must run under Electron, not Node. ' +
      'ELECTRON_RUN_AS_NODE is set in this shell - unset it and run again.'
  )
  process.exit(1)
}

const shotPath = process.env['SMOKE_SHOT'] ?? join(root, 'out', 'smoke.png')

/** Assertions run inside the renderer, where the real DOM is. */
const PROBE = `(() => {
  const steps = [...document.querySelectorAll('.step__label')].map((n) => n.textContent)
  const active = document.querySelector('.step--active .step__label')
  return {
    brand: document.querySelector('.brand__name')?.textContent ?? null,
    title: document.querySelector('.topbar__title')?.textContent ?? null,
    steps,
    activeStep: active ? active.textContent : null,
    heading: document.querySelector('.intro__title')?.textContent ?? null,
    bridge: typeof window.api?.selectEmployeeList === 'function',
    fontFamily: getComputedStyle(document.body).fontFamily
  }
})()`

const EXPECTED_STEPS = [
  'Select Employee List',
  'Select PDF Folder',
  'Validate & Match',
  'Review',
  'Send',
  'Review Results',
  'Save Report'
]

function check(report) {
  const failures = []
  if (report.brand !== 'Attendance Mail Sender') failures.push(`brand was ${report.brand}`)
  if (report.title !== 'Dashboard') failures.push(`screen title was ${report.title}`)
  if (report.steps.join('|') !== EXPECTED_STEPS.join('|')) {
    failures.push(`sidebar showed ${report.steps.length} steps: ${report.steps.join(', ')}`)
  }
  if (report.activeStep !== 'Select Employee List') {
    failures.push(`a fresh session opened on ${report.activeStep}`)
  }
  if (!report.heading) failures.push('the first-run heading did not render')
  if (!report.bridge) failures.push('window.api was not exposed by the preload bridge')
  if (!report.fontFamily.includes('IBM Plex Sans')) {
    failures.push(`body font resolved to ${report.fontFamily}`)
  }
  return failures
}

// Keeps this run out of the real configuration. An early smoke script wrote
// into %APPDATA% and corrupted the operator's saved settings.
app.setPath('userData', join(app.getPath('temp'), 'tcf-connect-smoke'))

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    // Offscreen rendering keeps a real compositor running without needing a
    // desktop session, so `capturePage` produces an actual image rather than a
    // blank one — and nothing flashes on screen while the test runs.
    paintWhenInitiallyHidden: true,
    backgroundColor: '#f4f6f9',
    webPreferences: {
      preload: join(root, 'out', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: true
    }
  })

  const consoleErrors = []
  window.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) consoleErrors.push(message)
  })

  try {
    await window.loadFile(join(root, 'out', 'renderer', 'index.html'))
    await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
    // Give the compositor a frame to paint before capturing.
    await new Promise((resolve) => setTimeout(resolve, 400))

    const report = await window.webContents.executeJavaScript(PROBE)
    const failures = check(report)

    await writeFile(shotPath, (await window.webContents.capturePage()).toPNG())

    console.log('brand      :', report.brand)
    console.log('screen     :', report.title)
    console.log('steps      :', report.steps.length, '—', report.steps.join(' · '))
    console.log('active step:', report.activeStep)
    console.log('IPC bridge :', report.bridge ? 'exposed' : 'MISSING')
    console.log('body font  :', report.fontFamily.split(',')[0])
    console.log('screenshot :', shotPath)

    if (consoleErrors.length) {
      console.log('\nrenderer console errors:')
      for (const message of consoleErrors) console.log('  ', message)
    }

    if (failures.length) {
      console.error('\nSMOKE TEST FAILED')
      for (const failure of failures) console.error('  -', failure)
      app.exit(1)
      return
    }

    console.log('\nSMOKE TEST PASSED')
    app.exit(consoleErrors.length ? 1 : 0)
  } catch (error) {
    console.error('SMOKE TEST FAILED to boot:', error)
    app.exit(1)
  }
})

/** Isolated sound settings check. Run with `npm run dev:web` on port 5199. */
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')
const assert = require('node:assert/strict')

app.setPath('userData', join(app.getPath('temp'), `tcf-sounds-smoke-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1100, height: 850, show: false, webPreferences: { offscreen: true, contextIsolation: true, sandbox: true } })
  const run = (code) => win.webContents.executeJavaScript(code)
  const waitFor = async (selector) => {
    for (let index = 0; index < 80; index++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    throw new Error(`Timed out waiting for ${selector}`)
  }
  try {
    await win.loadURL('http://127.0.0.1:5199/')
    await waitFor('.signin-card')
    await run(`(async () => { const { useAuth } = await import('/src/state/auth.ts'); await useAuth.getState().login('HOME-QA', 'fixture-only') })()`)
    await waitFor('.home-profile')
    const peaks = await run(`(async () => {
      const { scheduleInterfaceSound } = await import('/src/state/soundSynth.ts');
      const result = {};
      for (const kind of ['click', 'request', 'message', 'announcement', 'workday']) {
        result[kind] = [];
        for (let option = 0; option < 10; option++) {
          const audio = new OfflineAudioContext(1, 88200, 44100);
          scheduleInterfaceSound(audio, kind, option);
          const samples = (await audio.startRendering()).getChannelData(0);
          result[kind].push(samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0));
        }
      }
      return result;
    })()`)
    for (const category of Object.values(peaks)) {
      assert.equal(category.length, 10)
      assert.ok(category.every((peak) => peak > .005 && peak < .05))
    }
    await run('document.querySelector(".home-profile summary").click()')
    await run('[...document.querySelectorAll(".home-profile__menu button")].find(button => button.textContent.includes("Choose sounds")).click()')
    await waitFor('.sound-settings[open]')
    assert.equal(await run('document.querySelectorAll(".sound-settings__row").length'), 5)
    assert.equal(await run('[...document.querySelectorAll(".sound-settings__row select")].every(select => select.options.length === 10)'), true)
    await run(`(() => { const select = document.querySelectorAll('.sound-settings__row select')[2]; select.value = '8'; select.dispatchEvent(new Event('change', { bubbles: true })); })()`)
    await run(`(() => { const fields = document.querySelectorAll('.sound-settings__hours input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(fields[0], '22:00'); fields[0].dispatchEvent(new Event('input', { bubbles: true })); setter.call(fields[1], '06:00'); fields[1].dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.sound-settings__workday input[type="checkbox"]').click(); })()`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(await run('document.querySelectorAll(".sound-settings__row select")[2].value'), '8')
    assert.equal(await run(`(() => { const node = document.querySelector('.sound-settings'); const rect = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(rect.left + 40, rect.top + 40)) })()`), true)
    const saved = await run(`JSON.parse(localStorage.getItem('tcf-connect:sound-preferences:HOMEQA'))`)
    assert.equal(saved.choices.message, 8)
    assert.equal(saved.workday.enabled, true)
    assert.equal(saved.workday.start, '22:00')
    assert.equal(saved.workday.end, '06:00')
    await win.reload()
    await waitFor('.signin-card')
    await run(`(async () => { const { useAuth } = await import('/src/state/auth.ts'); await useAuth.getState().login('HOME-QA', 'fixture-only') })()`)
    await waitFor('.home-profile')
    const restored = await run(`(async () => { const { useInterfaceSound } = await import('/src/state/interactionFeedback.ts'); const state = useInterfaceSound.getState(); return { choices: state.choices, workday: state.workday } })()`)
    assert.equal(restored.choices.message, 8)
    assert.equal(restored.workday.end, '06:00')
    await run(`(async () => { const { useNavigation } = await import('/src/state/navigation.ts'); useNavigation.getState().openDepartment('it') })()`)
    await waitFor('.portal-header .home-profile')
    await run('document.querySelector(".portal-header .home-profile summary").click()')
    await run('[...document.querySelectorAll(".portal-header .home-profile__menu button")].find(button => button.textContent.includes("Choose sounds")).click()')
    await waitFor('.portal-page .sound-settings[open]')
    assert.equal(await run(`(() => { const node = document.querySelector('.portal-page .sound-settings'); const rect = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(rect.left + 40, rect.top + 40)) })()`), true)
    console.log('PASS: 50 audible cues, five selectors, workday hours, persistence, home and department dialogs')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})

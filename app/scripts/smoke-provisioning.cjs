/** UI regression check with a stand-in bridge; never contacts the vendor. */
const { app, BrowserWindow, ipcMain } = require('electron')
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')
process.env.SMOKE_VIEWER = process.env.PROVISIONING_QA_IT ? 'it' : 'hr'
const pendingChecks = new Map()
let preparationReleased = false
ipcMain.handle('smoke:provider-check', async (_event, serviceId) => {
  if (!preparationReleased) await new Promise(resolve => pendingChecks.set(serviceId, resolve))
})
app.setPath('userData', join(app.getPath('temp'), `tcf-provisioning-qa-${Date.now()}`))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 900, show: false,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, preload: join(__dirname, 'smoke-ui-preload.cjs') } })
  const run = (code) => win.webContents.executeJavaScript(code)
  const wait = () => new Promise((resolve) => setTimeout(resolve, 150))
  const until = async (code) => { for (let n = 0; n < 100; n++) { if (await run(code)) return; await wait() } throw new Error(`Timed out: ${code}`) }
  const click = (selector, text) => run(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(x => x.textContent.includes(${JSON.stringify(text)})); if (!b || b.disabled) throw new Error('Missing/enabled button: ${text}'); b.click(); })()`)
  const fill = (selector, value) => run(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) throw new Error('Missing input: ${selector}'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`)
  const capture = async (name) => {
    await run('document.fonts.ready.then(() => true)')
    await new Promise((resolve) => setTimeout(resolve, 1800))
    win.setSize(1441, 900); await wait(); win.setSize(1440, 900); await wait()
    await writeFile(join(__dirname, '../out', name), (await win.webContents.capturePage()).toPNG())
  }
  try {
    await win.loadFile(process.env.PROVISIONING_QA_RENDERER || join(__dirname, '../out/renderer/index.html'))
    await until("!!document.querySelector('.daily-department__open')")
    await click('.daily-department__open', process.env.PROVISIONING_QA_IT
      ? 'Systems, accounts and support'
      : 'People, attendance and announcements')
    await until("!!document.querySelector('.program-card')")
    if (process.env.PROVISIONING_QA_IT) {
      assert.equal(await run(`[...document.querySelectorAll('.programs-panel__content .program-card')]
        .some((card) => card.textContent.includes('Email for New Employee'))`), false)
      await click('.program-card', 'New Employee Computers')
      await until("!!document.querySelector('[aria-label=\"New employee computer requests\"]')")
      assert.equal(await run("document.querySelector('[aria-label=\"New employee computer requests\"]').innerText.includes('2 available')"), true)
      assert.equal(await run("document.querySelector('.it-computer-request__password').textContent"), 'Demo-only-Pass42!')
      assert.equal(await run("document.documentElement.scrollWidth > innerWidth"), false)
      await click('.asset-card button', 'Pick')
      await until("document.querySelector('[aria-label=\"New employee computer requests\"]').innerText.includes('Picked by IT Employee')")
      assert.equal(await run("document.querySelector('[aria-label=\"New employee computer requests\"]').innerText.includes('Done')"), true)
      await click('.asset-card button', 'Unable to complete')
      assert.equal(await run("!!document.querySelector('.asset-card textarea')"), true)
      await run(`(() => { const input = document.querySelector('.asset-card textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Computer failed inspection');
        input.dispatchEvent(new Event('input', { bubbles: true })); })()`)
      await click('.asset-card button', 'Confirm unable to complete')
      await until("document.querySelector('[aria-label=\"New employee computer requests\"]').innerText.includes('Computer failed inspection')")
      await capture('provisioning-it-computers.png')
      console.log('PASS: IT opens the request inbox, picks a request and records a reason when unable to complete')
      app.exit(0)
      return
    }
    await click('.program-card', 'Email for New Employee')
    if (process.env.PROVISIONING_QA_PREPARATION) {
      await until("document.querySelector('.prov-preparation')?.innerText.includes('@iapf-auditfirm.com')")
      assert.equal(await run("!!document.querySelector('.prov-form') || !!document.querySelector('.prov-run')"), false)
      for (let n = 0; n < 100 && pendingChecks.size !== 2; n++) await wait()
      assert.equal(pendingChecks.size, 2, 'Both domains must be checked before the workflow opens')
      pendingChecks.get('1015571')()
      await until("document.querySelector('.prov-preparation')?.innerText.includes('Ready')")
      assert.equal(await run("!!document.querySelector('.prov-form') || !!document.querySelector('.prov-run')"), false)
      if (process.env.PROVISIONING_QA_PREPARATION === 'success') await capture('provisioning-preparing.png')
      preparationReleased = true
      pendingChecks.get('directadmin:iapf-auditfirm.com')()
      pendingChecks.clear()
      if (process.env.PROVISIONING_QA_PREPARATION === 'failure') {
        await until("document.querySelector('.prov-preparation')?.innerText.includes('Email system is not ready')")
        assert.equal(await run("!!document.querySelector('.prov-form') || !!document.querySelector('.prov-run')"), false)
        await capture('provisioning-preparation-failed.png')
        preparationReleased = false
        await click('.prov-preparation button', 'Check again')
        await until("document.querySelector('.prov-preparation')?.getAttribute('aria-busy') === 'true'")
        assert.equal(await run("!!document.querySelector('.prov-form')"), false)
        console.log('PASS: a failed domain blocks every workflow action, with an explicit preparation retry')
        app.exit(0)
        return
      }
      console.log('PASS: preparation checks both domains and blocks the workflow while either is pending')
    }
    await until("!!document.querySelector('.prov-card')")
    assert.equal(await run("document.body.innerText.includes('HR owns this workflow.')"), false)
    assert.equal(await run("document.body.innerText.includes('New mailbox batch')"), false)
    assert.equal(await run("document.documentElement.scrollWidth > innerWidth"), false)
    const requestLayout = await run(`(() => {
      const form = document.querySelector('.prov-form').getBoundingClientRect()
      const column = document.querySelector('.page__inner').getBoundingClientRect()
      const domains = [...document.querySelectorAll('.prov-domain-picker__options button')].map((button) => button.textContent.trim())
      return { widthDifference: Math.abs(form.width - column.width), domains }
    })()`)
    assert.ok(requestLayout.widthDifference < 1, `New request does not fill the shared Home column: ${JSON.stringify(requestLayout)}`)
    assert.equal(requestLayout.domains.some((text) => text.includes('@tokyoconsultingfirmthailand.com')), true)
    assert.equal(requestLayout.domains.some((text) => text.includes('@iapf-auditfirm.com')), true)
    await click('.prov-domain-picker__options button', 'DirectAdmin')
    await wait()
    assert.equal(await run("document.querySelector('.prov-row input[spellcheck=false]').placeholder"), 'S.Marisa')
    await click('.prov-domain-picker__options button', 'THAI DATA')
    await wait()
    await capture('provisioning-hr.png')
    await click('.prov-run button', 'Create 2')
    await until("!!document.querySelector('[aria-label=\"What was created\"]')")
    assert.equal(await run("document.querySelectorAll('.prov-result__table tbody tr').length"), 2)
    assert.equal(await run("JSON.stringify(localStorage).includes('Xq7#mHv2Rt8$ePzW')"), false)
    await run("document.querySelector('[aria-label=\"What was created\"]').scrollIntoView({ block: 'start' })")
    await capture('provisioning-handover.png')
    await run("document.querySelectorAll('.prov-result__table tbody .prov-details-link')[1].click()")
    await until("!!document.querySelector('.prov-details-page form')")
    assert.equal(await run("document.querySelector('.prov-details-page__hint').textContent.includes('does not need to exist')"), true)
    await fill('.prov-details-page input[maxlength="120"]', 'IT Analyst')
    await fill('.prov-details-page__grid label:nth-child(4) input', '2000-02-29')
    await fill('.prov-details-page input[type="tel"]', '0812345678')
    await run("document.querySelectorAll('.prov-details-page__computer input[type=radio]')[1].click()")
    await click('.prov-details-page footer button', 'Save detail')
    await until("!!document.querySelector('.prov-details-page__saved')")
    await capture('provisioning-general-details.png')
    await click('.prov-details-page__back', 'Back to email results')
    await until("!!document.querySelector('[aria-label=\"What was created\"]')")
    assert.equal(await run("document.body.innerText.includes('Xq7#mHv2Rt8$ePzW')"), true)
    await run("document.querySelector('[aria-label=\"What was created\"] .prov-result__close').click()")
    await wait()
    assert.equal(await run("document.body.innerText.includes('Xq7#mHv2Rt8$ePzW')"), false)
    await click('.prov-domain-picker__options button', 'DirectAdmin')
    await until("document.querySelector('.prov-connection strong')?.textContent.includes('READY TO CREATE')")
    await fill('.prov-row__name input', 'New Employee')
    await fill('.prov-address-parts input', 'N.Employee')
    await click('.prov-form__actions button', 'Check')
    await until("!!document.querySelector('.prov-computers')")
    assert.equal(await run("document.querySelector('.prov-computers').innerText.includes('2 available')"), true)
    await run("document.querySelectorAll('.prov-computers__choices input[type=radio]')[1].click()")
    await fill('.prov-computers__details input[type=tel]', '0812345678')
    await fill('.prov-computers__details input:not([type])', 'Accounting')
    await fill('.prov-computers__details input[type=date]', '2000-02-29')
    await until("[...document.querySelectorAll('.prov-form__actions button')].some(button => button.textContent.includes('Create mailboxes now') && !button.disabled)")
    await run("document.querySelector('.prov-computers').scrollIntoView({ block: 'center' })")
    await capture('provisioning-computer-choice.png')
    console.log('PASS: one-time handover survives completion/list refresh, is not persisted, and clears on Close')
    console.log('PASS: HR can request one of the available IT computers with phone, department and birth date before creation')
    app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
})

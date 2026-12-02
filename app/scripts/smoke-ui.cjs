/**
 * Renders a screen with stand-in data and writes a screenshot, so a layout can
 * be checked without a native dialog and without putting real employee data
 * into a test artefact.
 *
 *   electron scripts/smoke-ui.cjs employee-list
 *   SMOKE_PDF_FOLDER=... electron scripts/smoke-ui.cjs match
 *
 * The stand-in bridge answers the file dialogs, but `runMatch` is forwarded to
 * the real main process, so the matching screen shows what the real matcher
 * actually produced for a real folder.
 */
const { join } = require('node:path')
const { writeFile } = require('node:fs/promises')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
const appRoot = process.env.SMOKE_APP_ROOT || root
if (!app) {
  console.error('Run under Electron, not Node. Unset ELECTRON_RUN_AS_NODE.')
  process.exit(1)
}

/** Two paragraphs, so the blank line between them is exercised too. */
const SMOKE_BODY = 'ฝ่าย HR ขอนำส่งสลิปเงินเดือน ประจำเดือนสิงหาคม 2569\n\nหากมีข้อสงสัย กรุณาติดต่อฝ่ายบุคคล'

const screen = process.argv[2] || 'employee-list'
if (screen.startsWith('home-chat-notification')) process.env.SMOKE_CHAT_LIVE = '1'
if (screen === 'employee-directory') process.env.SMOKE_DIRECTORY_ERROR = '1'

// `department-it` is IT's own page seen by somebody in IT, so the stand-in
// bridge signs in as its IT person rather than the HR one.
if (screen === 'department-it' || screen === 'configuration-reminders' || screen === 'app-control' || screen.startsWith('reset-email-password')) process.env.SMOKE_VIEWER = 'it'
// Email for New Employee is HR's workflow from intake through mailbox creation,
// so the default HR viewer opens it from HR's department page.
const out = join(root, 'out', `screen-${screen}.png`)

// Keep every test run out of the operator's real configuration. Without this,
// a smoke run would write its throwaway server and password straight into
// %APPDATA%, silently changing the settings of the installed application.
app.setPath('userData', join(app.getPath('temp'), 'tcf-connect-smoke'))

// The matching screen needs the real handler, which lives in the real main.
if (screen !== 'employee-list') require(join(appRoot, 'out', 'main', 'index.js'))

/** Clicks the first button under `selector` whose text contains `text`. */
function clickScript(selector, text, waitMs = 700) {
  return `
    (async () => {
      const btn = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((b) => b.textContent.includes(${JSON.stringify(text)}))
      if (!btn) throw new Error('button not found: ${text}')
      btn.click()
      await new Promise((r) => setTimeout(r, ${waitMs}))
      return true
    })()
  `
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    paintWhenInitiallyHidden: true,
    backgroundColor: '#081b2e',
    webPreferences: {
      preload: join(__dirname, 'smoke-ui-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      offscreen: screen !== 'home-daily-leave' && screen !== 'home-audit',
      backgroundThrottling: false
    }
  })

  const errors = []
  win.webContents.on('console-message', (_e, level, msg) => {
    if (level >= 2) errors.push(msg)
  })

  try {
    await win.loadFile(join(appRoot, 'out', 'renderer', 'index.html'))
    if (screen.startsWith('home')) {
      await win.webContents.insertCSS(`
        .daily, .home-main, .page__inner, .home-dialog[open] {
          animation: none !important;
          filter: none !important;
          opacity: 1 !important;
          translate: 0 0 !important;
        }
      `)
    }
    if (screen === 'home-task-tones') {
      await win.webContents.executeJavaScript(`
        (() => {
          const now = new Date()
          const localDate = (day) => [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(day).padStart(2, '0')].join('-')
          const base = { details: 'Smoke-test task details.', createdAt: now.toISOString() }
          localStorage.setItem('tcf-connect:daily-home:v1:smoke-user', JSON.stringify({
            favorites: ['attendance', 'documents', 'it-support'], drafts: [], tasks: [
              { ...base, id: 'done', title: 'Completed on time', date: localDate(5), status: 'completed-on-time' },
              { ...base, id: 'late', title: 'Completed late', date: localDate(6), status: 'completed-late' },
              { ...base, id: 'overdue', title: 'Overdue', date: localDate(7), status: 'in-progress' },
              { ...base, id: 'active', title: 'In progress', date: localDate(Math.min(28, now.getDate() + 1)), status: 'in-progress' }
            ]
          }))
        })()
      `)
      await win.reload()
    }
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
    // The daily home draws itself in; clicking into it before it has settled
    // finds a card that is not there yet.
    await new Promise((r) => setTimeout(r, 900))

    if (screen === 'home-audit') {
      const home=await win.webContents.executeJavaScript(`({count:document.querySelectorAll('.daily-department').length,audit:[...document.querySelectorAll('.daily-department')].some(card=>card.textContent.includes('Audit')&&card.querySelector('img')?.naturalWidth>0)})`)
      if(home.count!==6||!home.audit)throw Error('Home does not show six departments including Audit')
      console.log('PASS Home: six departments including Audit with loaded artwork')
      await finish()
      return
    }

    if (screen.startsWith('home')) {
      if (screen === 'home-transition') {
        const transition = await win.webContents.executeJavaScript(`
          (async () => {
            const button = [...document.querySelectorAll('.daily-department__open')]
              .find((entry) => entry.textContent.includes('People, attendance and announcements'))
            if (!button) throw new Error('HR department card was not found')
            button.click()
            for (let attempt = 0; attempt < 120; attempt += 1) {
              const flyer = document.querySelector('.home__flying')
              if (flyer?.style.width && flyer.style.width !== '0px') break
              await new Promise((resolve) => setTimeout(resolve, 25))
            }
            await new Promise((resolve) => setTimeout(resolve, 650))
            const flyer = document.querySelector('.home__flying')
            const box = flyer?.getBoundingClientRect()
            return box ? {
              width: box.width,
              height: box.height,
              naturalWidth: flyer.naturalWidth,
              devicePixelRatio: window.devicePixelRatio,
              opacity: getComputedStyle(flyer).opacity
            } : null
          })()
        `)
        if (!transition || transition.width < 590 || transition.width > 610 || transition.opacity === '0') {
          throw new Error(`department transition did not reach its 1.5x hero size: ${JSON.stringify(transition)}`)
        }
        if (transition.naturalWidth < transition.width * transition.devicePixelRatio) {
          throw new Error(`department artwork is below display resolution: ${JSON.stringify(transition)}`)
        }
        console.log('department transition:', transition)
        await finish()
        return
      }
      if (screen === 'home-departments') {
        await win.webContents.executeJavaScript(
          clickScript('.daily-block--departments .daily-link', 'View all departments', 900)
        )
      }
      if (screen === 'home-hub-menu') {
        await win.webContents.executeJavaScript(`document.querySelector('.daily-hub-menu-button')?.click()`)
      }
      if (screen === 'home-task') {
        await win.webContents.executeJavaScript(`document.querySelector('.daily-calendar__day.is-today')?.click()`)
      }
      if (screen === 'home-my-request') {
        await win.webContents.executeJavaScript(`document.querySelector('[aria-label="My Request"]')?.click()`)
      }
      if (screen === 'home-request-hover') {
        await win.webContents.executeJavaScript(`document.querySelector('[aria-label="My Request"]')?.focus()`)
      }
      if (screen === 'home-announcement') {
        await win.webContents.executeJavaScript(`document.querySelector('[aria-label="Create an announcement from my department"]')?.click()`)
        await new Promise((r) => setTimeout(r, 700))
      }
      if (screen === 'home-calendar-next') {
        await win.webContents.executeJavaScript(`document.querySelector('[aria-label="Next month"]')?.click()`)
      }
      if (screen === 'home-chat' || screen === 'home-chat-thread') {
        await win.webContents.executeJavaScript(`document.querySelector('[aria-label^="Chat"]')?.click()`)
        await new Promise((resolve) => setTimeout(resolve, 500))
        await win.webContents.executeJavaScript(`
          (() => {
            const dock = document.querySelector('.chat-dock')
            const scrim = document.querySelector('.chat-scrim')
            if (dock) Object.assign(dock.style, { transform: 'none', transition: 'none' })
            if (scrim) Object.assign(scrim.style, { opacity: '1', transition: 'none' })
          })()
        `)
      }
      if (screen === 'home-chat-thread') {
        await win.webContents.executeJavaScript(`document.querySelector('.chat-people button')?.click()`)
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      if (screen === 'home-daily-leave') {
        await win.webContents.executeJavaScript(`
          (async () => {
            const trigger = document.querySelector('button.daily-workforce__metric--leave')
            if (!trigger) throw new Error('Home leave box is not clickable')
            trigger.click()
            await new Promise((resolve) => setTimeout(resolve, 900))
            const dialog = document.querySelector('.daily-leave-dialog[open]')
            if (!dialog) throw new Error('Daily leave dialog did not open')
            const approved = dialog.querySelector('.is-approved')
            const pending = dialog.querySelector('.is-pending')
            if (!approved.textContent.includes('Alice Example') || approved.textContent.includes('Bob Example')) throw new Error('Approved section is wrong')
            if (!pending.textContent.includes('Bob Example') || pending.textContent.includes('Alice Example')) throw new Error('Pending section is wrong')
            if (!pending.textContent.includes('0.5 days') || !pending.textContent.includes('Department manager') || !pending.textContent.includes('1 of 2 steps')) throw new Error('Pending details missing')
            if (!approved.textContent.includes('8 Oct 2026') || !approved.textContent.includes('9 Oct 2026')) throw new Error('Leave dates missing')
            if (getComputedStyle(approved.querySelector('h3')).color === getComputedStyle(pending.querySelector('h3')).color) throw new Error('Statuses need distinct colors')
          })()
        `)
      }
      if (screen === 'home-own-profile' || screen === 'home-leave-details') {
        await win.webContents.executeJavaScript(`
          (async () => {
            document.querySelector('.home-profile > summary')?.click()
            const name = document.querySelector('.home-profile__name')
            if (!name) throw new Error('Home account name is not a button')
            name.click()
            await new Promise((resolve) => setTimeout(resolve, 500))
            const dialog = document.querySelector('.employee-profile-dialog[open]')
            if (!dialog) throw new Error('Home name did not open profile')
            const cards = [...dialog.querySelectorAll('.employee-profile-dialog__balances > button')]
            if (cards.length !== 3 || new Set(cards.map((card) => getComputedStyle(card).backgroundColor)).size !== 3) throw new Error('Leave card colors are not distinct')
            const month = dialog.querySelector('input[type="month"]')
            const before = month.value
            dialog.querySelector('[aria-label="Previous month"]').click()
            await new Promise((resolve) => setTimeout(resolve, 100))
            if (month.value === before) throw new Error('Month selector did not change attendance')
            if (${JSON.stringify(screen)} === 'home-leave-details') {
              cards[0].click()
              await new Promise((resolve) => setTimeout(resolve, 100))
              const detail = dialog.querySelector('.employee-profile-dialog__leave-details')
              if (!detail.textContent.includes('Family trip') || !detail.textContent.includes('2026-10-02')) throw new Error('Leave details missing')
              detail.scrollIntoView({ block: 'nearest' })
            }
          })()
        `)
      }
      if (screen.startsWith('home-chat-notification')) {
        await new Promise((resolve) => setTimeout(resolve, 2200))
        await win.webContents.executeJavaScript(`
          (() => {
            const notice = document.querySelector('.chat-notice')
            if (!notice?.textContent.includes('attendance report')) throw new Error('Live message notice missing')
            if (document.querySelector('[aria-label^="Chat"] .home-badge')?.textContent !== '2') throw new Error('Unread message badge incorrect')
            const bounds = notice.getBoundingClientRect()
            if (bounds.right > innerWidth || bounds.bottom > innerHeight || bounds.left < innerWidth / 2) throw new Error('Notice position incorrect')
          })()
        `)
        if (screen.endsWith('-open')) {
          await win.webContents.executeJavaScript(`document.querySelector('.chat-notice__message').click()`)
          await new Promise((resolve) => setTimeout(resolve, 400))
          if (!await win.webContents.executeJavaScript(`!!document.querySelector('.chat-dock.is-open .chat-thread')`)) throw new Error('Notice did not open conversation')
        }
      }
      if (screen === 'home-profile-status') {
        await win.webContents.executeJavaScript(`
          (async () => {
            document.querySelector('.home-profile > summary')?.click()
            await new Promise((resolve) => setTimeout(resolve, 120))
            const select = document.querySelector('.home-presence-select select')
            if (!select) throw new Error('Presence dropdown was not found')
            select.value = 'busy'
            select.dispatchEvent(new Event('change', { bubbles: true }))
            // Chromium's off-screen capture does not paint content that hangs
            // outside a <details> box, even though it is visible and receives
            // pointer events. Reparent only in this visual fixture so the
            // screenshot can still verify the real menu styling.
            await new Promise((resolve) => requestAnimationFrame(resolve))
            const menu = document.querySelector('.home-profile__menu')
            if (menu) {
              document.body.append(menu)
              Object.assign(menu.style, { position: 'fixed', top: '65px', right: '75px', zIndex: '100' })
            }
          })()
        `)
      }
      // A hidden off-screen window pauses the entrance animation on its first
      // frame. Remove it so the screenshot records the settled interface.
      await win.webContents.executeJavaScript(`
        (() => {
          for (const screen of document.querySelectorAll('.daily, .home-main, .home-dialog, .page__inner')) {
            screen.style.setProperty('animation', 'none', 'important')
            screen.style.setProperty('filter', 'none', 'important')
            screen.style.setProperty('opacity', '1', 'important')
            screen.style.setProperty('translate', '0 0', 'important')
          }
        })()
      `)
      await finish()
      return
    }

    const smokeDepartment =
      screen === 'department-audit' ? 'Audit' : screen === 'department-visitor' || screen === 'department-it' || screen === 'configuration-reminders' || screen === 'app-control' || screen.startsWith('reset-email-password') ? 'IT' : 'HR'

    /*
     * The signed-in app opens on Daily Home, which lists the departments
     * itself; its own card is the way in. Matched on the tagline rather than
     * the name, because "IT" is a substring of half the words on the screen.
     *
     * Clicked until the department page is actually there, rather than once
     * with a long wait. Opening a department flies its badge across from the
     * card, and a click that lands while the home is still arriving does
     * nothing at all — which showed up as the program cards being missing one
     * run in three.
     */
    const tagline = smokeDepartment === 'Audit' ? 'Audit, assurance and financial review' : smokeDepartment === 'IT' ? 'Systems, accounts and support' : 'People, attendance and announcements'
    let onDepartment = false
    for (let attempt = 0; attempt < 4 && !onDepartment; attempt += 1) {
      await win.webContents.executeJavaScript(clickScript('.daily-department__open', tagline, 2000))
      onDepartment = await win.webContents.executeJavaScript(
        `document.querySelectorAll('.program-card').length > 0`
      )
    }
    if (!onDepartment) throw new Error('the department page never arrived')

    if (screen === 'department-audit') {
      const audit = await win.webContents.executeJavaScript(`({title:document.querySelector('h1')?.textContent,programs:[...document.querySelectorAll('.program-card')].map(e=>e.textContent),badge:document.querySelector('.page__badge')?.naturalWidth>0})`)
      if(audit.title!=='Audit'||!audit.badge||!audit.programs.some(p=>p.includes('Audit Announcement'))||audit.programs.some(p=>p.includes('Audit ASSET')))throw Error('Audit department did not render correctly: '+JSON.stringify(audit))
      console.log('PASS Audit page: badge, announcement and existing request-only stock classification')
      await finish()
      return
    }
    if (screen.startsWith('department')) {
      if (screen === 'department-profile') {
        await win.webContents.executeJavaScript(`document.querySelector('.member-card__name:not(:disabled)')?.click()`)
        await new Promise((resolve) => setTimeout(resolve, 500))
        if (!await win.webContents.executeJavaScript(`!!document.querySelector('.chat-window') && !document.querySelector('.employee-profile-dialog')`)) throw new Error('Department name must open only chat')
      }
      if (screen === 'department-own-profile') {
        await win.webContents.executeJavaScript(`
          (() => {
            document.querySelector('.home-profile > summary')?.click()
            const name = document.querySelector('.home-profile__name')
            if (!name) throw new Error('account profile name not found')
            name.click()
          })()
        `)
        await new Promise((r) => setTimeout(r, 700))
        const ownProfileOpen = await win.webContents.executeJavaScript(`
          !!document.querySelector('.employee-profile-dialog[open] #employee-profile-title')
        `)
        if (!ownProfileOpen) throw new Error('own profile did not open')
      }
      if (screen === 'department-bottom') {
        await win.webContents.executeJavaScript(`
          window.scrollTo(0, document.documentElement.scrollHeight)
          document.querySelector('.page')?.scrollTo(0, document.querySelector('.page').scrollHeight)
        `)
        await new Promise((r) => setTimeout(r, 400))
      }
      if (screen === 'department-chat') {
        await win.webContents.executeJavaScript(`
          (() => {
            const button = document.querySelector('.member-card__message:not(:disabled)')
            if (!button) throw new Error('member chat button not found')
            button.click()
            return true
          })()
        `)
        await new Promise((r) => setTimeout(r, 700))
      }
      await finish()
      return
    }

    if (screen.startsWith('reset-email-password')) {
      await win.webContents.executeJavaScript(clickScript('.program-card', 'Reset email password', 600))
      await win.webContents.executeJavaScript(`
        (async () => {
          const set = (element, value) => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value)
            element.dispatchEvent(new Event('input', { bubbles: true }))
          }
          const wait = () => new Promise(resolve => setTimeout(resolve, 250))
          const resetButton = () => [...document.querySelectorAll('.email-reset button')].find(b => b.textContent === 'Reset password')
          if (!resetButton().disabled) throw new Error('Reset must require a verified mailbox')
          set(document.querySelector('#reset-email-address'), 'Alice@tokyoconsultingfirmthailand.com')
          await wait()
          document.querySelector('.email-reset__search button').click()
          await wait()
          if (!document.querySelector('.email-reset__verified').textContent.includes('THAI DATA')) throw new Error('Provider not displayed')
          if (${JSON.stringify(screen)} === 'reset-email-password-manual') {
            document.querySelector('input[value="manual"]').click()
            await wait()
            const fields = document.querySelectorAll('.email-reset__manual input')
            set(fields[0], 'Manual-Test42!'); set(fields[1], 'Wrong-Password42!')
            await wait()
            if (!resetButton().disabled) throw new Error('Mismatched passwords accepted')
            set(fields[1], 'Manual-Test42!')
            await wait()
          }
          if (resetButton().disabled) throw new Error('Valid reset is disabled')
          resetButton().click()
          await wait()
          const result = document.querySelector('#reset-password-result')
          if (!result || result.type !== 'password') throw new Error('Masked one-time password missing')
          if (!document.querySelector('.email-reset__success').textContent.includes('The employee can use this password immediately. No password change is required at next sign-in.')) throw new Error('Ready-to-use password guidance missing')
          if (${JSON.stringify(screen)} === 'reset-email-password-manual' && result.value !== 'Manual-Test42!') throw new Error('Manual password changed')
          if (!resetButton().disabled) throw new Error('Repeated reset must be disabled')
          document.querySelector('.email-reset__success').scrollIntoView({ block: 'nearest' })
        })()
      `)
      await finish()
      return
    }
    if (screen === 'directory-profile') {
      await win.webContents.executeJavaScript(clickScript('.program-card', 'Employee Directory', 800))
      if (await win.webContents.executeJavaScript(`!!document.querySelector('.directory-person-name, .employee-profile-dialog')`)) throw new Error('Directory must not expose private profile details')
      await finish()
      return
    }

    // --- Email for New Employee -----------------------------------------
    if (['new-employee-email', 'new-employee-email-directadmin', 'new-employee-email-finished'].includes(screen)) {
      await win.webContents.executeJavaScript(clickScript('.program-card', 'Email for New Employee', 1500))
      if (screen === 'new-employee-email-directadmin' || screen === 'new-employee-email-finished') {
        await win.webContents.executeJavaScript(clickScript('.prov-domain-picker__options button', 'DirectAdmin', 500))
      }
      if (screen === 'new-employee-email-finished') {
        await win.webContents.executeJavaScript(`
          (async () => {
            const button = [...document.querySelectorAll('.prov-finished-domain button')]
              .find((entry) => !entry.disabled && entry.textContent.includes('View all mailboxes'))
            if (!button) throw new Error('provider mailbox-list button was not found')
            button.click()
            await new Promise((resolve) => setTimeout(resolve, 500))
            document.querySelector('.prov-finished')?.scrollIntoView({ block: 'start' })
          })()
        `)
      }
      await win.webContents.executeJavaScript(`
        (() => {
          const page = document.querySelector('.page__inner')
          if (page) Object.assign(page.style, { animation: 'none', filter: 'none', opacity: '1', translate: '0 0' })
        })()
      `)
      await finish()
      return
    }

    if (screen === 'configuration-reminders') {
      await win.webContents.executeJavaScript(clickScript('.program-card', 'Configuration Reminders', 1500))
      await win.webContents.executeJavaScript(clickScript('.config-secret__actions button', 'Test connection', 500))
      const tested = await win.webContents.executeJavaScript(
        `document.querySelector('.config-secret__connection')?.textContent.includes('14 mailboxes') ?? false`
      )
      if (!tested) throw new Error('DirectAdmin connection result was not shown')
      const oneButton = await win.webContents.executeJavaScript(`
        [...document.querySelectorAll('.config-secret__actions button')]
          .filter((button) => button.textContent.includes('Check / renew token')).length === 1
      `)
      if (!oneButton) throw new Error('THAI DATA one-button renewal control was not shown')
      await finish()
      return
    }

    if (screen === 'app-control') {
      await win.webContents.executeJavaScript(clickScript('.program-card', 'App control', 900))
      await win.webContents.executeJavaScript(`(async()=>{
        const pause=()=>new Promise(r=>setTimeout(r,300))
        if(document.querySelectorAll('.app-control__row').length!==23)throw Error('Incomplete program catalogue')
        if(document.querySelectorAll('.app-control__departments button').length!==6)throw Error('Incomplete departments')
        const chooseDepartment=name=>[...document.querySelectorAll('.app-control__departments button')].find(b=>b.textContent===name).click()
        const select=module=>document.querySelector('select[aria-label="'+module+' access for hr"]')
        const change=async(element,value)=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(element,value);element.dispatchEvent(new Event('change',{bubbles:true}));await pause()}
        chooseDepartment('Audit');await pause()
        const auditSelect=()=>document.querySelector('select[aria-label="Network Monitor access for audit"]')
        await change(auditSelect(),'view');if(auditSelect().value!=='view')throw Error('Audit view permission not saved')
        await change(auditSelect(),'manage');if(auditSelect().value!=='manage')throw Error('Audit full permission not saved')
        await change(auditSelect(),'none');if(auditSelect().value!=='none')throw Error('Audit revocation not saved')
        chooseDepartment('HR');await pause()
        await change(select('Email Template & Signature Builder'),'view')
        if(select('Email Template & Signature Builder').value!=='view')throw Error('View permission not retained')
        chooseDepartment('IT');await pause();chooseDepartment('HR');await pause()
        if(select('Email Template & Signature Builder').value!=='view')throw Error('Department choice did not persist')
        await change(select('Email Template & Signature Builder'),'manage')
        await change(select('Email Template & Signature Builder'),'none')
        if(select('Email Template & Signature Builder').value!=='none')throw Error('Revocation not retained')
        chooseDepartment('IT');await pause()
        if(document.querySelector('select[aria-label="Email Template & Signature Builder access for it"]').value!=='manage')throw Error('Changed another department')
        await change(document.querySelector('select[aria-label="Reset email password access for it"]'),'view')
        if(!document.querySelector('select[aria-label="App control access for it"]').disabled)throw Error('IT lockout exposed')
        chooseDepartment('Audit');await pause()
        if(auditSelect().value!=='none')throw Error('Audit revocation was not retained after switching departments')
      })()`)
      await win.webContents.insertCSS('.page__inner { animation:none!important;filter:none!important;opacity:1!important;translate:0 0!important }')
      await writeFile(join(root,'out','screen-department-access.png'),(await win.webContents.capturePage()).toPNG())
      await win.webContents.executeJavaScript(`document.querySelector('.plate-back').click()`)
      await new Promise(r=>setTimeout(r,500))
      await win.webContents.executeJavaScript(clickScript('.program-card','Reset email password',800))
      await win.webContents.executeJavaScript(`(async()=>{
        const input=document.querySelector('#reset-email-address')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Alice@tokyoconsultingfirmthailand.com')
        input.dispatchEvent(new Event('input',{bubbles:true}))
        await new Promise(r=>setTimeout(r,300))
        document.querySelector('.email-reset__search button').click()
        await new Promise(r=>setTimeout(r,400))
        if(!document.querySelector('.email-reset__verified'))throw Error('View-only provider lookup failed')
        if(document.querySelector('.program-access-notice').getBoundingClientRect().height>100)throw Error('Read-only notice hides the program')
      })()`)
      const readOnly=await win.webContents.executeJavaScript(`({banner:document.querySelector('.program-access-notice')?.textContent,disabled:[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Reset password'))?.disabled})`)
      if(!readOnly.banner?.includes('View only')||!readOnly.disabled)throw Error('Read-only screen still allows password reset')
      console.log('PASS installed renderer: 6 departments, 23 programs, saved view/manage/revocation, department isolation and read-only action')
      await finish()
      return
    }

    // --- Document Mail Sender ------------------------------------------
    if (screen.startsWith('doc-')) {
      await win.webContents.executeJavaScript(
        clickScript('.program-card', 'Document Mail Sender', 1200)
      )

      if (screen !== 'doc-dashboard') {
        await win.webContents.executeJavaScript(
          clickScript('.source button', 'Select Employee List')
        )
        await win.webContents.executeJavaScript(
          clickScript('.source button', 'Select Documents Folder')
        )
        await win.webContents.executeJavaScript(
          clickScript('.sources__footer button', 'Match Files to People', 1500)
        )
      }

      if (screen === 'doc-review' || screen === 'doc-send') {
        await win.webContents.executeJavaScript(
          clickScript('.sources__footer button', 'Continue to Message', 800)
        )
        // What the operator types, set through real React change events so
        // the preview is built the way it would be in use.
        await win.webContents.executeJavaScript(`
          (async () => {
            const set = (selector, value) => {
              const el = document.querySelector(selector)
              const proto = el.tagName === 'TEXTAREA'
                ? window.HTMLTextAreaElement.prototype
                : window.HTMLInputElement.prototype
              Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
              el.dispatchEvent(new Event('input', { bubbles: true }))
            }
            set('#doc-subject', ${JSON.stringify('สลิปเงินเดือน ประจำเดือนสิงหาคม 2569')})
            set('#doc-body', ${JSON.stringify(SMOKE_BODY)})
            await new Promise((r) => setTimeout(r, 2200))
            return true
          })()
        `)
      }

      if (screen === 'doc-send') {
        await win.webContents.executeJavaScript(
          `window.api.saveSettings(${JSON.stringify({
            smtp: { host: '127.0.0.1', port: 2525, encryption: 'none', username: 'tester' },
            senderProfileId: 'lalmisa',
            sendDelayMs: 900
          })}, 'test-password')`
        )
        await win.webContents.executeJavaScript(
          clickScript('.rv__bar-actions button', 'Start Sending', 2600)
        )
      }

      await finish()
      return
    }

    await win.webContents.executeJavaScript(clickScript('.program-card', 'Attendance Mail Sender', 1200))

    if (screen === 'keyboard-back') {
      const shortcut = await win.webContents.executeJavaScript(`
        (async () => {
          const input = document.querySelector('input[type="month"]')
          if (!input) throw new Error('month input was not found')
          input?.focus()
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
          await new Promise((resolve) => setTimeout(resolve, 500))
          const stayedWhileEditing = !!document.querySelector('.shell')
          input?.blur()
          const back = document.querySelector('.plate-back')
          back?.focus()
          back?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
          await new Promise((resolve) => setTimeout(resolve, 2200))
          const pageTitle = document.querySelector('.page__title')?.textContent ?? null
          return { stayedWhileEditing, pageTitle,
            shell: !!document.querySelector('.shell'), daily: !!document.querySelector('.daily'),
            page: !!document.querySelector('.page'), cards: document.querySelectorAll('.program-card').length,
            returnedToDepartment: pageTitle === 'HR' && document.querySelectorAll('.program-card').length > 0 }
        })()
      `)
      if (!shortcut.stayedWhileEditing || !shortcut.returnedToDepartment) {
        throw new Error(`ArrowLeft back shortcut failed: ${JSON.stringify(shortcut)}`)
      }
      await finish()
      return
    }

    // `dashboard` is the screen before anything has been chosen — where the
    // file guide lives. Every other screen is reached by walking past it.
    if (screen === 'employee-directory') {
      await win.webContents.executeJavaScript(`localStorage.removeItem('tcf.attendance.directory-selection.v1.TH1065')`)
    }
    if (screen !== 'dashboard') {
      // Step 1 — choose the employee list.
      await win.webContents.executeJavaScript(
        clickScript('.source button', screen === 'employee-directory' ? 'Use employee directory' : 'Upload .xlsx')
      )
    }

    if (screen === 'employee-directory') {
      const directoryProbe = await win.webContents.executeJavaScript(`(() => {
        const boxes = [...document.querySelectorAll('.el__select-cell input[type=checkbox]')]
        if (boxes.length === 0 || boxes.some((box) => !box.checked)) return { before: boxes.length, saved: null }
        boxes[0].click()
        return {
          before: boxes.length,
          after: boxes.filter((box) => box.checked).length,
          saved: localStorage.getItem('tcf.attendance.directory-selection.v1.TH1065')
        }
      })()`)
      if (directoryProbe.before !== 7 || directoryProbe.after !== 6 || !directoryProbe.saved) {
        throw new Error(`directory selection did not persist: ${JSON.stringify(directoryProbe)}`)
      }
      await win.webContents.executeJavaScript(clickScript('.topbar__actions button', 'Refresh directory'))
      const rememberedCount = await win.webContents.executeJavaScript(
        `[...document.querySelectorAll('.el__select-cell input[type=checkbox]')].filter((box) => box.checked).length`
      )
      if (rememberedCount !== 6) throw new Error(`remembered selection was not restored: ${rememberedCount}`)
      const layoutProbe = await win.webContents.executeJavaScript(`(() => {
        const headers = [...document.querySelectorAll('.el__table th')].map((cell) => cell.textContent.trim())
        const names = [...document.querySelectorAll('.el__table tbody tr td:nth-child(5) strong')].map((cell) => cell.textContent.trim())
        const details = document.querySelector('.el__panel')
        details?.querySelector('summary')?.click()
        return {
          headers,
          names,
          selected: document.querySelector('.el__table-toolbar strong')?.textContent,
          errorOpened: details?.open === true && !!details.querySelector('.el__panel-item')
        }
      })()`)
      if (layoutProbe.headers.includes('ROW') || layoutProbe.selected !== '6' || !layoutProbe.errorOpened ||
          layoutProbe.names.join('|') !== 'Piyatida Kalaboot|Surasak Nakngam|Preamrutai Jeensorn|Thandar Aung|Wipawadee Lar-on|Quazi Ehsan Hossain|Nutnicha Apayang') {
        throw new Error(`directory table layout is incorrect: ${JSON.stringify(layoutProbe)}`)
      }
      await win.webContents.executeJavaScript(`document.querySelector('.el__panel[open] summary')?.click()`)
    }

    // The dashboard with both files chosen and Validate & Match not yet
    // pressed — the state in which the file guide folds itself away.
    if (screen === 'dashboard-ready') {
      await win.webContents.executeJavaScript(
        clickScript('.el__footer button', 'Select PDF Folder')
      )
    }

    if (['match', 'review', 'send', 'results'].includes(screen)) {
      // Step 2 — choose the folder, then step 3 — run the match.
      await win.webContents.executeJavaScript(
        clickScript('.el__footer button', 'Select PDF Folder')
      )
      await win.webContents.executeJavaScript(
        clickScript('.sources__footer button', 'Validate & Match', 1500)
      )
    }

    if (screen === 'settings') {
      await win.webContents.executeJavaScript(
        clickScript('.settings-link', 'Settings', 900)
      )
      // Show what a failed check looks like, since nothing is dialled here.
      await win.webContents.executeJavaScript(
        clickScript('.st__actions button', 'Check connection', 1200)
      )
    }

    if (['review', 'send', 'results'].includes(screen)) {
      await win.webContents.executeJavaScript(
        clickScript('.mt__footer button', 'Continue to Review', 3000)
      )
    }

    if (screen === 'send' || screen === 'results') {
      // Point the application at the local test server and slow the pace, so
      // the run is caught in progress rather than already finished.
      await win.webContents.executeJavaScript(
        `window.api.saveSettings(${JSON.stringify({
          smtp: { host: '127.0.0.1', port: 2525, encryption: 'none', username: 'tester' },
          senderProfileId: 'lalmisa',
          sendDelayMs: 900
        })}, 'test-password')`
      )
      await win.webContents.executeJavaScript(
        clickScript('.rv__bar-actions button', 'Start Sending', screen === 'results' ? 9000 : 2600)
      )
    }

    await finish()
    return

    async function finish() {
    await new Promise((r) => setTimeout(r, 500))

    const probe = await win.webContents.executeJavaScript(`
      ({
        title: document.querySelector('.topbar__title')?.textContent ?? null,
        activeStep: document.querySelector('.step--active .step__label')?.textContent ?? null,
        employeeRows: document.querySelectorAll('.el__table tbody tr').length,
        matchRows: document.querySelectorAll('.mt__table tbody tr').length,
        docMatchRows: document.querySelectorAll('.dm__table tbody tr').length,
        docConfidence: [...document.querySelectorAll('.dm__conf')].map((n) => n.textContent),
        badges: [...document.querySelectorAll('.badge')].map((n) => n.textContent),
        subject:
          document.querySelector('.mt__period-subject')?.textContent ??
          document.querySelector('.rv__header-subject')?.textContent ??
          null,
        recipients: document.querySelectorAll('.rv__row').length,
        from: document.querySelector('.rv__header-val')?.textContent ?? null,
        previewFrame: !!document.querySelector('.rv__frame'),
        settingsFields: document.querySelectorAll('.st__input').length,
        senderOptions: document.querySelectorAll('.st__profile').length,
        checkFailure: document.querySelector('.st__failure-title')?.textContent ?? null,
        sendingNow: document.querySelector('.sd__name')?.textContent ?? null,
        sendCount: document.querySelector('.sd__count')?.textContent ?? null,
        logLines: document.querySelectorAll('.sd__line').length,
        resultTitle: document.querySelector('.rs__title')?.textContent ?? null,
        resultRows: document.querySelectorAll('.rs__table tbody tr').length,
        sendButtons: document.querySelectorAll('.rs__btn').length,
        stillLoading: !!document.querySelector('.rv__preview--loading'),
        banner: document.querySelector('.banner__title')?.textContent ?? null,
        bannerDetail: document.querySelector('.banner__details code')?.textContent ?? null,
        month: document.querySelector('.mt__period-month')?.textContent ?? null,
        provisioningRows: document.querySelectorAll('.prov-row').length,
        provisioningRequests: document.querySelectorAll('.prov-card').length,
        provisioningStatuses: [...document.querySelectorAll('.prov-status')].map((n) => n.textContent),
        provisioningTokenBoxes: document.querySelectorAll('.prov-run input[type="password"]').length,
        provisioningThai: [...document.querySelectorAll('.prov-form, .prov-list')]
          .map((n) => n.textContent)
          .filter((text) => /[\\u0E00-\\u0E7F]/.test(text)).length,
        hubTitle: document.querySelector('.daily-hub__title')?.textContent ?? null,
        hubView: document.querySelector('.daily-calendar__head span')?.textContent ?? null,
        calendarMonth: document.querySelector('.daily-calendar__month-nav strong')?.textContent ?? null,
        calendarDays: document.querySelectorAll('.daily-calendar__day').length,
        todayMarkers: document.querySelectorAll('.daily-calendar__day.is-today .daily-calendar__today').length,
        taskFormFields: document.querySelectorAll('.daily-task-editor input, .daily-task-editor textarea, .daily-task-editor > label select').length,
        taskStatusOptions: document.querySelectorAll('.daily-task-editor > label select option').length,
        taskTones: {
          active: document.querySelectorAll('.daily-calendar__day.is-active').length,
          done: document.querySelectorAll('.daily-calendar__day.is-done').length,
          late: document.querySelectorAll('.daily-calendar__day.is-late').length,
          overdue: document.querySelectorAll('.daily-calendar__day.is-overdue').length
        },
        hubQuickActions: document.querySelectorAll('.daily-hub-action').length,
        myRequestTooltip: document.querySelector('[aria-label="My Request"] > span')?.textContent ?? null,
        myRequestTooltipVisible: (() => {
          const tooltip = document.querySelector('[aria-label="My Request"] > span')
          if (!tooltip) return false
          return getComputedStyle(tooltip).visibility === 'visible' && Number(getComputedStyle(tooltip).opacity) > 0
        })(),
        myRequestTooltipState: (() => {
          const tooltip = document.querySelector('[aria-label="My Request"] > span')
          if (!tooltip) return null
          const style = getComputedStyle(tooltip)
          return { matched: !!document.querySelector('.daily-hub-action:focus > span'), opacity: style.opacity, visibility: style.visibility }
        })(),
        activeElementLabel: document.activeElement?.getAttribute('aria-label') ?? null,
        activeElement: document.activeElement ? {
          tag: document.activeElement.tagName,
          className: document.activeElement.className,
          matchesFocus: document.activeElement.matches('.daily-hub-action:focus')
        } : null,
        dialogTitle: document.querySelector('.home-dialog[open] #daily-dialog-title')?.textContent ?? null,
        announcementPageTitle: document.querySelector('.page__title')?.textContent ?? null,
        hubMenuItems: document.querySelectorAll('.daily-hub-menu-panel button').length,
        hubMenuOpen: document.querySelector('.daily-hub-menu-button')?.getAttribute('aria-expanded') === 'true',
        presenceMenuOpen: document.querySelector('.home-profile')?.hasAttribute('open') ?? false,
        presenceOptions: [...document.querySelectorAll('.home-presence-select option')].map((option) => ({
          label: option.textContent.trim(),
          selected: option.selected
        })),
        presenceSaved: localStorage.getItem('tcf-connect:presence:TH1065'),
        chatRows: document.querySelectorAll('.chat-people li').length,
        chatPresenceLights: document.querySelectorAll('.chat-people .chat-presence').length,
        chatPresenceStates: [...document.querySelectorAll('.chat-people .chat-person__status')].map((node) => node.textContent),
        chatThreadOpen: !!document.querySelector('.chat-thread'),
        chatBubbles: document.querySelectorAll('.chat-bubble').length,
        presenceMenuRect: (() => {
          const menu = document.querySelector('.home-profile__menu')
          if (!menu) return null
          const rect = menu.getBoundingClientRect()
          const style = getComputedStyle(menu)
          return { left: rect.left, top: rect.top, width: rect.width, height: rect.height,
            display: style.display, visibility: style.visibility, opacity: style.opacity, zIndex: style.zIndex,
            topElement: document.elementFromPoint(rect.left + rect.width / 2, rect.top + 10)?.className ?? null }
        })(),
        hubMenuRect: (() => {
          const menu = document.querySelector('.daily-hub-menu-panel')
          if (!menu) return null
          const rect = menu.getBoundingClientRect()
          return { left: rect.left, top: rect.top, width: rect.width, height: rect.height,
            display: getComputedStyle(menu).display, opacity: getComputedStyle(menu).opacity,
            visibility: getComputedStyle(menu).visibility, zIndex: getComputedStyle(menu).zIndex }
        })(),
        hubHasOpaqueFill: document.querySelector('.daily-panel')
          ? getComputedStyle(document.querySelector('.daily-panel')).backgroundColor !== 'rgba(0, 0, 0, 0)'
          : null,
        overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth
      })
    `)

    win.webContents.invalidate()
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (screen === 'home-daily-leave' || screen === 'home-audit' || screen.startsWith('reset-email-password')) {
      win.webContents.debugger.attach('1.3')
      const capture = await win.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
      await writeFile(out, Buffer.from(capture.data, 'base64'))
      win.webContents.debugger.detach()
    } else {
      await writeFile(out, (await win.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG())
    }
    console.log(JSON.stringify(probe, null, 2))
    console.log('screenshot:', out)
    if (errors.length) {
      console.log('renderer console errors:')
      errors.forEach((e) => console.log('  ', e))
    }
    app.exit(errors.length ? 1 : 0)
    }
  } catch (error) {
    console.error('FAILED:', error.message || error)
    app.exit(1)
  }
})

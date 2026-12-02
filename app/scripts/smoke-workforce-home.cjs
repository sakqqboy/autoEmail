/** Focused visual/layout check for the workforce counters below the Home hero. */
const { app, BrowserWindow } = require('electron')
const { join, resolve } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

app.setPath('userData', join(app.getPath('temp'), `tcf-workforce-home-${Date.now()}`))
process.env.SMOKE_HOME_RANKED = '1'

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1120,
    height: 720,
    show: false,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
      preload: join(__dirname, 'smoke-ui-preload.cjs')
    }
  })
  const run = (source) => win.webContents.executeJavaScript(source)
  const fill = (selector, value) => run(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  try {
    await win.loadFile(resolve(__dirname, '../out/renderer/index.html'))
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run("document.querySelector('.daily-workforce')?.textContent.includes('34')")) break
      await new Promise((done) => setTimeout(done, 100))
    }
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run("document.querySelector('.daily-cosmic-logo video')?.readyState >= 2")) break
      await new Promise((done) => setTimeout(done, 100))
    }
    await new Promise((done) => setTimeout(done, 2200))
    await run("Promise.all(document.querySelector('.daily').getAnimations().map(animation => animation.finished.catch(() => undefined)))")

    const result = await run(`(() => {
      const home = document.querySelector('.home')
      const counter = document.querySelector('.daily-workforce').getBoundingClientRect()
      const hero = document.querySelector('.daily-hero').getBoundingClientRect()
      const heroDate = document.querySelector('.daily-hero__date')
      const dateBox = heroDate.getBoundingClientRect()
      const tools = document.querySelector('.daily-block--tools')
      const programs = [...tools.querySelectorAll('.daily-tool')]
      const programBoxes = programs.map(program => program.getBoundingClientRect())
      const daily = document.querySelector('.daily')
      const metrics = [...document.querySelectorAll('.daily-workforce__metric')].map(element => element.getBoundingClientRect())
      const shortcuts = document.querySelector('.daily-departments')
      const shortcutsBox = shortcuts.getBoundingClientRect()
      const personalButtons = [...document.querySelectorAll('.daily-personal__button')]
      const personalIcons = personalButtons.map(button => button.querySelector('.daily-personal__icon').getBoundingClientRect())
      return {
        text: document.querySelector('.daily-workforce').textContent.replace(/\\s+/g, ' ').trim(),
        belowHero: counter.top >= hero.bottom,
        heroDate: heroDate.lastElementChild.textContent,
        expectedDate: new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Bangkok', day:'numeric', month:'long', year:'numeric'}).format(new Date()),
        heroWeekday: heroDate.querySelector('.daily-hero__weekday').textContent,
        expectedWeekday: new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Bangkok', weekday:'long'}).format(new Date()),
        heroDateFontSize: parseFloat(getComputedStyle(heroDate).fontSize),
        heroDateCentered: Math.abs(dateBox.left + dateBox.width / 2 - (hero.left + hero.width / 2)) < 1 &&
          hero.bottom - dateBox.bottom > 0 && hero.bottom - dateBox.bottom < 20,
        inlineCalendar: !!document.querySelector('.daily-calendar__grid'),
        programsBelowAgenda: tools.previousElementSibling.matches('.daily-agenda'),
        programNames: programs.map(program => program.querySelector('h3').textContent),
        programWidths: programBoxes.map(box => box.width),
        programsOnOneRow: programBoxes.every(box => box.top === programBoxes[0].top),
        horizontal: metrics.length === 3 && metrics[1].left > metrics[0].right && metrics[2].left > metrics[1].right &&
          metrics.every(metric => Math.abs(metric.top - metrics[0].top) < 1),
        leaveText: document.querySelector('.daily-workforce__metric--leave')?.textContent,
        oldActions: !!document.querySelector('button[aria-label="My Request"], button[aria-label="Create an announcement from my department"]'),
        connectionsBelowTools: tools.nextElementSibling.matches('.home-connections'),
        connectionTitles: [...document.querySelectorAll('.home-connections h2')].map(heading => heading.textContent),
        atWorkTag: document.querySelector('.daily-workforce__metric--present')?.tagName,
        allTag: document.querySelector('.daily-workforce__metric--all')?.tagName,
        inside: counter.left >= 0 && counter.right <= innerWidth && counter.top >= 0 && counter.bottom <= innerHeight,
        scroll: home.scrollHeight > home.clientHeight + 1 || home.scrollWidth > home.clientWidth + 1,
        homeHeight: home.clientHeight,
        scrollHeight: home.scrollHeight,
        homeWidth: home.clientWidth,
        scrollWidth: home.scrollWidth,
        dailyHeight: daily.clientHeight,
        dailyScrollHeight: daily.scrollHeight,
        dailyGap: getComputedStyle(daily).gap,
        dailyPadding: getComputedStyle(daily).padding,
        programBorder: getComputedStyle(document.querySelector('.daily-tool')).borderTopColor,
        allBorder: getComputedStyle(document.querySelector('.daily-workforce__metric--all')).borderTopColor,
        leaveBorder: getComputedStyle(document.querySelector('.daily-workforce__metric--leave')).borderTopColor,
        allNumberColor: getComputedStyle(document.querySelector('.daily-workforce__metric--all strong')).color,
        allSurface: getComputedStyle(document.querySelector('.daily-workforce__metric--all')).backgroundColor,
        allLabelColor: getComputedStyle(document.querySelector('.daily-workforce__metric--all + small')).color,
        metricFonts: [...document.querySelectorAll('.daily-workforce__metric strong')].map(element => getComputedStyle(element).fontSize),
        labelFonts: [...document.querySelectorAll('.daily-workforce__item > small')].map(element => getComputedStyle(element).fontSize),
        departmentLabels: [...shortcuts.querySelectorAll('button')].map(button => button.textContent.trim()),
        departmentsHaveImages: !!shortcuts.querySelector('img, svg'),
        departmentCardsBelow: !!document.querySelector('.daily > .daily-department'),
        sameShortcutRow: shortcutsBox.right <= counter.left &&
          (shortcutsBox.top + shortcutsBox.bottom) / 2 === (counter.top + counter.bottom) / 2,
        departmentSeparator: getComputedStyle(shortcuts.children[1], '::before').width,
        personalLabels: personalButtons.map(button => button.textContent.trim()),
        personalBeforeCounters: personalIcons.length === 2 && personalIcons[0].right < personalIcons[1].left &&
          personalIcons[1].right < metrics[0].left && personalIcons.every(icon => Math.abs(icon.top - metrics[0].top) < 1),
        presentBorder: getComputedStyle(document.querySelector('.daily-workforce__metric--present')).borderTopColor,
        onlineColor: getComputedStyle(document.querySelector('.daily-workforce__status')).backgroundColor,
        allBorderWidth: getComputedStyle(document.querySelector('.daily-workforce__metric--all')).borderTopWidth,
        chatClass: document.querySelector('.chat-scrim')?.className,
        authClass: document.querySelector('.auth-page')?.className ?? null,
        openDialogs: document.querySelectorAll('dialog[open]').length
      }
    })()`)
    win.webContents.invalidate()
    await new Promise((done) => setTimeout(done, 250))
    await writeFile(resolve(__dirname, '../out/home-workforce-1120.png'), (await win.webContents.capturePage()).toPNG())
    console.log('Workforce home:', JSON.stringify(result))
    assert.equal(result.text.includes('34At office2Leave70All'), true, result.text)
    assert.equal(result.leaveText, '2')
    assert.equal(result.oldActions, false)
    assert.equal(result.connectionsBelowTools, true)
    assert.deepEqual(result.connectionTitles, ['Announcements', 'Quick Connect'])
    assert.equal(result.atWorkTag, 'BUTTON')
    assert.equal(result.allTag, 'DIV')
    assert.equal(result.belowHero, true)
    assert.equal(result.heroDate, result.expectedDate)
    assert.equal(result.heroWeekday, result.expectedWeekday)
    assert.ok(result.heroDateFontSize >= 18)
    assert.equal(result.heroDateCentered, true)
    assert.equal(result.inlineCalendar, false)
    assert.equal(result.programsBelowAgenda, true)
    assert.deepEqual(result.programNames, ['Attendance Mail Sender', 'Time Attendance', 'Employee Directory'])
    assert.equal(result.programsOnOneRow, true)
    assert.ok(result.programWidths.every(width => width > 0))
    assert.ok(Math.abs(result.programWidths[0] - 3 * result.programWidths[1]) < 1)
    assert.ok(Math.abs(result.programWidths[1] - result.programWidths[2]) < 1)
    assert.equal(result.horizontal, true)
    assert.equal(result.inside, true)
    assert.equal(result.scroll, false)
    assert.equal(result.allBorder, 'rgb(130, 180, 233)')
    assert.equal(result.allNumberColor, 'rgb(255, 255, 255)')
    assert.equal(result.allSurface, 'rgb(7, 26, 48)')
    assert.equal(result.allLabelColor, result.allNumberColor)
    assert.deepEqual(result.metricFonts, ['18px', '18px', '18px'])
    assert.deepEqual(result.labelFonts, ['10px', '10px', '10px'])
    assert.deepEqual(result.departmentLabels, ['Accounting', 'Audit', 'HR', 'IT', 'Legal', 'M&A'])
    assert.equal(result.departmentsHaveImages, false)
    assert.equal(result.departmentCardsBelow, false)
    assert.equal(result.sameShortcutRow, true)
    assert.ok(parseFloat(result.departmentSeparator) > 0)
    assert.deepEqual(result.personalLabels, ['My attendance', 'My leave'])
    assert.equal(result.personalBeforeCounters, true)
    assert.equal(parseFloat(result.allBorderWidth) <= 1, true)
    assert.equal(result.presentBorder, result.onlineColor)
    await run("document.querySelector('.home-connections__announcements summary').click()")
    assert.equal(await run("document.querySelector('.home-connections__announcements details[open] p')?.textContent"), 'Please review the updated team schedule.')
    await run("document.querySelector('.home-connections__announcements summary').click()")
    await run("document.querySelector('.home-connections__links button').click()")
    assert.equal(await run("!!document.querySelector('.chat-scrim.is-open')"), true)
    await run("document.querySelector('button[aria-label=\"Close chats\"]').click()")
    await run("document.querySelector('.home-connections__links button[aria-label=\"Contact HR\"]').click()")
    assert.equal(await run("document.querySelector('dialog[open] #contact-title')?.textContent"), 'Contact HR')
    await run("document.querySelector('button[aria-label=\"Close contacts\"]').click()")
    assert.equal(await run(`(() => {
      const agenda = document.querySelector('.daily-agenda')
      const calendarLink = getComputedStyle(agenda.lastElementChild)
      return agenda.previousElementSibling.classList.contains('daily-shortcuts') &&
        agenda.lastElementChild.textContent === 'View calendar' && !!agenda.querySelector('.daily-agenda__empty button') &&
        calendarLink.borderTopWidth === '0px' && calendarLink.backgroundColor === 'rgba(0, 0, 0, 0)'
    })()`), true)
    await run("document.querySelector('.daily-agenda__empty button').click()")
    const titleInput = '.daily-task-editor input[maxlength="120"]'
    await fill(titleInput, 'Afternoon review')
    await fill('.daily-task-editor__schedule label:nth-child(2) input', '14:00')
    await fill('.daily-task-editor__schedule label:nth-child(3) input', '13:00')
    assert.equal(await run("document.querySelector('.daily-task-editor button[type=submit]').disabled"), true)
    await fill('.daily-task-editor__schedule label:nth-child(3) input', '15:00')
    await run("document.querySelector('.daily-task-editor button[type=submit]').click()")
    await fill(titleInput, 'Morning check')
    await fill('.daily-task-editor__schedule label:nth-child(2) input', '09:00')
    await fill('.daily-task-editor__schedule label:nth-child(3) input', '09:30')
    await run("document.querySelector('.daily-task-editor button[type=submit]').click()")
    await run("document.querySelector('.daily-dialog [aria-label=\"Close dialog\"]').click()")
    assert.deepEqual(await run("Array.from(document.querySelectorAll('.daily-agenda__task'), button => [button.firstElementChild.textContent, button.lastElementChild.textContent])"),
      [['09:00–09:30', 'Morning check'], ['14:00–15:00', 'Afternoon review']])
    const savedTasks = await run("window.api.asset.request({path:'/workspace/home',method:'GET'}).then(result => result.value.data.tasks)")
    assert.equal(savedTasks.length, 2)
    assert.equal(savedTasks[0].details, 'Time: 14:00–15:00\n\n')
    assert.deepEqual(Object.keys(savedTasks[0]).sort(), ['createdAt','date','details','id','status','title'])
    await run("document.querySelector('.daily-agenda__task').click()")
    assert.equal(await run("document.querySelector('.daily-task-editor__schedule label:nth-child(2) input').value"), '09:00')
    await fill('.daily-task-editor__schedule label:nth-child(3) input', '10:00')
    await run("document.querySelector('.daily-task-editor button[type=submit]').click()")
    await run("document.querySelector('.daily-dialog [aria-label=\"Close dialog\"]').click()")
    assert.equal(await run("document.querySelector('.daily-agenda__task span').textContent"), '09:00–10:00')
    await run("document.querySelector('.daily-agenda__calendar').click()")
    assert.equal(await run("!!document.querySelector('.daily-dialog--calendar[open] .daily-calendar__grid')"), true)
    assert.equal(await run(`(() => {
      const calendar = document.querySelector('.daily-dialog--calendar[open]')
      const title = calendar.querySelector('#daily-dialog-title')
      return title.scrollWidth <= title.clientWidth && calendar.querySelector('select').getBoundingClientRect().width < 100 &&
        calendar.querySelector('.daily-calendar__grid').getAttribute('aria-label') === title.textContent + ' company calendar'
    })()`), true)
    await run("document.querySelector('.daily-dialog--calendar [aria-label=\"Previous month\"]').click()")
    assert.equal(await run("!!document.querySelector('.daily-dialog--calendar .daily-calendar__day.is-today')"), false)
    await run("document.querySelector('.daily-dialog--calendar .daily-calendar__jump').click()")
    await run("document.querySelector('.daily-dialog--calendar .daily-calendar__day.is-today').click()")
    assert.equal(await run("!!document.querySelector('.daily-dialog[open] .daily-task-editor input[type=date]')"), true)
    await run("document.querySelector('.daily-dialog [aria-label=\"Close dialog\"]').click()")
    await run("document.querySelector('.daily-personal__button').click()")
    assert.equal(await run(`(() => {
      const dialog = document.querySelector('.employee-profile-dialog[open]')
      return !!dialog?.querySelector('#employee-profile-attendance') && !dialog.querySelector('#employee-profile-leave')
    })()`), true)
    await run("document.querySelector('.employee-profile-dialog__close').click()")
    await run("document.querySelectorAll('.daily-personal__button')[1].click()")
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await run("document.querySelector('.employee-profile-dialog[open] .employee-profile-dialog__leave-details tbody')")) break
      await new Promise((done) => setTimeout(done, 50))
    }
    assert.equal(await run(`(() => {
      const dialog = document.querySelector('.employee-profile-dialog[open]')
      return !!dialog?.querySelector('#employee-profile-leave') && !dialog.querySelector('#employee-profile-attendance') &&
        dialog.querySelector('.employee-profile-dialog__leave-details tbody').rows.length === 2
    })()`), true)
    await run("document.querySelector('.employee-profile-dialog__close').click()")
    await run("document.querySelector('.daily-workforce__metric--present').click()")
    await new Promise((done) => setTimeout(done, 700))
    const dialog = await run(`(() => ({
      open: document.querySelector('.daily-dialog--workforce')?.open,
      text: document.querySelector('.daily-dialog--workforce')?.textContent.replace(/\\s+/g, ' ').trim(),
      arrivalNotice: document.querySelector('.daily-arrival-notice')?.textContent.replace(/\\s+/g, ' ').trim()
    }))()`)
    await writeFile(resolve(__dirname, '../out/home-workforce-dialog-1120.png'), (await win.webContents.capturePage()).toPNG())
    assert.equal(dialog.open, true)
    assert.equal(dialog.text.includes('Piyatida Kalaboot'), true, dialog.text)
    assert.equal(dialog.text.includes('+5 pts'), true, dialog.text)
    assert.equal(dialog.text.includes('TH1065'), true, dialog.text)
    assert.equal(dialog.text.includes('HQ Thai CC Building'), true, dialog.text)
    assert.equal(dialog.text.includes('IAPF office'), true, dialog.text)
    assert.equal(dialog.text.includes('scanner users were not found'), true, dialog.text)
    assert.equal(dialog.arrivalNotice, 'Surasak Nakngam has arrived at the office.')
    console.log('WORKFORCE HOME SMOKE PASSED:', JSON.stringify(result))
    app.quit()
  } catch (error) {
    console.error('WORKFORCE HOME SMOKE FAILED:', error)
    app.exit(1)
  }
})

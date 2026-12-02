/** Focused visual/layout check for the workforce counter beside My Hub. */
const { app, BrowserWindow } = require('electron')
const { join, resolve } = require('node:path')
const { writeFile } = require('node:fs/promises')
const assert = require('node:assert/strict')

app.setPath('userData', join(app.getPath('temp'), `tcf-workforce-home-${Date.now()}`))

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
      const panel = document.querySelector('.daily-panel').getBoundingClientRect()
      const daily = document.querySelector('.daily')
      const metrics = [...document.querySelectorAll('.daily-workforce__metric')].map(element => element.getBoundingClientRect())
      return {
        text: document.querySelector('.daily-workforce').textContent.replace(/\\s+/g, ' ').trim(),
        alignedTop: Math.abs(counter.top - (panel.top - (innerHeight <= 680 ? 36 : 0))) < 1,
        rightOfPanel: counter.left > panel.right,
        vertical: metrics.length === 3 && metrics[1].top > metrics[0].bottom && metrics[2].top > metrics[1].bottom,
        leaveText: document.querySelector('.daily-workforce__metric--leave')?.textContent,
        leavesBeforeAll: document.querySelector('.daily-workforce__metric--leave').getBoundingClientRect().top < document.querySelector('.daily-workforce__metric--all').getBoundingClientRect().top,
        clearOfActions: counter.bottom < document.querySelector('.daily-hub-actions').getBoundingClientRect().top,
        counterBottom: counter.bottom,
        actionsTop: document.querySelector('.daily-hub-actions').getBoundingClientRect().top,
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
        announcementBorder: getComputedStyle(document.querySelector('.daily-hub-action--announcement')).borderTopColor,
        requestBorder: getComputedStyle(document.querySelector('.daily-hub-action--request')).borderTopColor,
        allBorder: getComputedStyle(document.querySelector('.daily-workforce__metric--all')).borderTopColor,
        leaveBorder: getComputedStyle(document.querySelector('.daily-workforce__metric--leave')).borderTopColor,
        allNumberColor: getComputedStyle(document.querySelector('.daily-workforce__metric--all strong')).color,
        presentBorder: getComputedStyle(document.querySelector('.daily-workforce__metric--present')).borderTopColor,
        onlineColor: getComputedStyle(document.querySelector('.daily-workforce__status')).backgroundColor,
        announcementBorderWidth: getComputedStyle(document.querySelector('.daily-hub-action--announcement')).borderTopWidth,
        requestBorderWidth: getComputedStyle(document.querySelector('.daily-hub-action--request')).borderTopWidth,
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
    assert.equal(result.leavesBeforeAll, true)
    assert.equal(result.clearOfActions, true)
    assert.equal(result.atWorkTag, 'BUTTON')
    assert.equal(result.allTag, 'DIV')
    assert.equal(result.alignedTop, true)
    assert.equal(result.rightOfPanel, true)
    assert.equal(result.vertical, true)
    assert.equal(result.inside, true)
    assert.equal(result.scroll, false)
    assert.equal(result.announcementBorder, result.leaveBorder)
    assert.equal(result.requestBorder, result.leaveBorder)
    assert.equal(result.allBorder, 'rgb(75, 137, 211)')
    assert.equal(result.allNumberColor, 'rgb(130, 180, 233)')
    assert.equal(parseFloat(result.announcementBorderWidth) <= 1, true)
    assert.equal(parseFloat(result.requestBorderWidth) <= 1, true)
    assert.equal(parseFloat(result.allBorderWidth) <= 1, true)
    assert.equal(result.presentBorder, result.onlineColor)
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

/** Isolated renderer + real IPC + disk export check. No real account or email. */
import { app, BrowserWindow, dialog } from 'electron'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import assert from 'node:assert/strict'
import { XMLParser, XMLValidator } from 'fast-xml-parser'
import JSZip from 'jszip'
import { registerAuthHandlers } from '../src/main/ipc/auth'
import { registerEmClientHandlers } from '../src/main/ipc/emclient'
import { registerSettingsHandlers } from '../src/main/ipc/settings'
import { registerTemplateHandlers } from '../src/main/ipc/template'
import { buildSignatureFile } from '../src/core/emclient/build'
import { SIGNATURE_DEPARTMENTS, type SignatureRequest } from '../src/shared/emclient'

const root = resolve(__dirname, '..')
const temp = mkdtempSync(join(tmpdir(), 'tcf-signature-'))
app.setPath('userData', temp)
app.commandLine.appendSwitch('force-prefers-reduced-motion')
const parse = new XMLParser({ ignoreAttributes: false, parseTagValue: false })
const fixture: SignatureRequest = { style: 'start-emclients-2029', department: 'it', name: 'Example Person', email: 'example@example.com', mobile: '080-123-4567', jobTitle: '', output: 'all' }
let target = join(temp, 'signature.xml')
let cancel = false
Object.assign(dialog, { showSaveDialog: async () => cancel ? { canceled: true } : { canceled: false, filePath: target } })
const token = ['header', Buffer.from(JSON.stringify({ eid: 'QA', role: 'HR', exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url'), 'fixture'].join('.')
const server = createServer((_request, response) => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ token, user: { id: 'qa', name: 'Preview User', eid: 'QA', role: 'HR', status: 'Active', email: fixture.email } })) })
let smtpMessage = ''
const smtpServer = createTcpServer((socket) => {
  let buffer = Buffer.alloc(0)
  let inData = false
  socket.write('220 signature-smoke ready\r\n')
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      if (inData) {
        const end = buffer.indexOf('\r\n.\r\n')
        if (end === -1) return
        smtpMessage = buffer.subarray(0, end).toString('utf8')
        buffer = buffer.subarray(end + 5)
        inData = false
        socket.write('250 queued\r\n')
        continue
      }
      const end = buffer.indexOf('\r\n')
      if (end === -1) return
      const line = buffer.subarray(0, end).toString('utf8')
      buffer = buffer.subarray(end + 2)
      if (/^(EHLO|HELO)/i.test(line)) socket.write('250-signature-smoke\r\n250 8BITMIME\r\n')
      else if (/^DATA/i.test(line)) { inData = true; socket.write('354 send data\r\n') }
      else if (/^QUIT/i.test(line)) { socket.write('221 bye\r\n'); socket.end(); return }
      else socket.write('250 ok\r\n')
    }
  })
})
smtpServer.listen(0, '127.0.0.1', () => server.listen(0, '127.0.0.1', async () => {
  const address = server.address() as { port: number }
  const smtpAddress = smtpServer.address() as { port: number }
  process.env.TCG_WORKSPACE_API_URL = `http://127.0.0.1:${address.port}`
  await app.whenReady()
  registerAuthHandlers()
  registerEmClientHandlers()
  registerSettingsHandlers()
  registerTemplateHandlers()
  const win = new BrowserWindow({ width: 1440, height: 1000, show: false, useContentSize: true, webPreferences: { offscreen: true, preload: join(root, 'out/preload/index.js'), contextIsolation: true, sandbox: true } })
  const run = (code: string): Promise<any> => win.webContents.executeJavaScript(code)
  const pause = (ms=120) => new Promise(resolve => setTimeout(resolve, ms))
  const wait = async (code: string) => { for(let i=0;i<120;i++) { if(await run(code)) return; await pause() } throw new Error('Timed out: '+code) }
  const click = async (selector: string) => { await run(`document.querySelector(${JSON.stringify(selector)}).click()`); await pause() }
  const fill = async (name: string, value: string) => { await run(`(() => { const input=document.querySelector('[name="'+${JSON.stringify(name)}+'"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)}); input.dispatchEvent(new Event('input',{bubbles:true})) })()`); await pause() }
  try {
    await win.loadFile(process.env.TCF_SIGNATURE_RENDERER || join(root,'out/renderer/index.html'))
    await wait(`!!document.querySelector('.signin-card')`)
    assert.equal((await run(`window.api.emclient.preview(${JSON.stringify(fixture)})`)).ok,false)
    await run(`window.api.auth.login({employeeId:'QA',password:'fixture-only'})`)
    await win.reload()
    await wait(`!!document.querySelector('.home')`)
    await click('.home-navigation summary')
    await click('.home-nav button:nth-child(2)')
    await click('[aria-label="Use IT services"]')
    await wait(`document.querySelector('.tool__name')?.textContent.includes('Email Template')`)
    await click('.tool')
    await wait(`!!document.querySelector('.sig__save')`)
    assert.equal(await run(`document.querySelector('.sig__save').disabled`),false)
    await wait(`document.querySelectorAll('.sig__frame').length === 1`)
    const initialPreview = await run(`document.querySelector('.sig__frame').srcdoc`)
    assert.equal(initialPreview.includes('Your Name'), true)
    assert.equal(initialPreview.indexOf('Email template') < initialPreview.indexOf('New email signature'), true)
    assert.equal(initialPreview.indexOf('New email signature') < initialPreview.indexOf('Reply / forward'), true)
    assert.equal(await run(`document.querySelector('.sig__frame').getBoundingClientRect().height < 800`), true)
    assert.equal(await run(`!!document.querySelector('.sig__tabs, .sig__generate')`), false)
    assert.equal(await run(`[...document.querySelectorAll('.sig__field > span')].some(label => label.textContent === 'Export')`), false)
    await wait(`document.querySelector('[name="signature-sender"]')?.value === 'surasak'`)
    await click('.sig__save')
    await wait(`document.body.textContent.includes('Please complete the required details.')`)
    await fill('signature-name',fixture.name)
    await fill('signature-email',fixture.email)
    await fill('signature-mobile',fixture.mobile)
    await wait(`document.querySelector('.sig__frame')?.srcdoc.includes(${JSON.stringify(fixture.name)})`)
    assert.equal(await run(`document.querySelector('.sig__frame').srcdoc.includes('Your Job Title')`), false)
    target=join(temp,'without-preview.xml')
    await click('.sig__save')
    await wait(`document.querySelector('.sig__saved')?.textContent.includes(${JSON.stringify(target)})`)
    assert.equal(readFileSync(target,'utf8'),buildSignatureFile(fixture))
    assert.equal(await run(`document.querySelectorAll('.sig__frame').length`),1)
    await run('document.fonts.ready.then(() => true)')
    await pause(900)
    writeFileSync(join(root,'out/signature-builder.png'),(await win.webContents.capturePage()).toPNG())
    for (const department of SIGNATURE_DEPARTMENTS) {
      await click(`input[name="signature-department"][value="${department.id}"]`)
      target=join(temp,department.id+'.xml')
      await click('.sig__save')
      await wait(`document.querySelector('.sig__saved')?.textContent.includes(${JSON.stringify(target)})`)
      const saved=readFileSync(target,'utf8')
      assert.equal(saved,buildSignatureFile({...fixture,department:department.id}))
      assert.equal(XMLValidator.validate(saved),true)
      await wait(`document.querySelector('.sig__frame')?.srcdoc.includes(${JSON.stringify(department.label)}) && !document.querySelector('.sig__save').disabled`)
    }
    await pause(900)
    writeFileSync(join(root,'out/signature-template.png'),(await win.webContents.capturePage()).toPNG())
    for (const output of ['signatures','template'] as const) {
      const request={...fixture,output}
      target=join(temp,output+'.xml')
      assert.equal((await run(`window.api.emclient.save(${JSON.stringify(request)})`)).ok,true)
      assert.equal(readFileSync(target,'utf8'),buildSignatureFile({...request,output:'all'}))
    }
    cancel=true
    assert.equal((await run(`window.api.emclient.save(${JSON.stringify(fixture)})`)).value.canceled,true)
    const sourceFolder=process.env.TCF_SIGNATURE_SOURCES
    if (sourceFolder) {
      for (const department of SIGNATURE_DEPARTMENTS) {
        const source=parse.parse(readFileSync(join(sourceFolder,department.entryName+'.xml'),'utf8')).settings
        const full=source.signatures.signature[0].content
        const divs=[...full.matchAll(/<div[^>]*>(.*?)<\/div>/gs)].slice(0,2).map(match => match[1])
        const originalRequest={...fixture,department:department.id,name:divs[0],jobTitle:divs[1],email:source.signatures.signature[0].UseFor['#text'],mobile:/href="tel:([^"]+)"/.exec(full)![1]}
        const generated=parse.parse(buildSignatureFile(originalRequest)).settings
        const normalize=(html:string) => html.replace(/\r\n/g,'\n').trim()
        for(let i=0;i<2;i++) assert.equal(normalize(generated.signatures.signature[i].content),normalize(source.signatures.signature[i].content))
        assert.equal(normalize(generated.templates.template.content),normalize(source.templates.template.content))
      }
    }
    await click('input[name="signature-department"][value="it"]')
    await wait(`document.querySelector('.sig__frame')?.srcdoc.includes('INFORMATION TECHNOLOGY')`)
    await run(`window.api.writeSettings({smtp:{host:'127.0.0.1',port:${smtpAddress.port},encryption:'none',username:''}})`)
    await run(`document.querySelector('.sig__share').scrollIntoView({block:'center'})`)
    await pause(300)
    writeFileSync(join(root,'out/signature-share-ready.png'),(await win.webContents.capturePage()).toPNG())
    await click('.sig__share')
    await wait(`document.querySelector('.sig__share-status--sent')?.textContent.includes('Email sent successfully')`)
    writeFileSync(join(root,'out/signature-share-sent.png'),(await win.webContents.capturePage()).toPNG())
    assert.equal(smtpMessage.includes('Subject: Email template for new employee (Example Person)'), true)
    assert.equal(smtpMessage.includes('example@example.com'), true)
    const zipPart = smtpMessage.slice(smtpMessage.indexOf('Content-Type: application/zip'))
    const encodedZip = zipPart.slice(zipPart.indexOf('\r\n\r\n') + 4, zipPart.indexOf('\r\n--')).replace(/\s/g, '')
    const archive = await JSZip.loadAsync(Buffer.from(encodedZip, 'base64'))
    assert.deepEqual(Object.keys(archive.files).sort(), ['IT - Example Person.xml', 'README - Import to eM Client.txt'])
    assert.equal((await archive.file('IT - Example Person.xml')!.async('string')), buildSignatureFile(fixture))
    assert.equal((await archive.file('README - Import to eM Client.txt')!.async('string')).includes('Menu > Settings > Import'), true)
    await wait(`!!document.querySelector('.tools')`)
    console.log('PASS: compact combined preview, fixed complete export, ZIP contents, IT-template email, send status and return to IT services. Files: '+temp)
    server.close(); smtpServer.close(); app.exit(0)
  } catch(error) { console.error(error); writeFileSync(join(root,'out/signature-failure.png'),(await win.webContents.capturePage()).toPNG()); server.close(); smtpServer.close(); app.exit(1) }
}))

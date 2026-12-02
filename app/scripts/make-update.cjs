/** Manual bootstrap for existing installs; automated releases carry the full stock runtime. */
const { join, relative, resolve, dirname, sep } = require('node:path')
const { cp, copyFile, rm, writeFile, mkdir, readFile, readdir } = require('node:fs/promises')
const { createHash, createPrivateKey, createPublicKey, sign } = require('node:crypto')
const JSZip = require('jszip')
const support = require('./installer-remote-support.cjs')
const root = join(__dirname, '..')
const dist = join(root, 'release', 'TCF Connect')
const out = join(root, 'release', 'TCF Connect Update')
const releases = join(root, 'release', 'updates')
const version = require(join(root, 'package.json')).version
const runtime = require(join(root, 'node_modules', 'electron', 'package.json')).version
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function walk(folder, base = folder) {
  const files = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (folder === dist && (entry.name === support.folder || entry.name === support.setupName)) continue
    const path = join(folder, entry.name)
    if (base === dist && path === join(dist, 'resources', 'pc-setup', 'media')) continue
    if (entry.isSymbolicLink()) throw new Error('Release packages cannot contain symlinks')
    if (entry.isDirectory()) files.push(...await walk(path, base))
    else files.push({ path: relative(base, path).split(String.fromCharCode(92)).join('/'), bytes: await readFile(path) })
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}
async function zipFolder(folder, filename, additionalFiles = []) {
  const zip = new JSZip()
  for (const file of await walk(folder)) zip.file(file.path, file.bytes)
  for (const file of additionalFiles) zip.file(file.path, file.bytes)
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  await writeFile(filename, bytes)
  return bytes
}
async function main() {
  await readFile(join(dist, 'resources', 'app.asar'))
  for (const path of [out, releases]) {
    if (!resolve(path).startsWith(resolve(root, 'release') + sep)) throw new Error('Unsafe output folder')
    await rm(path, { recursive: true, force: true })
    await mkdir(path, { recursive: true })
  }
  for (const path of ['resources/app.asar', 'resources/templates', 'resources/icon.ico', 'resources/install-update.ps1',
    'resources/install-office-vpn.ps1', 'resources/watch-office-vpn.ps1', 'resources/office-vpn-network.ps1',
    'resources/connect-office-vpn.ps1', 'resources/office-vpn-auth.cs', 'resources/office-vpn-native.cs',
    'resources/pc-setup', 'resources/app.asar.unpacked', 'icon.ico', 'version.txt', 'runtime.txt', 'Launch Production.cmd']) {
    await mkdir(dirname(join(out, path)), { recursive: true })
    await cp(join(dist, path), join(out, path), { recursive: true, filter: src => src !== join(dist, 'resources', 'pc-setup', 'media') })
  }
  const files = (await walk(out)).map((file) => ({ path: file.path, sha256: sha256(file.bytes) }))
  await writeFile(join(out, 'files.json'), JSON.stringify(files, null, 2))
  await cp(join(root, 'scripts/manual-update.ps1'), join(out, 'Update.ps1'))
  await writeFile(join(out, 'Update.bat'), '@echo off\r\nsetlocal\r\ntitle TCF Connect Update\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Update.ps1"\r\nset "RESULT=%ERRORLEVEL%"\r\nif /I not "%~1"=="/silent" pause\r\nexit /b %RESULT%\r\n', 'ascii')
  await writeFile(join(out, 'วิธีอัปเดต.txt'), '\ufeffTCF Connect ' + version + '\r\n\r\n1. แตก ZIP ทั้งหมดก่อนใช้งาน\r\n2. บันทึกงาน แล้วคลิกขวาไอคอน TCF Connect ข้างนาฬิกา เลือก Quit TCF Connect (หากไม่มีเมนูนี้ให้ปิดหน้าต่างโปรแกรม)\r\n3. ดับเบิลคลิก Update.bat แล้วรอจนเสร็จ\r\n4. โปรแกรมจะเปิดให้อัตโนมัติ เข้าสู่ระบบด้วยบัญชีเดิม\r\n\r\nทำครั้งเดียวเพื่อเพิ่มระบบอัปเดตอัตโนมัติ ครั้งต่อไปโปรแกรมจะตรวจ ดาวน์โหลด และติดตั้งเวอร์ชันใหม่ก่อนเข้าสู่ระบบ\r\nค่าตั้งและข้อมูลเดิมยังคงอยู่ หากแจ้งว่ารุ่นเก่าไม่รองรับ ให้ใช้ตัวติดตั้งเต็มจาก IT\r\nหากเครือข่ายหรือเซิร์ฟเวอร์อัปเดตไม่พร้อม โปรแกรมจะแสดง Try again และยังไม่ให้เข้าใช้งาน\r\n')
  const archive = `tcf-connect-${version}-windows.zip`
  const optional = new JSZip()
  optional.file(support.setupName, await readFile(join(dist, support.setupName)))
  for (const file of await walk(join(dist, support.folder))) optional.file(support.folder + '/' + file.path, file.bytes)
  const setup = await optional.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  await writeFile(join(releases, `tcf-remote-desktop-${version}-setup.zip`), setup)
  // An auto-update carries only a consent launcher. A manual Install.bat from the same ZIP can run it too.
  const launcher = '@echo off\r\nsetlocal\r\npowershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0resources\\download-remote-support.ps1" -Version ' +
    version + ' -Sha256 ' + sha256(setup) + '\r\nexit /b %ERRORLEVEL%\r\n'
  const bytes = await zipFolder(dist, join(releases, archive), [
    { path: support.setupName, bytes: Buffer.from(launcher, 'ascii') },
    { path: 'resources/download-remote-support.ps1', bytes: await readFile(join(root, 'scripts/download-remote-support.ps1')) }
  ])
  // 0.6.65 and earlier signed updaters reject larger archives.
  if (bytes.length > 512 * 1024 * 1024) throw new Error('Signed Windows update exceeds the installed updater limit.')
  const media = join(releases, 'pc-setup-media')
  await mkdir(media)
  for (const {file, sha256: digest} of Object.values(require('./pc-setup/installers.json'))) {
    await copyFile(join(dist, 'resources', 'pc-setup', 'media', file), join(media, digest))
  }
  const payload = Buffer.from(JSON.stringify({ format: 1, version, runtime, archive, sha256: sha256(bytes), bytes: bytes.length }))
  const keyFile = process.env.TCF_UPDATE_SIGNING_KEY || join(process.env.LOCALAPPDATA, 'TCF Connect Deployment', 'update-signing-private.pem')
  const key = createPrivateKey(await readFile(keyFile))
  const pub = createPublicKey(key).export({ type: 'spki', format: 'pem' })
  const source = await readFile(join(root, 'src/main/updater/public-key.ts'), 'utf8')
  if (!source.includes(JSON.stringify(pub))) throw new Error('Release signing key does not match the client verification key')
  await writeFile(join(releases, 'latest.json'), JSON.stringify({ payload: payload.toString('base64'), signature: sign(null, payload, key).toString('base64') }, null, 2))
  await zipFolder(out, join(releases, `TCF-Connect-${version}-Update.zip`))
  console.log(`Prepared manual bootstrap and signed automatic release ${version} in ${releases}`)
}
main().catch((error) => { console.error(error); process.exit(1) })

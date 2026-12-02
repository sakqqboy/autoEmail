import { cp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createConsolePatch } from './make-console-patch.mjs'
import { consolePackageFiles } from './console-package-files.mjs'
import { planConsolePatch, verifyConsolePatch } from '../src/console-patch.mjs'

const root = resolve(import.meta.dirname, '..'), workspace = resolve(root, '..')
const json = async file => JSON.parse(await readFile(file, 'utf8'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const version = (await json(join(root, 'package.json'))).version
if (version !== '1.8.6') throw Error('This delivery is limited to the reviewed office data-store release.')
const baseline = await json(join(workspace, 'output/data-service-console-1.8.5/latest-production.json'))
const runtime = await json(join(root, 'runtime.lock.json'))
if (hash(await readFile(process.execPath)) !== runtime.sha256) throw Error('Use the pinned Windows Node runtime.')
const output = join(workspace, 'output/office-local-data-1.8.6'), stage = join(output, 'reviewed-source')
const mode = process.argv[2]
if (mode === '--prepare') {
  for (const entry of await json(join(baseline.bundle, 'SHA256.json'))) {
    if (hash(await readFile(join(baseline.bundle, entry.file))) !== entry.sha256) throw Error('The 1.8.5 baseline is not intact.')
  }
  await cp(baseline.bundle, stage, { recursive: true, errorOnExist: true, force: false })
  for (const file of consolePackageFiles) { await mkdir(dirname(join(stage, file)), { recursive: true }); await cp(join(root, file), join(stage, file)) }
  // Verify patch planning with an ephemeral test key before creating a release.
  const { privateKey, publicKey: key } = generateKeyPairSync('ed25519'), publicKey = key.export({ type: 'spki', format: 'pem' })
  const envelope = await createConsolePatch({ bases: [baseline], version, channel: 'console-production', sourceRoot: stage, privateKey, publicKey })
  await planConsolePatch({ installRoot: baseline.bundle, envelope, publicKey })
  await writeFile(join(output, 'fixture-envelope.json'), JSON.stringify(envelope))
  await writeFile(join(output, 'fixture-public.pem'), publicKey)
  console.log('Reviewed 1.8.5 baseline and prepared the exact source for upgrade validation.')
} else if (mode === '--package') {
  // The tested staged files must still be identical to the owning source.
  for (const file of consolePackageFiles) if (hash(await readFile(join(stage, file))) !== hash(await readFile(join(root, file)))) throw Error('Source changed after preparation: ' + file)
  const privateKey = createPrivateKey(await readFile(join(process.env.LOCALAPPDATA, 'TCF Data Service Patch Signing/console-production-private.pem')))
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' })
  const envelope = await createConsolePatch({ bases: [baseline], version, channel: 'console-production', sourceRoot: stage, privateKey, publicKey })
  const patch = verifyConsolePatch(envelope, publicKey)
  await planConsolePatch({ installRoot: baseline.bundle, envelope, publicKey })
  const bundle = join(output, 'TCF Office Data 1.8.6'); await mkdir(bundle)
  for (const file of ['Apply Console Patch.ps1','Apply Console Patch.cmd','runtime.lock.json','src/console-patch.mjs','src/patch-format.mjs','src/target.mjs','src/dev-gateway-client.mjs','scripts/apply-console-patch.mjs','scripts/console-patch-lifecycle.mjs','scripts/console-patch-windows.ps1','scripts/console-startup.ps1','scripts/verify-office-databases.mjs']) {
    await mkdir(dirname(join(bundle, file)), { recursive: true }); await cp(join(root, file), join(bundle, file))
  }
  await writeFile(join(bundle, 'patch.json'), JSON.stringify(envelope))
  await writeFile(join(bundle, 'console-patch-public.pem'), publicKey)
  await writeFile(join(bundle, 'edition.json'), JSON.stringify({ edition: 'production' }))
  await writeFile(join(bundle, 'Apply Office Data Update.cmd'), '@echo off\r\ncd /d "%~dp0"\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Apply Office Data Update.ps1"\r\npause\r\n')
  await writeFile(join(bundle, 'Apply Office Data Update.ps1'), `
$ErrorActionPreference='Stop'
if($env:COMPUTERNAME -ine 'TeamE-PuKani'){throw 'Run this update on office computer TeamE-PuKani (192.168.1.20).'}
$addresses=[Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | ForEach-Object {$_.GetIPProperties().UnicastAddresses} | ForEach-Object {$_.Address.ToString()}
if('192.168.1.20' -notin $addresses){throw 'The designated office address 192.168.1.20 is not present.'}
& (Join-Path $PSScriptRoot 'Apply Console Patch.ps1')
Write-Host 'Update verified. Waiting up to four minutes for both office databases...'
$node=Join-Path $env:LOCALAPPDATA 'Programs\\TCF Connect Data Service Console\\runtime\\node.exe'
& $node --no-warnings (Join-Path $PSScriptRoot 'scripts\\verify-office-databases.mjs') --wait
if($LASTEXITCODE -ne 0){Write-Warning 'The update and database checks have separate results. Keep office-data-result.json and the message above.'}
`)
  await writeFile(join(bundle, 'README-TH.txt'), `TCF Office Data 1.8.6 — สำหรับ TeamE-PuKani / 192.168.1.20 เท่านั้น\r\n\r\nแตก ZIP ทั้งหมด แล้วคลิกขวา Apply Office Data Update.cmd เลือก Run as administrator ภายใต้บัญชี Windows เดิมที่ติดตั้ง Data Service\r\nรองรับฐาน Console Production 1.8.5 ที่ตรงกับไฟล์เดิมเท่านั้น ไม่ต้องถอนโปรแกรมหรือปิด worker เอง\r\nตัวอัปเดตตรวจลายเซ็นและฐานเดิม รอให้งานเดิมหยุดอย่างปลอดภัย สำรองโปรแกรม และตรวจรุ่นใหม่\r\n\r\nงานที่เพิ่มมีสองงาน: เก็บประวัติ TCF 192.168.1.163:4370 ทั้งหมดลง attendance-archive.sqlite และรับพนักงานจาก TCF Connect Production ลง employees.sqlite\r\nฐานข้อมูลอยู่ใน %APPDATA%\\TCF Attendance Collector ของบัญชีเดิม เก็บ IDs และข้อมูลดิบเดิม ตรวจซ้ำไม่เพิ่มรายการซ้ำ\r\nอ่านประวัติครบเมื่อเริ่มและทุก 10 นาที; รับพนักงานเมื่อเริ่มและทุก 5 นาที ข้อมูลที่อ่านไม่ครบจะไม่แทนที่ฐานเดิม\r\nสิทธิ์อัปโหลดและคิวเดิมคงไว้ ไม่เพิ่มสิทธิ์ ไม่อ่าน IAPF เพิ่ม และไม่มีคำสั่ง VPN/SSH หรือ reboot\r\n\r\nหลังอัปเดตจะรอตรวจฐานข้อมูลจริงไม่เกิน 4 นาที ผลอยู่ที่ office-data-result.json ข้างไฟล์อัปเดต\r\nส่งเฉพาะผลนี้กลับมาเพื่อยืนยันยอด ไม่ต้องส่งฐานข้อมูล รหัสผ่าน หรือรายชื่อพนักงาน\r\n`)
  const seven = join(workspace, 'app/node_modules/7zip-bin/win/x64/7za.exe'), archive = join(output, 'TCF-Office-Data-1.8.6.zip')
  execFileSync(seven, ['a', '-tzip', '-mx=5', archive, '.'], { cwd: bundle, windowsHide: true, stdio: 'inherit' })
  execFileSync(seven, ['t', archive], { windowsHide: true, stdio: 'inherit' })
  const bytes = await readFile(archive)
  const result = { version, approvedBase: '1.8.5', computer: 'TeamE-PuKani', ip: '192.168.1.20', archive, bundle,
    bytes: bytes.length, sha256: hash(bytes), changedFiles: patch.files.map(f => f.path), createdAt: new Date().toISOString(), installedOnOffice: false }
  await writeFile(join(output, 'PACKAGE.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result))
} else throw Error('Choose --prepare or --package.')

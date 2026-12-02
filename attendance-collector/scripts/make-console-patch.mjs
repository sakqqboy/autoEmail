import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { consolePackageFiles } from './console-package-files.mjs'
import { sha256 } from '../src/patch-format.mjs'
import { verifyConsolePatch } from '../src/console-patch.mjs'

const root = fileURLToPath(new URL('../', import.meta.url)), workspace = resolve(root, '..')
const json = async path => JSON.parse(await readFile(path, 'utf8'))
export async function createConsolePatch({ bases, version, channel, sourceRoot = root, privateKey, publicKey }) {
  const primary = bases[0], targetSha256 = sha256(await readFile(join(primary.bundle, 'target.json')))
  const runtimeSha256 = sha256(await readFile(join(primary.bundle, 'runtime/node.exe')))
  const approved = []
  const vendor = []
  async function vendorFiles(path = 'vendor') {
    for(const entry of await readdir(join(sourceRoot,path),{withFileTypes:true})) {
      const file=path+'/'+entry.name
      if(entry.isDirectory()) await vendorFiles(file)
      else if(entry.isFile()) vendor.push({file,sha256:sha256(await readFile(join(sourceRoot,file)))})
      else throw Error('Linked vendor files cannot be patched.')
    }
  }
  await vendorFiles()
  const vendorMap = value => JSON.stringify(value.map(file=>[file.file.replaceAll('\\','/'),file.sha256]).sort(([a],[b])=>a.localeCompare(b)))
  for (const base of bases) {
    if (sha256(await readFile(join(base.bundle, 'target.json'))) !== targetSha256 || sha256(await readFile(join(base.bundle, 'runtime/node.exe'))) !== runtimeSha256) throw Error('Console bases require different targets or runtimes.')
    const entries = await json(join(base.bundle, 'SHA256.json'))
    if(vendorMap(entries.filter(file=>file.file.replaceAll('\\','/').startsWith('vendor/')))!==vendorMap(vendor)) throw Error('Vendor runtime changed; use a separately validated full installer.')
    for (const entry of entries) if (sha256(await readFile(join(base.bundle, entry.file))) !== entry.sha256) throw Error('Archived baseline verification failed: ' + entry.file)
    approved.push({ version: base.version, files: entries })
  }
  const files = []
  for (const path of consolePackageFiles) {
    const bytes = await readFile(join(sourceRoot, path)), hash = sha256(bytes)
    if (approved.every(base => base.files.some(file => file.file.replaceAll('\\', '/') === path && file.sha256 === hash))) continue
    if (path === 'runtime.lock.json') throw Error('This console update requires a new runtime, not a source patch.')
    files.push({ path, sha256: hash, data: bytes.toString('base64') })
  }
  const keyBytes = Buffer.from(publicKey)
  files.push({ path: 'console-patch-public.pem', sha256: sha256(keyBytes), data: keyBytes.toString('base64') })
  const payload = Buffer.from(JSON.stringify({ format: 2, product: 'tcf-connect-data-service-console', channel, version, runtimeSha256, targetSha256, bases: approved, files }))
  const envelope = { payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') }
  verifyConsolePatch(envelope, publicKey)
  return envelope
}

async function keyFor(edition) {
  const folder = join(process.env.LOCALAPPDATA, 'TCF Data Service Patch Signing')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const file = join(folder, 'console-' + edition + '-private.pem')
  try { return createPrivateKey(await readFile(file)) } catch (error) { if (error.code !== 'ENOENT') throw error }
  const { privateKey } = generateKeyPairSync('ed25519')
  await writeFile(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' })
  return privateKey
}

if (import.meta.main) {
  const version = (await json(join(root, 'package.json'))).version
  const runtime = await json(join(root, 'runtime.lock.json'))
  if (sha256(await readFile(process.execPath)) !== runtime.sha256) throw Error('Build console patches with the pinned Node runtime.')
  const release = join(workspace, 'output', 'data-service-console-patch-' + version), results = []
  for (const edition of ['production', 'dev']) {
    const bases = edition === 'production' ? await Promise.all([
      json(join(workspace, 'output/data-service-console-1.7.0/latest.json')),
      json(join(workspace, 'output/data-service-console-1.7.1/latest.json')),
      json(join(workspace, 'output/data-service-console-1.8.0/latest-production.json')),
      json(join(workspace, 'output/data-service-console-base-1.8.1/production/baseline.json')),
      json(join(workspace, 'output/data-service-console-base-1.8.2/production/baseline.json')),
      json(join(workspace, 'output/data-service-console-base-1.8.3/production/baseline.json'))
    ]) : await Promise.all([
      json(join(workspace, 'output/data-service-console-1.8.0/latest-dev.json')),
      json(join(workspace, 'output/data-service-console-base-1.8.1/dev/baseline.json')),
      json(join(workspace, 'output/data-service-console-base-1.8.2/dev/baseline.json')),
      json(join(workspace, 'output/data-service-console-base-1.8.3/dev/baseline.json'))
    ])
    const privateKey = await keyFor(edition), publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' })
    const envelope = await createConsolePatch({ bases, version, channel: 'console-' + edition, privateKey, publicKey })
    const patch = verifyConsolePatch(envelope, publicKey)
    const out = join(release, edition), bundle = join(out, 'TCF Data Service Console Patch ' + version)
    await mkdir(out, { recursive: true }); await mkdir(bundle)
    for (const file of ['Apply Console Patch.ps1','Apply Console Patch.cmd','runtime.lock.json','src/console-patch.mjs','src/patch-format.mjs','src/target.mjs','src/dev-gateway-client.mjs','scripts/apply-console-patch.mjs','scripts/console-patch-lifecycle.mjs','scripts/console-patch-windows.ps1','scripts/console-startup.ps1']) {
      await mkdir(dirname(join(bundle, file)), { recursive: true }); await cp(join(root, file), join(bundle, file))
    }
    await writeFile(join(bundle, 'patch.json'), JSON.stringify(envelope))
    await writeFile(join(bundle, 'console-patch-public.pem'), publicKey)
    await writeFile(join(bundle, 'edition.json'), JSON.stringify({ edition }))
    await writeFile(join(bundle, 'README.txt'), `TCF Data Service Console ${version} offline patch (${edition})\r\n\r\nApproved base console versions: ${patch.bases.map(base => base.version).join(', ')}.\r\nElectron releases are not supported. The office installation version is not assumed.\r\nCompare the ZIP SHA-256 with the IT handoff before extracting/running. Older consoles have no preinstalled patch trust root; this manual package bootstraps that trust.\r\n\r\nRun Apply Console Patch.cmd as the same Windows account used for Data Service. If Data Service is running before sign-in through its registered startup task, right-click that same file, choose Run as administrator, and approve the Windows prompt. The updater verifies and restarts the existing task using its registered account and launch settings.\r\nVerification only: powershell.exe -NoProfile -File "Apply Console Patch.ps1" -VerifyOnly\r\nA custom installation can use -InstallRoot "C:\\path\\to\\console".\r\n\r\nThe updater verifies the Ed25519 signature, every base file, exact target and runtime, then stages and checks new files. It asks the existing worker to drain and exit, closes only this installation's read-only viewer, swaps program directories, and restarts previously running components.\r\nThe new worker version/generation and new viewer version/script hash must be confirmed. On startup failure it attempts a graceful stop and restores the previous program. Backups are retained beside the installation. A drain that cannot be confirmed refuses replacement; recovery never force-kills a worker.\r\nProfiles, credentials, queue files and pending batches stay in their existing APPDATA directory. API destination, runtime and boot task configuration do not change.\r\n\r\nRestart alone does not fetch or apply this patch. No auto-download receiver/server publication is included. This package has been prepared locally, not installed on the office computer.\r\n`)
    const archive = join(out, `tcf-data-service-${version}-${edition}-console-patch.zip`)
    const seven = join(workspace, 'app/node_modules/7zip-bin/win/x64/7za.exe')
    execFileSync(seven, ['a', '-tzip', '-mx=5', archive, '.'], { cwd: bundle, stdio: 'inherit', windowsHide: true })
    execFileSync(seven, ['t', archive], { stdio: 'inherit', windowsHide: true })
    const bytes = await readFile(archive)
    results.push({ version, edition, bases: patch.bases.map(base => base.version), archive, bundle, bytes: bytes.length, sha256: sha256(bytes), changedFiles: patch.files.length, targetSha256: patch.targetSha256, publicKeySha256: sha256(publicKey), createdAt: new Date().toISOString() })
  }
  await writeFile(join(release, 'PATCHES.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
}

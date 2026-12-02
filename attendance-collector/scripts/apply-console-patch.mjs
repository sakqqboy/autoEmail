import { readFile, writeFile, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyConsolePatch } from '../src/console-patch.mjs'
import { consoleTarget } from '../src/target.mjs'
import { windowsConsoleLifecycle } from './console-patch-lifecycle.mjs'

const [installArg, option] = process.argv.slice(2)
if (!installArg || option && option !== '--verify-only') throw Error('Usage: apply-console-patch.mjs INSTALL_ROOT [--verify-only]')
const installRoot = resolve(installArg), packageRoot = fileURLToPath(new URL('../', import.meta.url))
const envelope = JSON.parse(await readFile(join(packageRoot, 'patch.json'), 'utf8'))
const publicKey = await readFile(join(packageRoot, 'console-patch-public.pem'), 'utf8')
const target = consoleTarget(JSON.parse(await readFile(join(installRoot, 'target.json'), 'utf8')))
const profileRoot = join(process.env.APPDATA, target.profile)
const canonicalRoot = join(process.env.LOCALAPPDATA, 'Programs', target.local ? 'TCF Connect Data Service Console DEV' : 'TCF Connect Data Service Console')
const taskEdition = resolve(canonicalRoot).toLowerCase() === installRoot.toLowerCase() ? target.local ? 'DEV' : 'Production' : undefined
try {
  if(option !== '--verify-only') await lstat(join(profileRoot, 'console-key.dpapi')).catch(() => { throw Error('The existing protected profile is unavailable. Run the patch as the Windows account used for installation.') })
  const edition = JSON.parse(await readFile(join(packageRoot,'edition.json'),'utf8'))
  const enableAutomatic = taskEdition==='Production' && edition.enableAutomatic===true
  const result = await applyConsolePatch({ installRoot, envelope, publicKey, verifyOnly: option === '--verify-only', lifecycle: windowsConsoleLifecycle({ installRoot, profileRoot, taskEdition, enableAutomatic }) })
  if (option !== '--verify-only') await writeFile(join(profileRoot, 'console-patch-result.json'), JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2))
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  const diagnostic = { at: new Date().toISOString(), message: String(error.message).slice(0, 4000), installationChanged: 'not assumed; see error and current status' }
  for (let cause = error, count = 0; cause && count < 8; cause = cause.cause, count++) if (cause.processInspection) { diagnostic.processInspection = cause.processInspection; break }
  console.error(error.message)
  const reports = [join(packageRoot, 'console-patch-diagnostic.json')]
  if (option !== '--verify-only') reports.unshift(join(profileRoot, 'console-patch-diagnostic.json'))
  for (const report of reports) {
    try {
      await writeFile(report, JSON.stringify(diagnostic, null, 2))
      console.error('Diagnostic saved: ' + report)
      break
    } catch { console.error('Could not save diagnostic to ' + report) }
  }
  process.exitCode = 1
}

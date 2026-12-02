import { verify } from 'node:crypto'
import { readFile, writeFile, mkdir, cp, rename, lstat } from 'node:fs/promises'
import { join, resolve, dirname, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { sha256, compareVersions, patchMaxBytes } from './patch-format.mjs'

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const pathName = value => typeof value === 'string' && /^(?:src\/|scripts\/)?[A-Za-z0-9 _.-]+\.(?:mjs|cjs|ps1|cmd|json|txt|pem|py)$/.test(value) && !value.includes('..')
const normalize = value => value.replaceAll('\\', '/')
export async function fileHash(path) { return sha256(await readFile(path)) }
export function verifyConsolePatch(envelope, publicKey) {
  if (typeof envelope?.payload !== 'string' || envelope.payload.length > patchMaxBytes * 2 || typeof envelope.signature !== 'string' || envelope.signature.length > 100) throw Error('Invalid console patch envelope.')
  const bytes = Buffer.from(envelope.payload, 'base64')
  if (!verify(null, bytes, publicKey, Buffer.from(envelope.signature, 'base64'))) throw Error('Console patch signature failed.')
  const patch = JSON.parse(bytes)
  if (patch.format !== 2 || patch.product !== 'tcf-connect-data-service-console' || !['console-production', 'console-dev'].includes(patch.channel) ||
      !digest(patch.runtimeSha256) || !digest(patch.targetSha256) || !Array.isArray(patch.bases) || !patch.bases.length || !Array.isArray(patch.files) || !patch.files.length) throw Error('Unsupported console patch.')
  const paths = new Set()
  for (const file of patch.files) {
    if (!pathName(file.path) || ['target.json', 'runtime.lock.json'].includes(file.path) || !digest(file.sha256) || typeof file.data !== 'string' || paths.has(file.path.toLowerCase())) throw Error('Invalid console patch file.')
    paths.add(file.path.toLowerCase())
    if (sha256(Buffer.from(file.data, 'base64')) !== file.sha256) throw Error('Console patch file integrity failed.')
  }
  for (const base of patch.bases) {
    if (compareVersions(patch.version, base.version) <= 0 || !Array.isArray(base.files) || !base.files.length) throw Error('Invalid console patch base.')
    const names = new Set()
    for (const file of base.files) {
      if (typeof file.file !== 'string' || file.file.includes('..') || /^[\/]|:/.test(file.file) || !digest(file.sha256) || names.has(normalize(file.file).toLowerCase())) throw Error('Invalid base file map.')
      names.add(normalize(file.file).toLowerCase())
    }
    for (const required of ['runtime/node.exe', 'runtime.lock.json', 'target.json', 'package.json', 'src/console-worker.mjs', 'Start Data Service.ps1']) {
      if (!names.has(required.toLowerCase())) throw Error('Console patch base is incomplete.')
    }
  }
  return patch
}

async function safePath(root, relative) {
  const path = resolve(root, relative)
  if (!path.startsWith(resolve(root) + sep)) throw Error('Patch path escaped the installation.')
  let cursor = path
  while (cursor !== resolve(root)) {
    try { if ((await lstat(cursor)).isSymbolicLink()) throw Error('Linked files are not supported by console patches.') } catch (error) { if (error.code !== 'ENOENT') throw error }
    cursor = dirname(cursor)
  }
  if ((await lstat(root)).isSymbolicLink()) throw Error('Linked installations are not supported.')
  return path
}

export async function planConsolePatch({ installRoot, envelope, publicKey }) {
  installRoot = resolve(installRoot)
  const patch = verifyConsolePatch(envelope, publicKey)
  const trust = patch.files.find(file => file.path === 'console-patch-public.pem')
  if (!trust || Buffer.from(trust.data, 'base64').toString('utf8').trim() !== String(publicKey).trim()) throw Error('Patch must retain the verified console signing key.')
  const pkg = JSON.parse(await readFile(join(installRoot, 'package.json'), 'utf8'))
  if (pkg.name !== 'tcf-connect-data-service' || pkg.main !== 'src/console-worker.mjs') throw Error('This patch requires an existing console installation; Electron is not supported.')
  const base = patch.bases.find(value => value.version === pkg.version)
  if (!base) throw Error('The installed console version is not an approved patch base.')
  const targetBytes = await readFile(join(installRoot, 'target.json'))
  const target = JSON.parse(targetBytes)
  if (sha256(targetBytes) !== patch.targetSha256 || (target.environment === 'production' ? 'console-production' : 'console-dev') !== patch.channel) throw Error('Console patch target does not match this installation.')
  if (await fileHash(join(installRoot, 'runtime/node.exe')) !== patch.runtimeSha256) throw Error('Console patch runtime does not match.')
  for (const file of base.files) {
    if (await fileHash(await safePath(installRoot, normalize(file.file))) !== file.sha256) throw Error('Installed base differs: ' + file.file)
  }
  // Future patches must match the installed trust root. Legacy console releases
  // bootstrap trust through this explicitly obtained/verified offline package.
  try { if ((await readFile(join(installRoot, 'console-patch-public.pem'), 'utf8')).trim() !== String(publicKey).trim()) throw Error('Installed console patch trust key differs.') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const basePaths = new Set(base.files.map(file => normalize(file.file).toLowerCase()))
  for (const file of patch.files) {
    const path = await safePath(installRoot, file.path)
    if (!basePaths.has(file.path.toLowerCase())) {
      try { await lstat(path); throw Error('Patch would replace an untracked file: ' + file.path) } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
  return { installRoot, patch, base }
}

export async function stageConsolePatch(plan, stage, { preserveExtra = false } = {}) {
  if (preserveExtra) {
    await cp(plan.installRoot,stage,{recursive:true,errorOnExist:true,force:false})
  } else {
    await mkdir(stage)
    for (const entry of plan.base.files) {
      const name = normalize(entry.file), path = await safePath(stage, name)
      await mkdir(dirname(path), { recursive: true })
      await cp(await safePath(plan.installRoot, name), path)
    }
  }
  const final = new Map(plan.base.files.map(file => [normalize(file.file), file.sha256]))
  for (const file of plan.patch.files) {
    const path = await safePath(stage, file.path)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, Buffer.from(file.data, 'base64'))
    final.set(file.path, file.sha256)
  }
  for (const [file, hash] of final) if (await fileHash(await safePath(stage, file)) !== hash) throw Error('Staged console verification failed: ' + file)
  for (const file of final.keys()) if (file.endsWith('.mjs')) {
    const text = await readFile(join(stage, file), 'utf8')
    for (const [, relative] of text.matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g)) {
      const dependency = resolve(dirname(join(stage, file)), relative)
      if (!dependency.startsWith(stage + sep)) throw Error('Staged dependency escaped installation.')
      await lstat(dependency).catch(() => { throw Error('Staged dependency missing: ' + relative) })
    }
  }
  for (const required of ['src/console-monitors.mjs', 'scripts/console-monitor-view.ps1', 'scripts/console-view.ps1']) await lstat(join(stage, required)).catch(() => { throw Error('Incomplete console patch: ' + required) })
  if (JSON.parse(await readFile(join(stage, 'package.json'), 'utf8')).version !== plan.patch.version) throw Error('Patch version metadata mismatch.')
  await writeFile(join(stage, 'SHA256.json'), JSON.stringify([...final].map(([file, sha256]) => ({ file, sha256 })), null, 2))
}

export async function applyConsolePatch({ installRoot, envelope, publicKey, lifecycle, verifyOnly = false }) {
  const plan = await planConsolePatch({ installRoot, envelope, publicKey })
  if (verifyOnly) return { verified: true, fromVersion: plan.base.version, version: plan.patch.version, channel: plan.patch.channel }
  const id = randomUUID(), stage = plan.installRoot + '.patch-' + id, backup = plan.installRoot + '.backup-' + id, failed = plan.installRoot + '.failed-' + id
  await stageConsolePatch(plan, stage, {preserveExtra:true})
  let prior, moved = false, swapped = false
  try {
    prior = await lifecycle.stop(plan)
    // Recheck after drain: no partial/stale base is replaced.
    await planConsolePatch({ installRoot: plan.installRoot, envelope, publicKey })
    await rename(plan.installRoot, backup); moved = true
    await rename(stage, plan.installRoot); swapped = true
    await lifecycle.start({ ...plan, prior, version: plan.patch.version })
    return { updated: true, fromVersion: plan.base.version, version: plan.patch.version, backup, channel: plan.patch.channel }
  } catch (error) {
    if (moved) {
      try {
        if (swapped) { await lifecycle.stopNew({ ...plan, prior }); await rename(plan.installRoot, failed) }
        await rename(backup, plan.installRoot)
        await lifecycle.start({ ...plan, prior, version: plan.base.version, rollback: true })
      } catch (recovery) { throw new Error('Patch failed; recovery needs attention. Original backup: ' + backup, { cause: recovery }) }
    } else if (prior) await lifecycle.start({ ...plan, prior, version: plan.base.version, rollback: true })
    throw new Error('Patch failed; previous version ' + (moved ? 'restored. ' : 'kept. ') + error.message, { cause: error })
  }
}

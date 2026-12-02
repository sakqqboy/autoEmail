import { generateKeyPairSync, sign, createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'
import { compareVersions, downloadRelease, extractRelease, fetchRelease, safeEntryPath, verifyRelease, type Release } from '../src/main/updater/package'

const keys = generateKeyPairSync('ed25519')
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
const release: Release = { format: 1, version: '0.6.7', runtime: '35.7.5', archive: 'tcf-connect-0.6.7-windows.zip', sha256: 'a'.repeat(64), bytes: 32 }
const envelope = (value: unknown) => {
  const payload = Buffer.from(JSON.stringify(value))
  return { payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') }
}
const temporary: string[] = []
async function temp(): Promise<string> { const path = await mkdtemp(join(tmpdir(), 'tcf-updater-test-')); temporary.push(path); return path }
afterEach(async () => { for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true }) })

describe('signed update packages', () => {
  it('orders numeric versions and refuses malformed versions', () => {
    expect(compareVersions('0.6.10', '0.6.7')).toBe(1)
    expect(compareVersions('0.6.7', '0.6.7')).toBe(0)
    expect(compareVersions('0.6.6', '0.6.7')).toBe(-1)
    expect(() => compareVersions('0.6.7-unsafe', '0.6.7')).toThrow()
  })
  it('requires a valid signature from the embedded release key', () => {
    expect(verifyRelease(envelope(release), publicKey)).toEqual(release)
    const changed = envelope(release)
    changed.payload = Buffer.from(JSON.stringify({ ...release, version: '99.0.0' })).toString('base64')
    expect(() => verifyRelease(changed, publicKey)).toThrow(/signature/)
    const wrong = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(() => verifyRelease(envelope(release), wrong)).toThrow(/signature/)
  })
  it('refuses redirects, foreign paths, oversized releases and invalid hashes', () => {
    for (const override of [{ archive: '../foreign.zip' }, { archive: 'https://elsewhere/file.zip' }, { bytes: 9999999999 }, { sha256: 'invalid' }, { version: '1.2' }]) {
      expect(() => verifyRelease(envelope({ ...release, ...override }), publicKey)).toThrow()
    }
  })
  it('fails closed when the release service is unavailable or not authentic', async () => {
    const unavailable = (async () => new Response('', { status: 503 })) as typeof fetch
    await expect(fetchRelease(publicKey, unavailable)).rejects.toThrow(/unavailable/)
    const malformed = (async () => new Response(JSON.stringify({ payload: '', signature: '' }))) as typeof fetch
    await expect(fetchRelease(publicKey, malformed)).rejects.toThrow(/signature/)
  })
  it('checks download length and hash before accepting any archive', async () => {
    const bytes = Buffer.from('signed package bytes')
    const valid = { ...release, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    const request = (async () => new Response(bytes)) as typeof fetch
    const progress: number[] = []
    expect(await downloadRelease(valid, (value) => progress.push(value), request)).toEqual(bytes)
    expect(progress.at(-1)).toBe(100)
    await expect(downloadRelease({ ...valid, bytes: bytes.length - 1 }, () => {}, request)).rejects.toThrow(/size/)
    await expect(downloadRelease({ ...valid, bytes: bytes.length + 1 }, () => {}, request)).rejects.toThrow(/integrity/)
    await expect(downloadRelease({ ...valid, sha256: '0'.repeat(64) }, () => {}, request)).rejects.toThrow(/integrity/)
  })
  it('refuses Windows traversal, device names and alternate streams', () => {
    for (const name of ['../escape', '/root', 'C:/escape', 'dir/../escape', 'dir\\escape', 'file:stream', 'CON.txt', 'x/NUL', 'name.']) {
      expect(() => safeEntryPath('C:/test', name), name).toThrow()
    }
  })
  it('extracts a valid package and rejects a version mismatch', async () => {
    const zip = new JSZip()
    zip.file('version.txt', release.version).file('runtime.txt', release.runtime)
      .file('TCF Connect.exe', 'fixture').file('resources/app.asar', 'fixture').file('resources/install-update.ps1', 'fixture')
    const bytes = await zip.generateAsync({ type: 'nodebuffer' })
    const valid = { ...release, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    const stage = await temp()
    await extractRelease(bytes, valid, stage)
    expect(await readFile(join(stage, 'version.txt'), 'utf8')).toBe(release.version)
    await expect(extractRelease(bytes, { ...valid, version: '0.6.8' }, await temp())).rejects.toThrow(/version mismatch/)
  })
})

describe.skipIf(process.platform !== 'win32')('Windows transactional installation', () => {
  async function fixture(relaunch = false, local = false) {
    const root = await temp()
    const target = join(root, local ? 'TCF Connect Local' : 'TCF Connect')
    const stage = target + '.stage-test'
    const backup = target + '.backup-test'
    for (const [path, text] of [[target, 'old'], [stage, 'new']]) {
      await mkdir(join(path!, 'resources'), { recursive: true })
      await writeFile(join(path!, 'resources/app.asar'), text!)
      await writeFile(join(path!, local ? 'TCF Connect Local.exe' : 'TCF Connect.exe'), 'Not executable: test fixture')
      if (local) await writeFile(join(path!, 'local-build.txt'), path === stage ? 'TCF Connect Local 0.6.7' : 'TCF Connect Local 0.6.6')
      await writeFile(join(path!, 'version.txt'), path === stage ? '0.6.7' : '0.6.6')
    }
    const planFile = join(root, 'plan.json')
    await writeFile(planFile, JSON.stringify({ target, stage, backup, parentPid: 0, version: '0.6.7', relaunch }))
    const run = () => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, '../scripts/install-update.ps1'), '-PlanFile', planFile], { encoding: 'utf8', windowsHide: true, timeout: 15000 })
    return { target, stage, backup, planFile, run }
  }
  it('replaces the installation only after staging and keeps the exact previous copy', async () => {
    const test = await fixture()
    test.run()
    expect(await readFile(join(test.target, 'resources/app.asar'), 'utf8')).toBe('new')
    expect(await readFile(join(test.backup, 'resources/app.asar'), 'utf8')).toBe('old')
  })
  it('installs the Local edition without mixing it with the Production installation', async () => {
    const test = await fixture(false,true)
    const production = join(test.target, '..', 'TCF Connect')
    await mkdir(production)
    await writeFile(join(production,'version.txt'),'production-fixture')
    test.run()
    expect(await readFile(join(test.target, 'local-build.txt'), 'utf8')).toBe('TCF Connect Local 0.6.7')
    expect(await readFile(join(test.backup, 'local-build.txt'), 'utf8')).toBe('TCF Connect Local 0.6.6')
    expect(await readFile(join(production, 'version.txt'), 'utf8')).toBe('production-fixture')
  }, 20000)
  it('leaves the current install untouched when staging is incomplete', async () => {
    const test = await fixture()
    await rm(join(test.stage, 'resources/app.asar'))
    expect(test.run).toThrow()
    expect(await readFile(join(test.target, 'resources/app.asar'), 'utf8')).toBe('old')
  })
  it('rolls back when the replacement cannot start', async () => {
    const test = await fixture(true)
    expect(test.run).toThrow()
    expect(await readFile(join(test.target, 'resources/app.asar'), 'utf8')).toBe('old')
    expect(JSON.parse(await readFile(test.target + '.update-state.json', 'utf8')).status).toBe('failed')
  })
})

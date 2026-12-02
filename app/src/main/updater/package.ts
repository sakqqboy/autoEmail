import { createHash, verify } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import JSZip from 'jszip'

export const RELEASE_ORIGIN = 'https://kpconnext.com'
export const RELEASE_MANIFEST = `${RELEASE_ORIGIN}/api/v1/client-updates/latest.json`
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export interface Release {
  format: 1
  version: string
  runtime: string
  archive: string
  sha256: string
  bytes: number
}

export function compareVersions(a: string, b: string): number {
  if (!VERSION.test(a) || !VERSION.test(b)) throw new Error('Invalid release version.')
  const right = b.split('.').map(Number)
  for (const [i, part] of a.split('.').map(Number).entries()) {
    if (part !== right[i]) return part > right[i]! ? 1 : -1
  }
  return 0
}

/** Authenticate the exact payload bytes before parsing any download location. */
export function verifyRelease(envelope: unknown, publicKey: string): Release {
  if (!envelope || typeof envelope !== 'object') throw new Error('Invalid update manifest.')
  const { payload, signature } = envelope as Record<string, unknown>
  if (typeof payload !== 'string' || payload.length > 16000 || typeof signature !== 'string' || signature.length > 200) {
    throw new Error('Invalid update signature.')
  }
  const bytes = Buffer.from(payload, 'base64')
  if (!verify(null, bytes, publicKey, Buffer.from(signature, 'base64'))) throw new Error('The update signature could not be verified.')
  const release = JSON.parse(bytes.toString('utf8')) as Release
  if (release.format !== 1 || !VERSION.test(release.version) || !VERSION.test(release.runtime) ||
      !/^tcf-connect-\d+\.\d+\.\d+-windows\.zip$/.test(release.archive) ||
      !/^[a-f0-9]{64}$/.test(release.sha256) || !Number.isSafeInteger(release.bytes) ||
      release.bytes <= 0 || release.bytes > 512 * 1024 * 1024) throw new Error('Unsupported update package.')
  return release
}

export async function fetchRelease(publicKey: string, request: typeof fetch = fetch): Promise<Release> {
  const response = await request(RELEASE_MANIFEST, { redirect: 'error', headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error('The update service is unavailable. Check your connection and try again.')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The update service returned no manifest.')
  const parts: Uint8Array[] = []
  let length = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    length += chunk.value.length
    if (length > 20000) { await reader.cancel(); throw new Error('Invalid update manifest size.') }
    parts.push(chunk.value)
  }
  return verifyRelease(JSON.parse(Buffer.concat(parts).toString('utf8')), publicKey)
}

export async function downloadRelease(release: Release, progress: (value: number) => void, request: typeof fetch = fetch): Promise<Buffer> {
  const response = await request(`${RELEASE_ORIGIN}/api/v1/client-updates/${release.archive}`, {
    redirect: 'error', headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10 * 60 * 1000)
  })
  if (!response.ok || !response.body) throw new Error('The update could not be downloaded. Try again.')
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let length = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    length += chunk.value.length
    if (length > release.bytes) { await reader.cancel(); throw new Error('The update size does not match its signed manifest.') }
    parts.push(chunk.value)
    progress(Math.floor(length / release.bytes * 100))
  }
  const bytes = Buffer.concat(parts)
  if (length !== release.bytes || createHash('sha256').update(bytes).digest('hex') !== release.sha256) {
    throw new Error('The downloaded update failed its integrity check. Try again.')
  }
  return bytes
}

export function safeEntryPath(root: string, name: string): string {
  if (!name || name.includes('\\') || name.includes(':') || name.startsWith('/') ||
      name.split('/').some((part) => part === '..' || part === '.' || /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) throw new Error('Unsafe update archive path.')
  const path = resolve(root, name)
  if (!path.startsWith(resolve(root) + sep)) throw new Error('Unsafe update archive path.')
  return path
}

/** A fresh sibling directory is prepared completely before the live install changes. */
export async function extractRelease(bytes: Buffer, release: Release, stage: string,
  disk: Pick<typeof import('node:fs/promises'), 'mkdir' | 'readFile' | 'writeFile'> = { mkdir, readFile, writeFile }
): Promise<void> {
  if (createHash('sha256').update(bytes).digest('hex') !== release.sha256) throw new Error('Update integrity check failed.')
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true })
  const entries = Object.values(zip.files)
  if (entries.length > 6000) throw new Error('Too many update files.')
  let expanded = 0
  const seen = new Set<string>()
  for (const entry of entries) {
    const original = (entry as typeof entry & { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name
    const path = safeEntryPath(stage, original)
    if (seen.has(path.toLowerCase())) throw new Error('Duplicate update file.')
    seen.add(path.toLowerCase())
    const permissions = Number(entry.unixPermissions ?? 0)
    if ((permissions & 0xf000) === 0xa000) throw new Error('Update archives cannot contain links.')
    if (entry.dir) { await disk.mkdir(path, { recursive: true }); continue }
    const content = await entry.async('nodebuffer')
    expanded += content.length
    if (expanded > 1536 * 1024 * 1024) throw new Error('Update is too large to install.')
    await disk.mkdir(dirname(path), { recursive: true })
    await disk.writeFile(path, content, { flag: 'wx' })
  }
  if ((await disk.readFile(join(stage, 'version.txt'), 'utf8')).trim() !== release.version ||
      (await disk.readFile(join(stage, 'runtime.txt'), 'utf8')).trim() !== release.runtime) throw new Error('Update version mismatch.')
  for (const required of ['TCF Connect.exe', 'resources/app.asar', 'resources/install-update.ps1']) {
    if ((await disk.readFile(join(stage, required))).length === 0) throw new Error('The update is incomplete.')
  }
}

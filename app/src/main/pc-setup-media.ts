import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Full IT installs carry the offline files. Auto-updated clients fetch only
 * the applications selected by IT. The worker checks their hashes again. */
export async function ensurePcSetupMedia(folder: string, apps: string[], apiUrl: string, token: string, current: () => void, request = fetch): Promise<void> {
  if (!apps.length) return
  const manifest = JSON.parse(await readFile(join(folder, 'installers.json'), 'utf8')) as Record<string,{file:string;sha256:string}>
  const media = join(folder, 'media')
  await mkdir(media, {recursive:true})
  for (const id of new Set(apps)) {
    current()
    const entry = manifest[id]
    if (!entry || !/^[a-z0-9-]+\.(msi|exe)$/i.test(entry.file) || !/^[A-F0-9]{64}$/.test(entry.sha256)) throw new Error('Unrecognized PC Setup media.')
    const target = join(media, entry.file)
    try {
      if ((await stat(target)).isFile()) continue
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    const url = new URL(apiUrl)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))) throw new Error('PC Setup media needs the authenticated TCF API.')
    const response = await request(apiUrl + '/pc-setup/media/' + entry.sha256, {
      headers: {Authorization:'Bearer ' + token}, redirect:'error', signal:AbortSignal.timeout(900_000)
    })
    if (!response.ok || !response.body) throw new Error('Could not download ' + entry.file + ' from the TCF server (' + response.status + ').')
    const temporary = target + '.' + randomUUID() + '.tmp'
    const reader = response.body.getReader()
    try {
      const output = await open(temporary, 'wx')
      const hash = createHash('sha256')
      let size = 0
      try {
        for (;;) {
          const {done,value} = await reader.read()
          if (done) break
          current()
          size += value.byteLength
          if (size > 512 * 1024 * 1024) throw new Error('PC Setup media exceeds its size limit.')
          hash.update(value)
          await output.writeFile(value)
        }
      } finally { await output.close() }
      if (hash.digest('hex').toUpperCase() !== entry.sha256) throw new Error('Installer checksum mismatch: ' + entry.file)
      current()
      await rename(temporary, target)
    } finally {
      await reader.cancel().catch(() => {})
      await rm(temporary, {force:true})
    }
  }
}

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ensurePcSetupMedia } from '../src/main/pc-setup-media'

let folder: string
const bytes = 'verified media fixture'
const digest = createHash('sha256').update(bytes).digest('hex').toUpperCase()
const api = 'https://fixture.invalid/api/v1'
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'tcf-pc-media-'))
  await writeFile(join(folder, 'installers.json'), JSON.stringify({chrome:{file:'chrome.msi',sha256:digest}}))
})
afterEach(async () => { await rm(folder, {recursive:true,force:true}) })

it('downloads only selected missing media and reuses the local copy', async () => {
  const request = vi.fn(async () => new Response(bytes))
  const ensure = (apps: string[]) => ensurePcSetupMedia(folder, apps, api, 'test-token', () => {}, request)
  await ensure([])
  expect(request).not.toHaveBeenCalled()
  await ensure(['chrome','chrome'])
  await ensure(['chrome'])
  expect(request).toHaveBeenCalledExactlyOnceWith(api + '/pc-setup/media/' + digest,
    expect.objectContaining({headers:{Authorization:'Bearer test-token'},redirect:'error'}))
  expect(await readFile(join(folder,'media','chrome.msi'),'utf8')).toBe(bytes)
})
it('never installs or leaves a partial file after a bad digest', async () => {
  await expect(ensurePcSetupMedia(folder,['chrome'],api,'test-token',() => {}, async () => new Response('different')))
    .rejects.toThrow('checksum mismatch')
  expect(await readdir(join(folder,'media'))).toEqual([])
})

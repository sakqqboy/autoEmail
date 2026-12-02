import { app } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Marker is installed only in the isolated Local package. */
export function isLocalBuild(): boolean {
  return existsSync(join(dirname(app.getPath('exe')), 'local-build.txt'))
}

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { windowsRouteHelper } from './windows-route-snapshot.ts'
import type { WindowsOfficeSnapshot } from './native.ts'

const exec = promisify(execFile)
/** A busy machine must not turn each timed-out fast read into another WMI query. */
export async function readWindowsRouteSnapshot(fallback: string): Promise<WindowsOfficeSnapshot> {
  const result = await exec('python.exe', ['-I', '-S', '-c', windowsRouteHelper], {
    timeout: 10_000, windowsHide: true, maxBuffer: 65536
  }).catch(error => {
    if (error?.killed || error?.code === 'ETIMEDOUT') throw error
    // Machines without a usable Python runtime keep the original Windows reader.
    return exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', fallback], {
      timeout: 20_000, windowsHide: true, maxBuffer: 65536
    })
  })
  return JSON.parse(result.stdout) as WindowsOfficeSnapshot
}

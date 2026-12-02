import { execFile } from 'node:child_process'
import { isIP, Socket } from 'node:net'
import type { NetworkProbeJob, NetworkProbeResult } from '../../shared/networkMonitor'

/** No application payload is sent. Ping/TCP measures connectivity only. */
export async function probeNetwork(job: NetworkProbeJob): Promise<NetworkProbeResult> {
  if (isIP(job.ip) !== 4 || !['PING','TCP'].includes(job.method)) return failure('PROBE_ERROR')
  const start = Date.now()
  if (job.method === 'PING') return new Promise(resolve => {
    const args = process.platform === 'win32' ? ['-4','-n','1','-w','2000',job.ip] : ['-n','-c','1','-W','2',job.ip]
    execFile('ping', args, { timeout: 3500, windowsHide: true, maxBuffer: 16384 }, (error, stdout) => {
      // Windows can exit 0 for an ICMP destination-unreachable reply. TTL is
      // present only in an echo reply, including on localized Windows systems.
      const replied = process.platform === 'win32' ? /ttl=\d+/i.test(stdout) : /\bttl[= ]\d+/i.test(stdout)
      resolve(!error && replied ? success(start) : failure(error && 'code' in error && error.code === 'ENOENT' ? 'PROBE_ERROR' : 'UNREACHABLE'))
    })
  })
  if (!Number.isInteger(job.port) || job.port! < 1 || job.port! > 65535) return failure('PROBE_ERROR')
  return new Promise(resolve => {
    const socket = new Socket()
    let done = false
    const finish = (result: NetworkProbeResult): void => {
      if (done) return
      done = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(2500)
    socket.once('connect', () => finish(success(start)))
    socket.once('timeout', () => finish(failure('TIMEOUT')))
    socket.once('error', (error: NodeJS.ErrnoException) => finish(failure(error.code === 'ECONNREFUSED' ? 'REFUSED' : 'UNREACHABLE')))
    socket.connect(job.port!, job.ip)
  })
}
const success = (start: number): NetworkProbeResult => ({ reachable: true, latencyMs: Math.min(10000,Date.now()-start), error: null })
const failure = (error: NetworkProbeResult['error']): NetworkProbeResult => ({ reachable: false, latencyMs: null, error })

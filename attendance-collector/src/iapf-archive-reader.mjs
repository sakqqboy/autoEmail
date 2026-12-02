import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { officeSource, routes } from './office-lan.mjs'

const endpoint = '192.168.10.10'
const nativeScript = fileURLToPath(new URL('../vendor/hip/read-attendance.ps1', import.meta.url))

export function parseIapfArchive(text) {
  const read = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (read?.ok !== true || read.complete !== true || read.loadResult !== 1 || read.endResult !== -7 ||
      !Array.isArray(read.records) || read.records.length > 250000 || read.recordsRead !== read.records.length) {
    throw Error('IAPF did not return a complete attendance read.')
  }
  return read.records.map(row => {
    // The HIP SDK returns a padded string field. Preserve leading zeros and
    // retain genuine blank fields without guessing a person.
    const raw = row?.deviceUserId
    const id = typeof raw === 'string' ? raw.split(/[ \0]/, 1)[0] : null
    if (id === null || raw.length > 128 || (!id && raw !== '' && !/^ {16}/.test(raw)) ||
        /[\x00-\x1f\x7f-\x9f]/.test(id) ||
        typeof row.recordTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/.test(row.recordTime) ||
        !Number.isFinite(Date.parse(row.recordTime)) ||
        [row.status, row.punch].some(value => !Number.isInteger(value) || value < 0 || value > 255)) {
      throw Error('IAPF returned an invalid attendance record.')
    }
    return { deviceUserId: id, recordTime: row.recordTime, status: row.status, punch: row.punch }
  })
}

export const validIapfKey = key => Number.isInteger(key) && key >= 0 && key <= 2147483647

function readNative(commKey, signal) {
  return new Promise((resolve, reject) => {
    const executable = join(process.env.SystemRoot, 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-File', nativeScript], {
      windowsHide: true, signal, stdio: ['pipe', 'pipe', 'pipe']
    })
    const chunks = []
    let size = 0, failure
    const timer = setTimeout(() => {
      failure = Error('IAPF scanner read timed out.')
      child.kill()
    }, 65000)
    child.stdout.on('data', part => {
      size += part.length
      if (size <= 64 * 1024 * 1024) chunks.push(part)
      else { failure = Error('IAPF scanner read exceeded its size limit.'); child.kill() }
    })
    child.stderr.resume()
    child.on('error', () => { failure ??= Error('IAPF reader could not start or was cancelled.') })
    child.stdin.on('error', () => { failure ??= Error('IAPF reader did not accept its input.') })
    child.on('close', code => {
      clearTimeout(timer)
      if (failure || code !== 0) reject(failure ?? Error('IAPF reader did not complete.'))
      else resolve(Buffer.concat(chunks).toString('utf8'))
    })
    // Credentials cross only the private child stdin pipe.
    child.stdin.end(JSON.stringify({ ip: endpoint, port: 5005, machineNumber: 1, commKey }) + '\n')
  })
}

export async function iapfArchiveAddress(trustedNetworks, { interfaces = os.networkInterfaces, readRoutes = routes } = {}) {
  const table = await readRoutes()
  const address = officeSource(endpoint, interfaces(), table, { mode: 'auto', officeLanOnly: true, trustedNetworks })
  if (!address) throw Error('Waiting for a remembered IAPF office LAN.')
  return address
}

export async function readIapfArchive({ commKey, trustedNetworks, signal, interfaces, readRoutes, reader = readNative }) {
  if (!validIapfKey(commKey)) throw Error('Set the IAPF scanner communication key in the installer.')
  await iapfArchiveAddress(trustedNetworks, { interfaces, readRoutes })
  signal.throwIfAborted()
  return parseIapfArchive(await reader(commKey, signal))
}

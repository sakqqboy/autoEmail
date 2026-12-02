import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'

if (os.hostname().toLowerCase() !== 'teame-pukani') throw Error('Run this verification on office computer TeamE-PuKani (192.168.1.20).')
const root = join(process.env.APPDATA, 'TCF Attendance Collector')
const output = join(dirname(fileURLToPath(import.meta.url)), '..', 'office-data-result.json')
const wait = process.argv.includes('--wait'), until = Date.now() + (wait ? 240000 : 0)
let result
do {
  let archive, employees
  try {
    const monitor = JSON.parse(readFileSync(join(root, 'console-monitors.json'), 'utf8'))
    archive = new DatabaseSync(join(root, 'attendance-archive.sqlite'), { readOnly: true })
    employees = new DatabaseSync(join(root, 'employees.sqlite'), { readOnly: true })
    const scans = archive.prepare("SELECT count(*) AS storedRecords,min(record_time) AS earliestScanAt,max(record_time) AS latestScanAt FROM records WHERE terminal='tcf'").get()
    const checkpoint = archive.prepare("SELECT last_read_at AS lastFullReadAt,downloaded AS recordsInLastFullRead,added FROM read_checkpoint WHERE terminal='tcf'").get()
    const employeeSnapshot = employees.prepare('SELECT source,received_at AS receivedAt,total AS receivedRecords FROM snapshot WHERE id=1').get()
    const counts = employees.prepare('SELECT count(*) AS storedRecords,coalesce(sum(present),0) AS currentRecords FROM employees').get()
    const fresh = value => Number.isFinite(Date.parse(value)) && Date.now() - Date.parse(value) >= -30000 && Date.now() - Date.parse(value) < 660000
    const success = monitor.service?.state === 'running' && monitor.service.version === '1.8.6' &&
      Date.now() - Date.parse(monitor.updatedAt) < 35000 && monitor.localStore?.running &&
      !monitor.localStore.scanner.error && !monitor.localStore.employees.error && fresh(checkpoint?.lastFullReadAt) &&
      fresh(employeeSnapshot?.receivedAt) && employeeSnapshot.receivedRecords === counts.currentRecords
    result = { checkedAt: new Date().toISOString(), computer: os.hostname(), success: !!success,
      dataServiceVersion: monitor.service?.version, tcf: { database: 'attendance-archive.sqlite', source: '192.168.1.163:4370', ...scans, ...checkpoint },
      employees: { database: 'employees.sqlite', ...employeeSnapshot, ...counts },
      scannerError: monitor.localStore?.scanner.error ?? null, employeeError: monitor.localStore?.employees.error ?? null }
  } catch {
    result = { checkedAt: new Date().toISOString(), computer: os.hostname(), success: false,
      message: 'Waiting for the Data Service office databases and their first complete reads.' }
  } finally { archive?.close(); employees?.close() }
  if (result.success || Date.now() >= until) break
  await pause(2000)
} while (true)
writeFileSync(output, JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
console.log('Verification saved to office-data-result.json beside the update.')
if (!result.success) process.exitCode = 2

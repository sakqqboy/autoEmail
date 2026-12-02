import { snapshot } from './scanner.mjs'
import { CENTRAL_API } from './target.mjs'
import { isIPv4 } from 'node:net'

// The installed service mirrors its central destination, independently of
// hostname, local IP, physical-LAN availability and human program grants.
export const officeStoreEnabled = target => target.base === CENTRAL_API && !target.local

export class OfficeStore {
  constructor({ archive, employees, central, address, secret, legacyStatus = () => ({}),
    reader = snapshot, now = Date.now, changed = () => {} }) {
    Object.assign(this, { archive, employees, central, address, secret, legacyStatus, reader, now, changed })
    this.running = false; this.jobs = new Set(); this.scannerError = null; this.employeeError = null; this.historyError = null
  }
  start() {
    if (this.running) return
    this.running = true; this.abort = new AbortController(); this.nextScanner = 0; this.nextEmployees = 0; this.nextHistory = 0
    this.timer = setInterval(() => this.tick(), 1000); this.tick()
  }
  tick() {
    if (!this.running) return
    for (const [key, due, method] of [['reading', 'nextScanner', 'readScanner'], ['mirroring', 'nextEmployees', 'readEmployees'], ...(this.central.machine ? [['historyReading', 'nextHistory', 'readHistory']] : [])]) {
      if (this[key] || this.now() < this[due]) continue
      this[key] = true
      const job = this[method]().finally(() => { this[key] = false; this.jobs.delete(job); this.changed(this.status()) })
      this.jobs.add(job)
    }
  }
  async readScanner() {
    this.nextScanner = this.now() + 600000
    const signal = this.abort.signal
    try {
      // Reuse the legacy reader's archive when it is already collecting. Never
      // open a second scanner connection alongside its real-time connection.
      if (this.legacyStatus().running) { this.scannerError = null; return }
      const settings = await this.central.stored('/scanner-attendance/settings')
      signal.throwIfAborted()
      const terminal = settings.terminals?.find(row => row.id === 'tcf')
      if (terminal?.ip !== '192.168.1.163' || terminal.port !== 4370) throw Error('The central TCF scanner identity does not match 192.168.1.163:4370.')
      const source = await this.address()
      signal.throwIfAborted()
      if (!isIPv4(source)) throw Error('A verified physical office LAN source is required for the scanner.')
      if (this.legacyStatus().running) return
      const rows = await this.reader({ host: '192.168.1.163', port: 4370, localAddress: source, commKey: this.secret('commKey') ?? 0 }, signal)
      signal.throwIfAborted()
      this.archive.save('tcf', rows, { readAt: new Date(this.now()).toISOString() })
      this.scannerError = null
    } catch (error) {
      if (!signal.aborted) this.scannerError = error.message
    }
  }
  async readEmployees() {
    this.nextEmployees = this.now() + 300000
    const signal = this.abort.signal
    try {
      if (this.central.machine) {
        const snapshot = await this.central.stored('/employees')
        signal.throwIfAborted()
        this.employees.save(snapshot.rows, snapshot.total, snapshot.receivedAt)
        this.employeeError = null; return
      }
      const before = await this.central.stored('/workspace/directory/summary')
      signal.throwIfAborted()
      const rows = await this.central.stored('/workspace/directory/employees')
      signal.throwIfAborted()
      const after = await this.central.stored('/workspace/directory/summary')
      signal.throwIfAborted()
      if (before.employees?.total !== after.employees?.total) throw Error('The central employee count changed during download; the previous database was retained.')
      this.employees.save(rows, after.employees?.total, new Date(this.now()).toISOString())
      this.employeeError = null
    } catch (error) {
      if (!signal.aborted) this.employeeError = error.message
    }
  }
  async readHistory() {
    this.nextHistory = this.now() + 60000
    const signal = this.abort.signal
    try {
      for (let page = 0; page < 20; page++) {
        const cursor = this.archive.historyCursor()
        const result = await this.central.stored('/history?cursor=' + cursor)
        signal.throwIfAborted()
        this.archive.importHistory(result, cursor)
        if (result.complete) break
        if (page === 19) this.nextHistory = this.now() + 1000
      }
      this.historyError = null
    } catch (error) { if (!signal.aborted) this.historyError = error.message }
  }
  status() {
    return { running: this.running, history: { cursor: this.archive.historyCursor(), error: this.historyError, reading: !!this.historyReading }, scanner: { ...this.archive.summary('tcf'), error: this.scannerError,
      reading: !!this.reading, source: '192.168.1.163:4370' },
      employees: { ...this.employees.status(), error: this.employeeError, reading: !!this.mirroring } }
  }
  async stop() {
    this.running = false; clearInterval(this.timer); this.abort?.abort()
    await Promise.allSettled([...this.jobs])
  }
}

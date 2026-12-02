import { ZKTecoClient, COMMANDS } from '@graphland/zkteco'
import type { TerminalRequest, TerminalScan, TerminalInfo, TimeAttendanceState } from '../../shared/timeAttendance'
import { attendanceDate, idleAttendanceState, terminalRequest, terminalSettings } from '../../shared/timeAttendance'

export interface AttendanceClient {
  connectionType: 'tcp' | 'udp' | null
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  getInfo: () => Promise<{ userCounts: number; logCounts: number }>
  getAttendances: (progress?: (received: number, total: number) => void) => Promise<{
    deviceUserId: string | number; userSn?: number; recordTime: Date; status?: number; punch?: number
  }[]>
  executeCmd?: (command: number, data?: Buffer) => Promise<Buffer>
}
export function attendanceFailure(error: unknown): { code: TimeAttendanceState['errorCode']; message: string } {
  const message = error instanceof Error ? error.message.toLowerCase() : ''
  if (/unauth|comm.?key|password/.test(message)) return { code: 'authentication', message: 'The terminal rejected its Comm Key. Check the communication key on the device.' }
  if (/sign in|access|permitted|disabled|authoriz/.test(message)) return { code: 'access', message: 'Time Attendance access is unavailable. Sign in with an authorized HR account.' }
  if (/time.?out|timed out|refused|unreach|socket|econn|network/.test(message)) return { code: 'network', message: 'The terminal could not be reached. Check the LAN or VPN, IP address and port.' }
  return { code: 'device', message: 'The terminal could not complete this read. Check the device and try again.' }
}
export class TimeAttendanceReader {
  state = idleAttendanceState()
  private timer: ReturnType<typeof setTimeout> | null = null
  private automaticRequest: TerminalRequest | null = null
  private owner: string | null = null
  private epoch = 0
  private working = false
  private lastRequest: TerminalRequest | null = null
  private activation: { owner: string; settings: TerminalRequest } | null = null
  constructor(private dependencies: {
    authorize: (owner: string) => Promise<void>
    save: (request: TerminalRequest, records: TerminalScan[]) => number
    notify: (state: TimeAttendanceState) => void
    client?: (request: TerminalRequest) => AttendanceClient
  }) {}
  private update(patch: Partial<TimeAttendanceState>): void {
    this.state = { ...this.state, ...patch }
    this.dependencies.notify(structuredClone(this.state))
  }
  get busy(): boolean { return this.working }
  activate(owner: string, settings: TerminalRequest): void {
    if (this.stateFor(owner, settings).phase !== 'idle') return
    if (this.working) { this.activation = { owner, settings }; return }
    void this.run(owner, settings, true, true).catch(() => undefined)
  }
  stateFor(owner: string, settings = this.state.settings): TimeAttendanceState {
    return this.owner === owner ? structuredClone(this.state) : idleAttendanceState(settings)
  }
  stop(forget = false): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.automaticRequest = null
    if (forget) {
      this.epoch += 1
      this.owner = null
      this.lastRequest = null
      this.activation = null
      this.state = idleAttendanceState()
    }
    this.update({ automatic: false, ...(this.working ? {} : { message: forget ? 'Ready when you are.' : 'Automatic sync is stopped.' }) })
  }
  async run(owner: string, input: TerminalRequest, download: boolean, automatic = false): Promise<TimeAttendanceState> {
    if (this.working) throw new Error('A terminal read is already in progress.')
    const sameTerminal = this.owner === owner && this.lastRequest?.ip === input.ip && this.lastRequest.port === input.port
    const request = terminalRequest({ ...input, commKey: input.commKey ?? (sameTerminal ? this.lastRequest?.commKey : 0) })
    const reset = this.owner !== owner || this.state.settings.ip !== request.ip || this.state.settings.port !== request.port
    this.stop()
    if (this.owner !== owner) this.epoch += 1
    this.working = true
    this.owner = owner
    const epoch = this.epoch
    this.lastRequest = request
    if (automatic) this.automaticRequest = request
    this.update({ settings: terminalSettings(request), phase: 'connecting', automatic,
      message: 'Connecting to the terminal…', progress: null, errorCode: null,
      ...(reset ? { device: null, lastSyncAt: null, downloaded: 0, added: 0 } : {}) })
    let client: AttendanceClient | null = null
    try {
      await this.dependencies.authorize(owner)
      if (epoch !== this.epoch) return this.stateFor(owner)
      client = this.dependencies.client?.(request) ?? new ZKTecoClient({
        ip: request.ip, port: request.port, timeout: request.timeoutMs, udpPort: 0, commKey: request.commKey ?? 0
      })
      await client.connect()
      const counts = await client.getInfo()
      const option = async (command: number, data?: Buffer): Promise<string | null> => {
        if (!client?.executeCmd) return null
        try {
          const raw = await client.executeCmd(command, data)
          // executeCmd retains the 8-byte ZK ACK header for both transports.
          const text = raw.subarray(8).toString('utf8').split('\0')[0] ?? ''
          return (text.includes('=') ? text.slice(text.indexOf('=') + 1) : text).trim().slice(0, 160) || null
        } catch { return null }
      }
      const device: TerminalInfo = { protocol: client.connectionType ?? 'udp', userCount: counts.userCounts,
        logCount: counts.logCounts, model: await option(COMMANDS.CMD_OPTIONS_RRQ, Buffer.from('~DeviceName\0')),
        firmware: await option(COMMANDS.CMD_GET_VERSION) }
      if (epoch !== this.epoch) return this.stateFor(owner)
      this.update({ device, phase: download ? 'reading' : 'ready', message: download ? 'Reading scan records…' : 'Connection verified. The terminal is ready.', progress: download ? 0 : null })
      if (download) {
        let lastProgress = 0
        const rows = await client.getAttendances((received, total) => {
          if (epoch !== this.epoch || Date.now() - lastProgress < 250) return
          lastProgress = Date.now()
          this.update({ progress: total > 0 ? Math.min(100, Math.round(received / total * 100)) : null })
        })
        if (epoch !== this.epoch) return this.stateFor(owner)
        // Recheck the owner after a lengthy transfer, before persisting it.
        await this.dependencies.authorize(owner)
        if (epoch !== this.epoch) return this.stateFor(owner)
        const records: TerminalScan[] = rows.map(row => ({ userId: String(row.deviceUserId), uid: String(row.userSn ?? row.deviceUserId),
          scannedAt: attendanceDate(row.recordTime), status: row.status ?? -1, punch: row.punch ?? -1 }))
        this.update({ phase: 'saving', progress: 100, message: 'Saving new records…' })
        const added = this.dependencies.save(request, records)
        this.update({ phase: 'ready', lastSyncAt: new Date().toISOString(), downloaded: records.length, added,
          progress: null, message: `${records.length.toLocaleString('en-US')} records read. ${added.toLocaleString('en-US')} new records saved.` })
      }
    } catch (error) {
      if (epoch === this.epoch) {
        const failure = attendanceFailure(error)
        const retry = this.automaticRequest !== null && failure.code === 'network'
        if (!retry) this.automaticRequest = null
        this.update({ phase: 'error', automatic: retry, progress: null,
          message: failure.message + (retry ? ` Retrying in ${request.intervalSeconds}s.` : ''), errorCode: failure.code })
      }
    } finally {
      await client?.disconnect().catch(() => undefined)
      this.working = false
      const activation = this.activation
      this.activation = null
      if (activation) this.activate(activation.owner, activation.settings)
    }
    if (this.automaticRequest && epoch === this.epoch) {
      this.timer = setTimeout(() => {
        const next = this.automaticRequest
        if (next) void this.run(owner, next, true, true).catch(error => {
          const failure = attendanceFailure(error)
          this.stop()
          this.update({ phase: 'error', message: failure.message, errorCode: failure.code })
        })
      }, request.intervalSeconds * 1000)
      this.timer.unref?.()
    }
    return this.stateFor(owner)
  }
}

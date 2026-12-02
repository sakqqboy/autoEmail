/** Raw terminal records are separate from TCG's processed attendance reports. */
export interface TerminalSettings {
  driver?: 'zk' | 'hip'
  label: string
  ip: string
  port: number
  timeoutMs: number
  intervalSeconds: number
}
export interface AttendanceTerminal extends TerminalSettings { id:string; supported:boolean; enabled:boolean; message:string|null }
export interface TerminalRequest extends TerminalSettings { commKey?: number }
export const DEFAULT_TERMINAL: TerminalSettings = {
  label: 'TCF Headquarters', ip: '192.168.1.163', port: 4370, timeoutMs: 10000, intervalSeconds: 60
}
export interface TerminalInfo {
  protocol: 'tcp' | 'udp'
  model: string | null
  firmware: string | null
  userCount: number
  logCount: number
}
export interface TerminalScan {
  userId: string
  uid: string
  scannedAt: string
  status: number | null
  punch: number | null
}
export interface AttendanceScan extends TerminalScan {
  id: number
  employeeName: string | null
  deviceIp: string
  devicePort: number
}
export interface TimeAttendanceQuery {
  ip: string
  port: number
  from?: string
  to?: string
  search?: string
  limit?: number
  offset?: number
}
export interface TimeAttendancePage {
  records: AttendanceScan[]
  total: number
  summary: { total: number; today: number; peopleToday: number; hourly: number[]; latestScanAt?:string|null }
}
export interface TimeAttendanceState {
  phase: 'idle' | 'connecting' | 'reading' | 'saving' | 'ready' | 'error'
  automatic: boolean
  message: string
  progress: number | null
  lastSyncAt: string | null
  downloaded: number
  added: number
  device: TerminalInfo | null
  settings: TerminalSettings
  errorCode: 'authentication' | 'network' | 'access' | 'device' | null
}
export function idleAttendanceState(settings = DEFAULT_TERMINAL): TimeAttendanceState {
  return { phase: 'idle', automatic: false, message: 'Ready when you are.', progress: null,
    lastSyncAt: null, downloaded: 0, added: 0, device: null, settings: { ...settings }, errorCode: null }
}
export function terminalSettings(input: unknown): TerminalSettings {
  const value = input as Partial<TerminalSettings> | null
  if (!value || typeof value !== 'object') throw new Error('Enter valid terminal settings.')
  const ip = typeof value.ip === 'string' ? value.ip.trim() : ''
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || ip.split('.').some(part => Number(part) > 255)) {
    throw new Error('Enter a valid IPv4 address.')
  }
  if (!Number.isInteger(value.port) || value.port! < 1 || value.port! > 65535) throw new Error('Port must be between 1 and 65535.')
  if (!Number.isInteger(value.timeoutMs) || value.timeoutMs! < 2000 || value.timeoutMs! > 60000) throw new Error('Timeout must be between 2 and 60 seconds.')
  if (!Number.isInteger(value.intervalSeconds) || value.intervalSeconds! < 30 || value.intervalSeconds! > 3600) throw new Error('Sync interval must be between 30 and 3600 seconds.')
  const label = typeof value.label === 'string' ? value.label.trim().slice(0, 80) : ''
  return { label: label || 'Fingerprint terminal', ip, port: value.port!, timeoutMs: value.timeoutMs!, intervalSeconds: value.intervalSeconds! }
}
export function terminalRequest(input: unknown): TerminalRequest {
  const settings = terminalSettings(input)
  const key = (input as TerminalRequest).commKey ?? 0
  if (!Number.isInteger(key) || key < 0 || key > 0xffffffff) throw new Error('Comm Key must be a whole number between 0 and 4294967295.')
  return { ...settings, ...((input as TerminalRequest).commKey === undefined ? {} : { commKey: key }) }
}
export function attendanceDate(date: Date): string {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new Error('The terminal returned an invalid scan time.')
  const n = (value: number): string => String(value).padStart(2, '0')
  // The SDK creates a local Date from the device's clock fields. Keep those
  // fields, rather than converting them to UTC and shifting historical scans.
  return `${date.getFullYear()}-${n(date.getMonth() + 1)}-${n(date.getDate())}T${n(date.getHours())}:${n(date.getMinutes())}:${n(date.getSeconds())}`
}
export function attendanceToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(now)
}
export function attendanceQuery(input: unknown): Required<TimeAttendanceQuery> {
  const q = input as Partial<TimeAttendanceQuery> | null
  if (!q || typeof q !== 'object') throw new Error('Invalid attendance query.')
  const endpoint = terminalSettings({ ...DEFAULT_TERMINAL, ip: q.ip, port: q.port })
  const day = (value: unknown): string => {
    if (value === undefined || value === '') return ''
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error('Choose a valid date.')
    return value
  }
  const from = day(q.from), to = day(q.to)
  if (from && to && from > to) throw new Error('The start date must come before the end date.')
  return { ip: endpoint.ip, port: endpoint.port, from, to,
    search: typeof q.search === 'string' ? q.search.trim().slice(0, 100) : '',
    limit: Number.isInteger(q.limit) ? Math.max(1, Math.min(200, q.limit!)) : 100,
    offset: Number.isInteger(q.offset) ? Math.max(0, q.offset!) : 0 }
}
export function attendanceCsv(records: AttendanceScan[]): string {
  const cell = (value: unknown): string => {
    let text = String(value ?? '')
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`
    return `"${text.replace(/"/g, '""')}"`
  }
  return '\uFEFF' + [
    ['Scan time (device local)', 'Employee name', 'Device user ID', 'Device UID', 'Verification code', 'Punch code', 'Device IP', 'Device port'],
    ...records.map(r => [r.scannedAt.replace('T', ' '), r.employeeName ?? '', r.userId, r.uid, r.status, r.punch, r.deviceIp, r.devicePort])
  ].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

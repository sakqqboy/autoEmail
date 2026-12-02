export const NETWORK_DEVICE_KINDS = {
  PRINTER: 'Printer', FINGER_SCANNER: 'Finger scanner', ROUTER: 'Router',
  ACCESS_POINT: 'Access point', SWITCH: 'Switch', SERVER: 'Server', OTHER: 'Other'
} as const
export interface NetworkDeviceCheckResult {
  deviceId:number;ip:string;method:'PING'|'TCP';port:number|null;checkedAt:string
  reachable:boolean;latencyMs:number|null;error:'TIMEOUT'|'REFUSED'|'UNREACHABLE'|'PROBE_ERROR'|null
}

const officeClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
})
/** Alert hours use Bangkok time even on a workstation configured elsewhere. */
export function networkOfficeTime(at = new Date()): { workingHours: boolean; workday: string } {
  const parts = Object.fromEntries(officeClock.formatToParts(at).map(part => [part.type, part.value]))
  const minutes = Number(parts.hour) * 60 + Number(parts.minute)
  return {
    workingHours: ['Mon','Tue','Wed','Thu','Fri'].includes(parts.weekday!) && minutes >= 510 && minutes < 1050,
    workday: `${parts.year}-${parts.month}-${parts.day}`
  }
}
export const isNetworkFault = (device: Pick<NetworkDevice, 'enabled' | 'status'>): boolean => device.enabled && device.status === 'DOWN'

/** A still-open outage is presented again on the next working day. */
export function networkFaultNotices(devices: NetworkStatusRow[], clock: ReturnType<typeof networkOfficeTime>): Array<{
  id: string; deviceId: number; title: string; message: string
}> {
  if (!clock.workingHours) return []
  return devices.filter(device => isNetworkFault(device) && device.incidentId !== null).map(device => ({
    id: `network:incident:${device.incidentId}:${clock.workday}`, deviceId: device.id,
    title: 'Device connection failed', message: `${device.name} · ${device.ip}`
  }))
}
export interface NetworkDeviceInput {
  name: string
  kind: keyof typeof NETWORK_DEVICE_KINDS
  ip: string
  method: 'PING' | 'TCP'
  port: number | null
  location: string
  configuration: string
  enabled: boolean
  intervalSeconds: number
  rowVersion?: number
}
export type NetworkStatusRow = Pick<NetworkDevice,'id'|'kind'|'ip'|'name'|'status'|'incidentId'|'enabled'>
export interface NetworkDevice extends NetworkDeviceInput {
  hpeSiteId?: string | null
  hpeRemoteId?: string | null
  id: number
  rowVersion: number
  status: 'UP' | 'WARNING' | 'DOWN' | 'STALE' | 'PAUSED'
  lastCheckedAt: string | null
  latencyMs: number | null
  lastError: string | null
  lastAgent: string | null
  incidentId: number | null
  incidentOpenedAt: string | null
  acknowledgedAt: string | null
  incidentNote: string | null
}
export interface NetworkIncident {
  id: number
  deviceId: number
  deviceName: string
  openedAt: string
  closedAt: string | null
  closeReason: string | null
  acknowledgedAt: string | null
  acknowledgedBy: string | null
  note: string
}
export interface NetworkProbeJob {
  id: number
  ip: string
  method: 'PING' | 'TCP'
  port: number | null
  leaseToken: string
}
export interface NetworkProbeResult {
  reachable: boolean
  latencyMs: number | null
  error: 'TIMEOUT' | 'REFUSED' | 'UNREACHABLE' | 'PROBE_ERROR' | null
}
export interface NetworkAgentState {
  enabled: boolean
  busy: boolean
  lastRunAt: string | null
  error: string | null
}

export interface InternetSample {
  at: string
  latencyMs: number | null
  reachable: boolean
  downloadMbps: number | null
}
export interface PrinterTelemetry {
  ip: string
  checkedAt: string
  model: string | null
  status: string | null
  alerts: string[]
  toner: Array<{ colour: string; percent: number | null; state: string }>
  trays: Array<{ name: string; size: string; percent: number | null; state: string }>
  error: string | null
}
export interface NetworkDiscovery {
  scannedAt: string
  ranges: string[]
  devices: Array<NetworkDeviceInput & { evidence: string }>
  error: string | null
}
export interface CentralNetworkMonitor {
  enabled: boolean
  status: 'online' | 'unavailable' | 'disabled' | 'starting'
  lastRunAt: string | null
  lastSuccessAt: string | null
  error: string | null
  source: 'server-vpn'
  subnet: string
}
export interface OfficeInternetSource {
  expectedIp: string | null
  hostname: string | null
  status: 'not-enrolled' | 'waiting' | 'online' | 'stale'
  lastSeenAt: string | null
  lastSampleAt: string | null
  error: string | null
}
export type DevNetworkMode = 'dev-office' | 'dev-remote'
export interface NetworkConnection {
  environment: 'production' | 'development'
  mode: 'production' | DevNetworkMode
  interfaceName: string | null
  status: 'ready' | 'unavailable' | 'checking'
  message: string | null
}
export interface OfficeVpnResult {
  location?: 'Office' | 'Remote' | 'Offline' | 'Unknown'
  ok: boolean
  action: 'status' | 'setup' | 'connect' | 'disconnect'
  profile: 'TCF VPN'
  available: boolean
  scope: 'all-users' | 'current-user' | null
  connected: boolean
  splitTunneling: boolean | null
  officeRouteConfigured: boolean
  officeRouteActive: boolean
  needsSetup: boolean
  needsElevation: boolean
  needsCredentials: boolean
  needsReconnect: boolean
  code: string
  rasErrorCode?: number | null
  message: string
}
export interface OfficeRadioHistory {
  from: string
  to: string
  accessPoints: Array<{
    id: string
    name: string
    ip: string | null
    radios: Array<{
      band: '2.4 GHz' | '5 GHz' | '6 GHz'
      points: Array<{ at: string; busyPercent: number | null }>
    }>
  }>
}

export interface NetworkLiveState {
  officeRadioHistory?: OfficeRadioHistory
  servers?: import('./networkServers').ServerTelemetry[]
  connection?: NetworkConnection
  monitor?: CentralNetworkMonitor
  internetSource?: OfficeInternetSource
  hpe?:HpeState
  samples: InternetSample[]
  printers: PrinterTelemetry[]
  discovery: NetworkDiscovery | null
  scanning: boolean
  error: string | null
}

/** Historical samples remain visible, but only the office collector can supply current readings. */
export function currentOfficeReading(live:NetworkLiveState,at=Date.now()):{sample:InternetSample|null;speed:InternetSample|null} {
  if(live.internetSource?.status!=='online') return {sample:null,speed:null}
  const recent=(sample:InternetSample|undefined,age:number):sample is InternetSample=>!!sample&&Number.isFinite(Date.parse(sample.at))&&at-Date.parse(sample.at)>=-5_000&&at-Date.parse(sample.at)<age
  const sample=live.samples.at(-1),speed=[...live.samples].reverse().find(value=>value.downloadMbps!==null)
  return {sample:recent(sample,30_000)?sample:null,speed:sample?.reachable&&recent(sample,30_000)&&recent(speed,90_000)?speed:null}
}

/** IPC clones snapshots. Keep unchanged branches stable so a new signal sample does not relayout device cards. */
export function retainNetworkLive(previous:NetworkLiveState,next:NetworkLiveState):NetworkLiveState {
  const retain=<T>(a:T,b:T):T=>JSON.stringify(a)===JSON.stringify(b)?a:b
  const value={...next,samples:retain(previous.samples,next.samples),printers:retain(previous.printers,next.printers),
    discovery:retain(previous.discovery,next.discovery),hpe:retain(previous.hpe,next.hpe),servers:retain(previous.servers,next.servers),
    monitor:retain(previous.monitor,next.monitor),internetSource:retain(previous.internetSource,next.internetSource),connection:retain(previous.connection,next.connection)}
  return Object.entries(value).every(([key,v])=>previous[key as keyof NetworkLiveState]===v)?previous:value
}

export interface HpeDevice {
  siteId:string;siteName:string;id:string;name:string;kind:'ACCESS_POINT'|'SWITCH'|'ROUTER';ip:string|null
  model:string;mac:string;serial:string;firmware:string;status:string;health:string;alerts:string[]
  uptimeSeconds:number|null;clients:number;canRestart:boolean
  wirelessUplink?:{quality:'good'|'fair'|'poor'|null;snrDb:number|null}
  configuration:Array<{label:string;value:string}>
  radios:Array<{band:string;channel:number|null;clients:number;utilization:number|null}>
  ports:Array<{name:string;linkUp:boolean;speed:string;downMbps:number|null;upMbps:number|null}>
}
export interface HpeState {
  connected:boolean;email:string|null;lastSyncAt:string|null;syncing:boolean;error:string|null;devices:HpeDevice[]
  uplinks:Array<{ip:string;name:string;mac:string}>
}

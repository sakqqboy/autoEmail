import type { NetworkDevice } from './networkMonitor'

export const NETWORK_TABS = [
  { id: 'internet', label: 'Internet infrastructure' },
  { id: 'devices', label: 'Internet devices' },
  { id: 'office', label: 'Printers & office devices' },
  { id: 'servers', label: 'Servers' }
] as const
export type NetworkTab = typeof NETWORK_TABS[number]['id']
export const OFFICE_SERVERS = [
  { id: 'tcf-server', name: 'TCF SERVER', ips: ['192.168.1.10'], role: 'server' },
  { id: 'tcf-nas', name: 'TCF-NAS', ips: ['192.168.1.128', '192.168.1.129'], role: 'nas' },
  { id: 'vpn', name: 'VPN', ips: ['192.168.1.253'], role: 'vpn' }
] as const
export interface ServerTelemetry {
  id: string
  checkedAt: string | null
  status: 'ready' | 'unavailable' | 'not-configured'
  error: string | null
  hostname: string | null
  volumes: Array<{ name: string; totalBytes: number; freeBytes: number; usedBytes: number }>
  storageTrend?: { averageBytesPerDay: number | null; estimatedFullAt: string | null }
  vpn: { ready: boolean; activeConnections: number | null; protocols: string[] } | null
}

const gb = 1_000_000_000
const decimals = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 2})
const smallDecimals = new Intl.NumberFormat('en-GB', {maximumSignificantDigits: 2})
export function formatStorageBytes(bytes:number):string {
  const inGb = Math.abs(bytes) / gb
  if (inGb > 1_000) return `${decimals.format(bytes / (1_000 * gb))} TB`
  if (inGb > 0 && inGb < 0.01) return `${smallDecimals.format(bytes / gb)} GB`
  return `${decimals.format(bytes / gb)} GB`
}
export function networkTabForDevice(device: Pick<NetworkDevice, 'kind' | 'ip'>): NetworkTab {
  if (device.kind === 'SERVER' || OFFICE_SERVERS.some(server => (server.ips as readonly string[]).includes(device.ip))) return 'servers'
  return ['ROUTER', 'SWITCH', 'ACCESS_POINT'].includes(device.kind) ? 'devices' : 'office'
}
export function serverMembers<T extends Pick<NetworkDevice,'ip'>>(device:T,rows:T[]):T[]{
  const server=OFFICE_SERVERS.find(item=>(item.ips as readonly string[]).includes(device.ip))
  return server?server.ips.flatMap(ip=>rows.filter(row=>row.ip===ip)):[device]
}
export function groupNetworkDevices<T extends Pick<NetworkDevice,'id'|'ip'>>(rows:T[]):T[]{
  return rows.filter(row=>serverMembers(row,rows)[0]?.id===row.id)
}

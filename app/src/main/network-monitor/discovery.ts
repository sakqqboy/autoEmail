import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { NetworkDiscovery, NetworkDeviceInput } from '../../shared/networkMonitor'
import { privateIPv4, readNetworkResource } from './telemetry'

const run = promisify(execFile)
interface Lan { ip: string; prefix: number; gateway: string }
export function scanAddresses(ip: string, prefix: number): string[] {
  if (!privateIPv4(ip) || !Number.isInteger(prefix) || prefix < 8 || prefix > 30) return []
  // A larger corporate subnet is deliberately limited to the local /24.
  const n = ip.split('.').reduce((a, b) => ((a << 8) | Number(b)) >>> 0, 0)
  const bits = Math.max(24, prefix), mask = (0xffffffff << (32 - bits)) >>> 0, base = (n & mask) >>> 0
  return Array.from({ length: 2 ** (32 - bits) - 2 }, (_, i) => {
    const value = base + i + 1
    return [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join('.')
  }).filter(value => value !== ip)
}
export async function discoverNetwork(): Promise<NetworkDiscovery> {
  if (process.platform !== 'win32') throw new Error('LAN discovery requires the Windows desktop application.')
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "@(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { $g=$_.IPv4DefaultGateway.NextHop; $_.IPv4Address | ForEach-Object { @{ip=$_.IPAddress;prefix=$_.PrefixLength;gateway=$g} } }) | ConvertTo-Json -Compress"],
  { windowsHide: true, timeout: 15_000, maxBuffer: 32_768 })
  const raw: unknown = JSON.parse(stdout || '[]')
  const interfaces = (Array.isArray(raw) ? raw : [raw]).filter((v): v is Lan => !!v && typeof v === 'object' && privateIPv4(v.ip) && privateIPv4(v.gateway))
  const lans = interfaces.slice(0, 2), gateways = new Set(lans.map(l => l.gateway))
  const addresses = [...new Set(lans.flatMap(l => [...scanAddresses(l.ip, l.prefix), l.gateway]))]
  if (!addresses.length) throw new Error('No office LAN with a private IPv4 gateway was found. Connect to the office network and scan again.')
  const found: NetworkDiscovery['devices'] = []
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(16, addresses.length) }, async () => {
    while (cursor < addresses.length) {
      const ip = addresses[cursor++]!
      try {
        const { stdout } = await run('ping', ['-4', '-n', '1', '-w', '700', ip], { windowsHide: true, timeout: 1800, maxBuffer: 8192 })
        if (!/ttl=\d+/i.test(stdout)) continue
      } catch { continue }
      let name = gateways.has(ip) ? `Gateway ${ip}` : `Device ${ip}`
      let kind: NetworkDeviceInput['kind'] = gateways.has(ip) ? 'ROUTER' : 'OTHER'
      let evidence = gateways.has(ip) ? 'Windows default IPv4 gateway; ICMP reply' : 'ICMP reply; type requires review'
      try {
        const { body } = await readNetworkResource(`http://${ip}/`, 65_536, 1200)
        const title = body.toString('utf8').match(/<title[^>]*>([^<]{1,120})<\/title>/i)?.[1]?.trim()
        if (title) { name = title.replace(/&amp;/g, '&'); evidence += `; HTTP title: ${name}` }
        // Never infer a switch/access point merely from an open HTTP port.
        if (title && /apeos|laserjet|printer/i.test(title)) kind = 'PRINTER'
      } catch { /* Many network devices expose only HTTPS or suppress their home page. */ }
      found.push({ name, kind, ip, method: 'PING', port: null, location: '', configuration: `Discovery: ${evidence}`, evidence, enabled: true, intervalSeconds: 60 })
    }
  }))
  return { scannedAt: new Date().toISOString(), ranges: lans.map(l => `${l.ip}/${Math.max(24, l.prefix)}`),
    devices: found.sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true })), error: null }
}

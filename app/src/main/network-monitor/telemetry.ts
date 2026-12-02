import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import type { InternetSample, PrinterTelemetry } from '../../shared/networkMonitor'
import { isIP } from 'node:net'

export function privateIPv4(ip: unknown): ip is string {
  return typeof ip === 'string' && isIP(ip) === 4 && (ip.startsWith('10.') || ip.startsWith('192.168.') ||
    (ip.startsWith('172.') && Number(ip.split('.')[1]) >= 16 && Number(ip.split('.')[1]) <= 31))
}

/** Fixed paths, no redirects, bounded response and deadline. No device credentials are required. */
export function readNetworkResource(url: string, maxBytes = 512_000, timeout = 5000): Promise<{ body: Buffer; elapsed: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now(), chunks: Buffer[] = []
    let size = 0
    const request = (url.startsWith('https:') ? httpsGet : httpGet)(url, { headers: { 'Cache-Control': 'no-cache' } }, response => {
      if (response.statusCode !== 200) { response.resume(); reject(new Error('Device request was not accepted.')); return }
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > maxBytes) { response.destroy(new Error('Device response exceeded the limit.')); return }
        chunks.push(chunk)
      })
      response.once('error', reject)
      response.once('end', () => resolve({ body: Buffer.concat(chunks), elapsed: performance.now() - start }))
    })
    const deadline = setTimeout(() => request.destroy(new Error('Device request timed out.')), timeout)
    request.once('close', () => clearTimeout(deadline))
    request.once('error', reject)
  })
}
type Json = Record<string, unknown>
const object = (v: unknown): Json => v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {}
const list = (v: unknown): Json[] => Array.isArray(v) ? v.map(object) : []
const text = (v: unknown): string => typeof v === 'string' ? v.slice(0, 200) : ''
/** Unknown values stay unknown; an empty string must never become an empty tray. */
export function printerPercent(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value))) return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
}
export function parsePrinterTelemetry(ip: string, model: Json, supplies: Json, paper: Json, device: Json): PrinterTelemetry {
  const toner = list(supplies.Supplies).filter(s => /^TONER_[CMYK]$/.test(text(s.Name))).map(s => ({
    colour: text(s.Name).slice(-1), percent: printerPercent(s.Remaining), state: text(s.LifeState) || text(s.State)
  }))
  const trays = list(paper.PaperTrays).map(t => ({ name: text(t.NameId).replace(/^(\d+)_TRAY$/, 'Tray $1').replace(/^\d+_SMH$/, 'Bypass').replaceAll('_', ' '), size: text(t.MediumSize) === 'UNKNOWN' ? '' : text(t.MediumSize),
    percent: printerPercent(t.Remaining), state: text(t.Status) }))
  const alerts = [...toner.filter(t => t.percent !== null && t.percent <= 10).map(t => `${t.colour} toner ${t.percent === 0 ? 'empty' : 'low'} (${t.percent}%)`),
    ...trays.filter(t => t.percent === 0 || /EMPTY|FAULT|JAM/i.test(t.state)).map(t => `${t.name}: ${t.percent === 0 ? 'empty' : t.state}`)]
  if (device.Status === 'FAULT') alerts.unshift('Printer reports a machine fault.')
  return { ip, checkedAt: new Date().toISOString(), model: text(model.ExposingProductName) || null, status: text(device.Status) || null, alerts, toner, trays, error: null }
}
export async function readPrinter(ip: string): Promise<PrinterTelemetry> {
  if (!privateIPv4(ip)) throw new Error('A private IPv4 printer address is required.')
  const paths = ['/home/api/home-display-model', '/home/api/supplies-info', '/home/api/paper-tray', '/home/api/device-status']
  const results = await Promise.allSettled(paths.map(async path => object(JSON.parse((await readNetworkResource(`http://${ip}${path}`)).body.toString('utf8')))))
  const data = results.map(r => r.status === 'fulfilled' ? r.value : {})
  const parsed = parsePrinterTelemetry(ip, data[0]!, data[1]!, data[2]!, data[3]!)
  if (results.slice(0, 3).some(r => r.status === 'rejected')) parsed.error = 'Some printer readings are unavailable. Values are not assumed to be zero.'
  return parsed
}

/** Small single-transfer estimate, including connection setup; not ISP capacity or WAN utilisation. */
export async function sampleInternet(speed: boolean): Promise<InternetSample> {
  const at = new Date().toISOString()
  const probes = await Promise.allSettled([
    readNetworkResource('https://speed.cloudflare.com/__down?bytes=0', 4096, 6000),
    readNetworkResource('https://www.msftconnecttest.com/connecttest.txt', 4096, 6000)
  ])
  const passed = probes.filter((r): r is PromiseFulfilledResult<{ body: Buffer; elapsed: number }> => r.status === 'fulfilled')
  let downloadMbps: number | null = null
  if (speed && passed.length) {
    try {
      const result = await readNetworkResource('https://speed.cloudflare.com/__down?bytes=1000000', 1_000_000, 12_000)
      if (result.body.length === 1_000_000) downloadMbps = Math.round(result.body.length * 8 / result.elapsed / 1000 * 100) / 100
    } catch { /* Connectivity may work even when the speed provider is unavailable. */ }
  }
  return { at, reachable: passed.length > 0, latencyMs: passed.length ? Math.round(Math.min(...passed.map(p => p.value.elapsed))) : null, downloadMbps }
}

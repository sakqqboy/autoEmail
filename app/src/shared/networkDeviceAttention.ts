import type { NetworkDevice, NetworkLiveState } from './networkMonitor'

export interface DeviceAttention {
  severity: 'normal' | 'warning' | 'danger'
  label: string | null
  reasons: string[]
}

/** Missing or expired telemetry is never proof that supplies or signal have failed. */
export function networkDeviceAttention(device: NetworkDevice, live: NetworkLiveState, now = Date.now()): DeviceAttention {
  const normal: DeviceAttention = { severity: 'normal', label: null, reasons: [] }
  if (!device.enabled || device.status === 'PAUSED') return normal
  if (device.status === 'DOWN' || device.status === 'WARNING') {
    return { severity: 'danger', label: null, reasons: ['Device connection failed.'] }
  }
  const cloud=device.lastAgent==='HPE Instant On'&&['ROUTER','SWITCH','ACCESS_POINT'].includes(device.kind)
  if (device.status !== 'UP' || !cloud&&(live.monitor?.status === 'unavailable' || live.connection?.status === 'unavailable')) return normal
  const fresh = (at: string | null | undefined, age: number): boolean => {
    const elapsed = now - Date.parse(at ?? '')
    return Number.isFinite(elapsed) && elapsed >= -5_000 && elapsed < age
  }
  if (device.ip === '192.168.1.253') {
    const reading = live.servers?.find(item => item.id === 'vpn')
    if (reading?.status === 'ready' && fresh(reading.checkedAt, 90_000) && reading.vpn?.ready === false)
      return { severity: 'danger', label: 'VPN unavailable', reasons: ['The VPN server reports no ready VPN service.'] }
  }
  if (device.kind === 'PRINTER') {
    const reading = live.printers.find(item => item.ip === device.ip)
    if (!reading || reading.error || !fresh(reading.checkedAt, 90_000)) return normal
    const a4 = reading.trays.filter(tray => /(?:^|[^a-z0-9])a4r?(?:[^a-z0-9]|$)/i.test(tray.size))
    const a4Empty = a4.length > 0 && a4.every(tray => tray.percent === 0 ||
      (tray.percent === null && /^(?:EMPTY|PAPER_EMPTY|NO_PAPER)$/.test(tray.state.toUpperCase())))
    const low = reading.toner.filter(toner => toner.percent !== null && Number.isFinite(toner.percent) && toner.percent >= 0 && toner.percent <= 1)
    const fault = reading.status?.toUpperCase() === 'FAULT'
    const reasons = [
      ...(fault ? ['Printer reports a machine fault.'] : []),
      ...(a4Empty ? ['All trays configured for A4 are empty.'] : []),
      ...low.map(toner => `${toner.colour} toner remaining: ${toner.percent}%.`)
    ]
    return reasons.length ? { severity: fault || a4Empty ? 'danger' : 'warning',
      label: fault ? 'Printer fault' : a4Empty ? 'A4 paper empty' : 'Toner ≤1%', reasons } : normal
  }
  if (device.kind === 'ACCESS_POINT' && live.hpe?.connected && !live.hpe.error && fresh(live.hpe.lastSyncAt, 120_000)) {
    const remote = live.hpe.devices.find(item => item.siteId === device.hpeSiteId && item.id === device.hpeRemoteId && item.ip === device.ip && item.kind === device.kind)
    const signal = remote?.wirelessUplink
    if (remote?.status === 'up' && signal && (signal.quality === 'fair' || signal.quality === 'poor')) {
      return { severity: 'warning', label: 'Weak Wi-Fi', reasons: [
        `HPE wireless uplink signal is ${signal.quality}${signal.snrDb === null ? '' : ` (SNR ${signal.snrDb} dB)`}.`
      ] }
    }
  }
  return normal
}

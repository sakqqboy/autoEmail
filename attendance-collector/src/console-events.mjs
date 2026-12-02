import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite } from './console-secrets.mjs'

const categories = new Set(['PRINTER', 'FINGER_SCANNER', 'ACCESS_POINT', 'ROUTER', 'SWITCH', 'SERVER', 'HPE', 'INTERNET', 'OTHER', 'SYSTEM'])
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ').slice(0, 150)
const statuses = new Set(['normal', 'watch', 'alert'])
const categoryOf = value => categories.has(value) ? value : 'OTHER'
const networkId = id => `network:${encodeURIComponent(String(id))}`
const hpeId = (site, id) => `hpe:${encodeURIComponent(String(site))}:${encodeURIComponent(String(id))}`
const timestamp = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null

export function consoleEvents({ root, queue, display, now = () => new Date() }) {
  const logDir = join(root, 'logs')
  const health = new Map(Object.entries(queue.get('consoleHealth') ?? {}))
  let config = queue.get('config') ?? { devices: [] }
  let hpeInventory = queue.get('snapshot')?.hpe?.devices ?? []
  let registry = new Map()
  let batching = false
  mkdirSync(logDir, { recursive: true })
  function event(type, { category = 'SYSTEM', state = 'normal', label = '', detail = '', deviceId = null, source = null } = {}) {
    const at = now().toISOString()
    const record = { at, type, category: categoryOf(category), state: statuses.has(state) ? state : 'watch',
      label: clean(label), detail: clean(detail), deviceId, source }
    try { appendFileSync(join(logDir, `events-${at.slice(0, 10)}.jsonl`), JSON.stringify(record) + '\n', { encoding: 'utf8', mode: 0o600 }) }
    catch { display({ ...record, type: 'LOG_ERROR', state: 'alert', label: 'Could not write the event log', detail: '', deviceId: null }); return }
    display(record)
  }
  function rebuildRegistry() {
    const next = new Map(), bound = new Set()
    for (const device of config.devices ?? []) {
      if (device.hpeSiteId && device.hpeRemoteId) bound.add(hpeId(device.hpeSiteId, device.hpeRemoteId))
      if (!device.enabled || device.id == null) continue
      const id = networkId(device.id)
      next.set(id, { id, name: clean(device.name || 'Device'), ip: clean(device.ip), category: categoryOf(device.kind), staleAfterSeconds: 180,
        bindingKey: JSON.stringify([device.ip, device.kind, device.method, device.port, device.hpeSiteId, device.hpeRemoteId]) })
    }
    // Provider IDs are scoped by site. Bound (including disabled) devices must
    // never reappear as a second HPE window under a different identity.
    for (const device of hpeInventory) {
      if (device.siteId == null || device.id == null) continue
      const id = hpeId(device.siteId, device.id)
      if (!bound.has(id)) next.set(id, { id, name: clean(device.name || 'Managed device'), ip: clean(device.ip), category: categoryOf(device.kind), staleAfterSeconds: 180 })
    }
    if (config.internetMeasurement === 'office-lan') next.set('internet', { id: 'internet', name: 'Office Internet', ip: '', category: 'INTERNET', staleAfterSeconds: 20 })
    registry = next
    for (const key of health.keys()) {
      if ((key.startsWith('network:') || key.startsWith('hpe:')) && !registry.has(key)) health.delete(key)
    }
  }
  function persistHealth() {
    if (batching) return
    queue.set('consoleHealth', Object.fromEntries(health))
    try {
      // Allowlist only: no raw config, HPE session, SQLite or credentials.
      const devices = [...registry.values()].map(device => {
        const value = health.get(device.id)
        const matches = value?.bindingKey === device.bindingKey
        const observedAt = matches ? timestamp(value?.observedAt) : null
        const { bindingKey, ...publicDevice } = device
        return { ...publicDevice, state: matches && statuses.has(value?.state) ? value.state : 'watch',
          detail: clean(matches && value?.detail || 'No measurement available'), observedAt,
          available: !!observedAt && value?.available === true }
      })
      atomicWrite(join(root, 'console-devices.json'), JSON.stringify({ version: 1, updatedAt: now().toISOString(), devices }))
      atomicWrite(join(root, 'console-alerts.json'), JSON.stringify([...health.entries()]
        .filter(([, item]) => item.state === 'alert')
        .map(([key, item]) => ({ deviceId: item.deviceId ?? (registry.has(key) ? key : null),
          category: categoryOf(item.category), label: clean(item.label), state: 'alert', detail: clean(item.detail), observedAt: timestamp(item.observedAt) }))))
    } catch { event('ALERT_VIEW_ERROR', { state: 'watch', label: 'Could not refresh the device display' }) }
  }
  function register(value) { config = value; rebuildRegistry(); persistHealth() }
  function route(id) {
    if (registry.has(id)) return id
    if (id === 'attendance-tcf') {
      // Resolve the fixed reader only against one exact endpoint binding;
      // the resulting routing identity is always the central device ID.
      const matches = (config.devices ?? []).filter(d => d.enabled && d.kind === 'FINGER_SCANNER' && d.ip === '192.168.1.163' && d.method === 'TCP' && d.port === 4370)
      if (matches.length === 1) return networkId(matches[0].id)
    }
    return null
  }
  function observe(id, item, received = true) {
    const prior = health.get(id)
    const available = item.available ?? received
    const record = { category: categoryOf(item.category), label: clean(item.label), state: item.state,
      detail: clean(item.detail), deviceId: route(id), source: id === 'attendance-tcf' ? 'scanner-reader' : null }
    if (received) event('DEVICE_RECEIVED', record)
    if (prior?.state !== item.state && item.state !== 'normal') event('DEVICE_ABNORMAL', record)
    if (prior && prior.state !== 'normal' && item.state === 'normal') event('DEVICE_RECOVERED', record)
    const bindingKey = registry.get(id)?.bindingKey
    health.set(id, { ...record, available, bindingKey, observedAt: available ? timestamp(item.observedAt) ?? now().toISOString() : prior?.bindingKey === bindingKey ? prior?.observedAt ?? null : null })
    // Refresh unchanged readings too, without refreshing missing measurements.
    persistHealth()
  }
  function upload(category, batchId, count) {
    event('CENTRAL_ACK', { category, label: 'Central database confirmed upload', detail: `${count} item(s) · ${clean(batchId)}` })
  }
  let weakSamples = 0
  let healthySamples = 0
  function internet(reading) {
    const sample = reading.samples[0]
    if (!sample) return
    const weak = (sample.latencyMs != null && sample.latencyMs >= 250) || (sample.downloadMbps != null && sample.downloadMbps < 10)
    weakSamples = sample.reachable && weak ? weakSamples + 1 : 0
    healthySamples = sample.reachable && !weak ? healthySamples + 1 : 0
    const prior = health.get('internet')?.state
    const state = !sample.reachable || weakSamples >= 2 || (prior === 'alert' && healthySamples < 2) ? 'alert' : weak ? 'watch' : 'normal'
    observe('internet', { category: 'INTERNET', label: 'Office Internet', state, available: true, observedAt: sample.at,
      detail: !sample.reachable ? 'HTTPS checks unreachable' : `${sample.latencyMs ?? '?'} ms${sample.downloadMbps == null ? '' : ` · ${sample.downloadMbps} Mbps`}` })
  }
  function network(snapshot, value) {
    batching = true
    try {
    config = value
    if (snapshot.hpe?.connected && !snapshot.hpe.error) hpeInventory = snapshot.hpe.devices ?? []
    rebuildRegistry()
    const readings = new Map((snapshot.devices ?? []).map(d => [String(d.id), d]))
    const managed = new Map((snapshot.hpe?.devices ?? []).map(d => [hpeId(d.siteId, d.id), d]))
    const missing = (id, device) => observe(id, { category: device.category, label: `${device.name}${device.ip ? ' · ' + device.ip : ''}`,
      state: 'watch', detail: 'Fresh measurement unavailable', available: false }, false)
    function observeHpe(id, device, ap) {
      if (!snapshot.hpe?.connected || snapshot.hpe.error || !ap) { missing(id, device); return }
      const status = String(ap.status ?? '').toLowerCase(), healthState = String(ap.health ?? '').toLowerCase()
      const quality = ap.wirelessUplink?.quality
      const known = /^(up|online|connected|active|healthy|ok|down|offline|unreachable|critical)$/.test(status)
      const state = /down|offline|unreachable|critical/.test(status + ' ' + healthState) ? 'alert' :
        quality === 'poor' || quality === 'fair' || /warn|degrad|poor/.test(healthState) || !known ? 'watch' : 'normal'
      observe(id, { category: device.category, label: device.name, state, available: known, observedAt: snapshot.hpe.lastSyncAt ?? snapshot.observedAt,
        detail: known ? [status, healthState, quality].filter(Boolean).join(' · ') : 'HPE status unavailable' })
    }
    for (const device of config.devices ?? []) {
      if (!device.enabled || device.id == null) continue
      const id = networkId(device.id), entry = registry.get(id)
      if (device.hpeSiteId && device.hpeRemoteId) { observeHpe(id, entry, managed.get(hpeId(device.hpeSiteId, device.hpeRemoteId))); continue }
      const reading = readings.get(String(device.id))
      if (!reading) { missing(id, entry); continue }
      const printer = reading.printer
      const fault = /^(FAULT|ERROR|JAM)$/i.test(printer?.status ?? '') || printer?.trays?.some(tray => /FAULT|JAM/i.test(tray.state ?? ''))
      const supplies = printer?.toner?.some(item => item.percent != null && item.percent <= 1) || printer?.trays?.some(tray => tray.percent === 0)
      const printerUnknown = device.kind === 'PRINTER' && reading.state === 'UP' && !printer?.status
      const state = reading.state === 'DOWN' || fault ? 'alert' : reading.state !== 'UP' || reading.error || printer?.error || supplies || printerUnknown ? 'watch' : 'normal'
      observe(id, { category: device.kind, label: `${device.name} · ${device.ip}`, state,
        available: reading.state === 'UP' || reading.state === 'DOWN', observedAt: reading.checkedAt ?? snapshot.observedAt,
        detail: fault ? 'Printer fault' : supplies ? 'Check paper or toner' : reading.error ?? printer?.error ?? (printerUnknown ? 'Reachable; printer status unavailable' : printer?.status ? `Printer ${printer.status}` : reading.state) }, reading.state === 'UP')
    }
    for (const [id, device] of registry) if (id.startsWith('hpe:')) observeHpe(id, device, managed.get(id))
    if (snapshot.hpe?.error) observe('hpe', { category: 'HPE', label: 'HPE Instant On', state: 'watch', detail: 'Fresh inventory unavailable' }, false)
    else if (snapshot.hpe?.connected) observe('hpe', { category: 'HPE', label: 'HPE Instant On', state: 'normal', detail: 'Inventory received' })
    } finally { batching = false; persistHealth() }
  }
  rebuildRegistry()
  persistHealth()
  return { event, observe, upload, internet, network, register }
}

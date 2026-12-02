import { Central } from './central.mjs'

// Only the data plane uses machine authentication. Interactive control keeps
// its own Central instance, permissions and restart-password boundary.
export class MachineCentral extends Central {
  constructor(options) { super(options); this.machine = true; this.identity = options.identity; this.attendanceAllowed = true }
  async authenticated() {
    if (!this.identity() || !this.loadSecret('controlKey')) throw Object.assign(Error('Data Service identity is not provisioned.'), { configuration: true })
  }
  async refreshAccess() { await this.authenticated(); return this.capabilities() }
  async stored(path) {
    if (!['/scanner-attendance/settings','/employees','/configuration','/lan-configuration'].includes(path) && !/^\/history\?cursor=\d{1,18}$/.test(path)) throw Error('Unsupported machine data source.')
    return this.call('', undefined, path)
  }
  async call(path, body, prefix = '/scanner-attendance/collector') {
    await this.authenticated()
    const response = await this.request(this.base + '/data-service' + prefix + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', 'X-Data-Service-Id': this.identity(), 'X-Data-Service-Key': this.loadSecret('controlKey'), 'X-Collector-Version': this.version },
      body: body ? JSON.stringify(body) : undefined
    })
    if (!response.ok) throw Object.assign(Error(`Data Service channel returned HTTP ${response.status}; local data retained.`), { configuration: [400,401,403,404].includes(response.status) })
    const result = await response.json()
    if (result.success !== true || !result.data) throw Error('Invalid Data Service response.')
    return result.data
  }
}

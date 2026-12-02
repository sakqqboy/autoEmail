import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { requireSignedIn } from '../auth/session'
import { PRODUCTION_ASSET_API_URL } from '../../shared/asset'
import type { NetworkDataSource, NetworkDataSourceId } from '../../shared/networkDataSource'
import type { AssetRequest } from '../../shared/asset'

let revision = 0
const canSelect = (apiUrl: string): boolean => !app.isPackaged && apiUrl !== PRODUCTION_ASSET_API_URL
const file = (): string => join(app.getPath('userData'), 'network-data-source.json')
function preferences(): Record<string, NetworkDataSourceId> {
  try {
    const value: unknown = JSON.parse(readFileSync(file(), 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid network data source settings.')
    return value as Record<string, NetworkDataSourceId>
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}
export function networkDataSource(developmentApi: string): NetworkDataSource {
  const selectable = canSelect(developmentApi)
  const source = selectable ? preferences()[requireSignedIn().user.id] ?? 'development' : 'production'
  if (source !== 'development' && source !== 'production') throw new Error('Choose a valid Network Monitor data source.')
  return { source, canSelect: selectable, readOnly: source === 'production' || new URL(developmentApi).origin === new URL(PRODUCTION_ASSET_API_URL).origin,
    apiUrl: source === 'production' ? PRODUCTION_ASSET_API_URL : developmentApi, revision }
}
export function selectNetworkDataSource(source: unknown, developmentApi: string): NetworkDataSource {
  if (!canSelect(developmentApi) || (source !== 'development' && source !== 'production')) throw new Error('This data source is not available in this viewer.')
  const owner = requireSignedIn().user.id
  writeFileSync(file(), JSON.stringify({ ...preferences(), [owner]: source }), 'utf8')
  revision++
  return networkDataSource(developmentApi)
}

/** Exact stored-data endpoints only. No fallback to older GET handlers that may collect. */
export function productionNetworkPath(request: AssetRequest): string {
  const path = request.path.trim()
  if ((request.method ?? 'GET') !== 'GET' || request.body !== undefined || request.idempotencyKey !== undefined ||
      !['/network-monitor', '/network-monitor/live', '/network-monitor/incidents'].includes(path)) {
    throw new Error('Production Network Monitor is read-only. Device and inventory actions are unavailable.')
  }
  const sections = path === '/network-monitor' ? ['devices','office','servers','summary'] : ['internet','devices','office','servers','monitor','hpe-status']
  for (const [key, value] of Object.entries(request.query ?? {})) {
    if (value === undefined || value === '') continue
    if (path !== '/network-monitor/incidents' && key === 'section' && sections.includes(String(value))) continue
    if (path === '/network-monitor/live' && key === 'discovery' && (value === true || value === false)) continue
    throw new Error('Only stored Network Monitor readings can be requested from Production.')
  }
  return path.replace('/network-monitor', '/network-monitor-viewer')
}

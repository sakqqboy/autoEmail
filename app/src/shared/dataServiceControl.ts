import type { NetworkDataSource } from './networkDataSource'
import { PRODUCTION_ASSET_API_URL } from './asset'

export const DATA_SERVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface DataServiceCommand {
  kind?: 'restart' | 'credentials'
  id: string
  collectorId: string
  state: 'queued' | 'accepted' | 'completed' | 'expired' | 'failed'
  requestedAt: string
  expiresAt: string
  acceptedAt: string | null
  completedAt: string | null
  expectedGeneration: string
  completedGeneration: string | null
}

export interface DataServiceTarget {
  credentialRotation?: boolean
  id: string
  hostname: string
  version: string
  generation: string
  lastSeenAt: string
  ready: boolean
  online: boolean
  activeCommand: DataServiceCommand | null
}

export interface DataServiceRestartInput {
  collectorId: string
  generation: string
  password: string
}

export interface DataServiceCredentialInput extends DataServiceRestartInput {
  username: string
  newPassword: string
}

export type DataServiceRestartReceipt =
  | { command: DataServiceCommand }
  | { commandId: string; expiresAt: string }

export type DataServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: 'forbidden' | 'unavailable' | 'not-found' | 'refused'; message: string } }

export type DataServiceControlMode = 'local' | 'production'

export function dataServiceControlMode(source: NetworkDataSource | null | undefined): DataServiceControlMode | null {
  if (!source) return null
  if (source.source === 'production') {
    return !source.canSelect && source.readOnly && source.apiUrl === PRODUCTION_ASSET_API_URL ? 'production' : null
  }
  if (!source.canSelect || source.readOnly || source.source !== 'development') return null
  try {
    const url = new URL(source.apiUrl)
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/api/v1' &&
      !url.username && !url.password && !url.search && !url.hash ? 'local' : null
  } catch { return null }
}

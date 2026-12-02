import { assetApiUrl } from '../api/tcf-asset'
import { isOfficeHost, requireOfficeHost } from './office-target'
import { ensureOfficeAccess } from './office-demand'

export function usesLocalDeviceServer(): boolean {
  if (process.env['TCF_CONNECT_LOCAL_PROFILE'] !== '1') return false
  const url = new URL(assetApiUrl())
  return url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname) && url.port === '9060'
}

export async function localDeviceRoute(ip: string): Promise<'dev-office' | 'dev-remote' | undefined> {
  // A delegated device operation needs only the API host from this workstation.
  if (!usesLocalDeviceServer()) {
    await requireOfficeHost(new URL(assetApiUrl()).hostname)
    return undefined
  }
  if (isOfficeHost(ip)) return ensureOfficeAccess()
}

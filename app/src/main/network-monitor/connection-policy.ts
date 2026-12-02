import type { OfficeVpnResult } from '../../shared/networkMonitor'

// Owner suspension, 12 November 2026. Reopening the app or changing networks
// must not lift this restriction. A new explicit owner instruction is required.
export const officeConnectionsSuspended = (): boolean => true
export const officeConnectionSuspensionMessage = 'Office VPN and SSH connections are disabled by the owner. A new authorization is required.'
export function suspendedVpnResult(action: OfficeVpnResult['action']): OfficeVpnResult {
  return { ok:false,action,profile:'TCF VPN',location:'Unknown',available:false,scope:null,connected:false,
    splitTunneling:null,officeRouteConfigured:false,officeRouteActive:false,needsSetup:false,
    needsElevation:false,needsCredentials:false,needsReconnect:false,code:'CONNECTIONS_DISABLED',
    message:officeConnectionSuspensionMessage }
}

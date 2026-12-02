/** Public central snapshot. Secrets and native device credentials never cross it. */
export interface InternetSample { at:string;reachable:boolean;latencyMs:number|null;downloadMbps:number|null }
export interface PrinterTelemetry {
 ip:string;checkedAt:string;model:string|null;status:string|null;alerts:string[];error:string|null
 toner:Array<{colour:string;percent:number|null;state:string}>
 trays:Array<{name:string;size:string;percent:number|null;state:string}>
}
export interface NetworkDeviceInput {
 name:string;kind:'PRINTER'|'FINGER_SCANNER'|'ROUTER'|'ACCESS_POINT'|'SWITCH'|'SERVER'|'OTHER'
 ip:string;method:'PING'|'TCP';port:number|null;location:string;configuration:string;enabled:boolean;intervalSeconds:number;rowVersion?:number
}
export interface NetworkDiscovery {scannedAt:string;ranges:string[];devices:Array<NetworkDeviceInput&{evidence:string}>;error:string|null}
export interface ProbeJob {id:number;ip:string;method:'PING'|'TCP';port:number|null;leaseToken:string;rowVersion:number}
export interface ProbeResult {reachable:boolean;latencyMs:number|null;error:'TIMEOUT'|'REFUSED'|'UNREACHABLE'|'PROBE_ERROR'|null}
export interface DeviceCheckResult extends ProbeResult {deviceId:number;ip:string;method:'PING'|'TCP';port:number|null;checkedAt:string}
export const iapfProbe=(job:Pick<ProbeJob,'ip'|'method'|'port'>):boolean=>job.ip==='192.168.10.10'&&job.method==='TCP'&&job.port===5005
/** Keep discovery and management office-only; this exception is one scanner service. */
export const monitoredTargetSql=(alias:string):string=>`((${alias}.ip<<'192.168.1.0/24'::inet AND host(${alias}.ip) NOT IN ('192.168.1.0','192.168.1.255')) OR (${alias}.kind='FINGER_SCANNER' AND ${alias}.ip='192.168.10.10'::inet AND ${alias}.method='TCP' AND ${alias}.port=5005))`
export interface HpeDevice {
 siteId:string;siteName:string;id:string;name:string;kind:'ACCESS_POINT'|'SWITCH'|'ROUTER';ip:string|null
 model:string;mac:string;serial:string;firmware:string;status:string;health:string;alerts:string[]
 uptimeSeconds:number|null;clients:number;canRestart:boolean;configuration:Array<{label:string;value:string}>
 wirelessUplink?:{quality:'good'|'fair'|'poor'|null;snrDb:number|null}
 radios:Array<{band:string;channel:number|null;clients:number;utilization:number|null}>
 ports:Array<{name:string;linkUp:boolean;speed:string;downMbps:number|null;upMbps:number|null}>
}
export interface HpeState {
 connected:boolean;email:string|null;lastSyncAt:string|null;syncing:boolean;error:string|null;devices:HpeDevice[]
 uplinks:Array<{ip:string;name:string;mac:string}>
}
export interface OfficeRadioHistory {
 from:string;to:string
 accessPoints:Array<{id:string;name:string;ip:string|null;radios:Array<{
  band:'2.4 GHz'|'5 GHz'|'6 GHz';points:Array<{at:string;busyPercent:number|null}>
 }>}>
}
export interface NetworkLiveState {
 officeRadioHistory?:OfficeRadioHistory
 servers?:import('./server-readings.ts').ServerTelemetry[]
 connection?:import('./network-connection.ts').NetworkConnection
 samples:InternetSample[];printers:PrinterTelemetry[];discovery:NetworkDiscovery|null;scanning:boolean;error:string|null;hpe:HpeState
 monitor:{enabled:boolean;status:'starting'|'online'|'unavailable'|'disabled';lastRunAt:string|null;lastSuccessAt:string|null;error:string|null;source:'server-vpn'|'office-collector';subnet:'192.168.1.0/24'}
 internetSource:{expectedIp:string|null;hostname:string|null;status:'not-enrolled'|'waiting'|'online'|'stale';lastSeenAt:string|null;lastSampleAt:string|null;error:string|null}
}
export const officeIPv4=(ip:string):boolean=>/^192\.168\.1\.([1-9]\d{0,2})$/.test(ip)&&Number(ip.split('.').at(-1))<=254

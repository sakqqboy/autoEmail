import type { HpeState } from './network-monitor.types.ts'

interface DeviceRow {
 kind:string;enabled:boolean;ip:string;hpeSiteId?:string|null;hpeRemoteId?:string|null;lastAgent?:string|null
}
/** Cloud-bound devices require their exact HPE identity; unbound devices may report collector reachability. */
export function withHpeStatus<T extends DeviceRow>(row:T,hpe:HpeState,now=Date.now()):T {
 if(!['ROUTER','SWITCH','ACCESS_POINT'].includes(row.kind))return row
 if(!row.hpeSiteId&&!row.hpeRemoteId&&row.lastAgent==='Office collector')return row
 const device=hpe.devices.find(value=>value.siteId===row.hpeSiteId&&value.id===row.hpeRemoteId&&value.ip===row.ip&&value.kind===row.kind)
 const age=now-Date.parse(hpe.lastSyncAt??'')
 const fresh=hpe.connected&&!hpe.error&&age>=-5_000&&age<120_000
 const status=!row.enabled?'PAUSED':!fresh||!device?'STALE':device.status==='up'?'UP':device.status==='down'?'DOWN':'STALE'
 const lastError=!row.enabled?null:!hpe.connected?'The saved HPE account is unavailable.':hpe.error? 'HPE could not refresh device status.':!fresh?'The last HPE reading is stale.':!device?'This device is not managed by the connected HPE account.':device.status==='down'?'HPE reports this device offline.':device.status!=='up'?'HPE has not reported a current online or offline status.':null
 return {...row,status,lastAgent:'HPE Instant On',lastCheckedAt:device?hpe.lastSyncAt:null,latencyMs:null,lastError,
  // A cloud state must not inherit an unrelated historical LAN incident.
  incidentId:null,incidentOpenedAt:null,acknowledgedAt:null,incidentNote:null}
}

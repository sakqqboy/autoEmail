import { randomUUID } from 'node:crypto'
import type { Config } from '../../config.ts'
import type { Logger } from '../../common/log.ts'
import type { SecretVault } from '../../common/secret-vault.ts'
import type { AuditContext, Database } from '../../db/pool.ts'
import { ApiError } from '../../common/errors.ts'
import { CentralHpe } from './hpe-central.ts'
import { NetworkCollectors } from './network-monitor.collectors.ts'
import { storedOfficeInternet } from './office-internet.ts'
import { readOfficeRadioHistory } from './office-radio-history.ts'
import type { probeOffice, iapfProbeSource } from './native.ts'
import type { HpeFetch } from './hpe-client.ts'
import type { NetworkDiscovery, PrinterTelemetry, HpeState, DeviceCheckResult } from './network-monitor.types.ts'
import { NetworkConnections, type ConnectionResolver, type DevConnectionMode } from './network-connection.ts'
import type { ServerReaderTransport } from './server-readings.ts'
import { officeServerReadings } from './office-server-telemetry.ts'
import type { OfficeVpnControl } from './office-vpn-demand.ts'
export interface NetworkMonitorDependencies {
 routeReady?:(interfaceName:string)=>Promise<boolean>
 probe?:typeof probeOffice
 iapfProbeSource?:typeof iapfProbeSource
 discover?:()=>Promise<NetworkDiscovery>
 printer?:(ip:string)=>Promise<PrinterTelemetry>
 hpeFetch?:HpeFetch
 connectionResolver?:ConnectionResolver
 connectionFile?:string
 officeTelemetryFetch?:typeof fetch
 serverReaderTransport?:ServerReaderTransport
 officeVpnControl?:OfficeVpnControl
}

/** Central read model: no polling, provider login, device transport, VPN or SSH. */
export class NetworkMonitorService {
 readonly collectors:NetworkCollectors
 readonly hpe:CentralHpe // Preserve the legacy encrypted vault for local provisioning.
 readonly connections:NetworkConnections // Shared guarded attendance interfaces.
 private readonly db:Database
 constructor(db:Database,config:Config['networkMonitor'],vault:SecretVault,_logger:Logger,deps:NetworkMonitorDependencies={}){
  this.db=db;this.collectors=new NetworkCollectors(db,config.collectorIp)
  this.hpe=new CentralHpe(db,vault,deps.hpeFetch)
  this.connections=new NetworkConnections(config.environment??'production',config.interfaceName,{...(deps.connectionFile?{file:deps.connectionFile}:{}),...(deps.connectionResolver?{resolver:deps.connectionResolver}:{})})
 }
 start():void{}
 stop():void{}
 async runCycle():Promise<void>{}
 async hpeSnapshot():Promise<HpeState>{
  const row=await this.db.one<{payload:HpeState}>("SELECT payload FROM network_office_sources WHERE source='hpe'")
  return row?.payload??{connected:false,email:null,lastSyncAt:null,syncing:false,error:'Waiting for the office collector.',devices:[],uplinks:[]}
 }
 async live(_actor?:AuditContext&{userId:number},_bearer?:string,_clientVersion?:string,section:'all'|'internet'|'devices'|'office'|'servers'|'monitor'='all',withDiscovery=false){
  const all=section==='all', showDiscovery=all||withDiscovery
  const [internet,officeRadioHistory,hpe,printers,heartbeat,discovery,queued,servers]=await Promise.all([
   all||section==='internet'?storedOfficeInternet(this.db):{samples:[]},
   all||section==='internet'?readOfficeRadioHistory(this.db):undefined,
   all||section==='devices'?this.hpeSnapshot():undefined,
   all||section==='office'?this.db.query<{reading:PrinterTelemetry}>(`SELECT p.reading FROM network_printer_readings p JOIN network_devices d ON d.id=p.device_id WHERE d.enabled AND d.kind='PRINTER' AND p.reading->>'ip'=host(d.ip) AND d.last_agent='Office collector' ORDER BY d.id`):[],
   this.db.one<{observedAt:Date;receivedAt:Date;error:string|null}>(`SELECT observed_at AS "observedAt",received_at AS "receivedAt",error FROM network_office_collectors ORDER BY observed_at DESC LIMIT 1`),
   showDiscovery?this.db.one<{payload:{scannedAt:string;ips:string[];error:string|null}}>("SELECT payload FROM network_office_sources WHERE source='discovery'"):null,
   section!=='internet'?this.db.one("SELECT id FROM network_office_requests WHERE completed_at IS NULL AND requested_at>now()-interval '10 minutes' LIMIT 1"):null,
   all||section==='servers'?officeServerReadings(this.db,true):undefined])
  const recent=!!heartbeat&&Date.now()-heartbeat.observedAt.getTime()<120000&&Date.now()-heartbeat.receivedAt.getTime()<120000
  const error=!recent?'No recent office collector heartbeat. Stored readings remain available.':heartbeat?.error??null
  return {...internet,officeRadioHistory,hpe,printers:printers.map(p=>p.reading),scanning:!!queued,error,
   discovery:discovery?{scannedAt:discovery.payload.scannedAt,ranges:['192.168.1.0/24'],error:discovery.payload.error,
    devices:discovery.payload.ips.map(ip=>({name:ip,ip,kind:'OTHER',method:'PING',port:null,enabled:true,intervalSeconds:60,location:'',configuration:'',evidence:'Office collector LAN scan'}))}:null,
   servers,
   monitor:{enabled:true,status:recent?'online' as const:'unavailable' as const,lastRunAt:heartbeat?.observedAt.toISOString()??null,lastSuccessAt:recent?heartbeat!.observedAt.toISOString():null,error,source:'office-collector' as const,subnet:'192.168.1.0/24'}}
 }
 async connection(){return {environment:'production' as const,mode:'production' as const,interfaceName:null,status:'ready' as const,message:'Office collector to central database to viewers.'}}
 async changeConnection(_mode:DevConnectionMode,_actor:AuditContext&{userId:number}){throw ApiError.forbidden('Network Monitor reads the central database only. Configure the office collector locally.');return this.connection()}
 async checkDevice(_id:number,_actor:AuditContext):Promise<DeviceCheckResult>{throw ApiError.forbidden('Device status updates automatically from the office collector.')}
 async requestDiscovery(actor:AuditContext&{userId:number}):Promise<{queued:true}>{
  await this.db.transaction(actor,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(9060054)')
   await c.query(`INSERT INTO network_office_requests(id,requested_by) SELECT $1,$2 WHERE NOT EXISTS(SELECT 1 FROM network_office_requests WHERE completed_at IS NULL AND requested_at>now()-interval '10 minutes')`,[randomUUID(),actor.userId])
  });return {queued:true}
 }
}

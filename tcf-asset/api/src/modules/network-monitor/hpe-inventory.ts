import type { HpeDevice } from './network-monitor.types.ts'
import { hpeObject as object } from './hpe-client.ts'
import { privateIPv4 } from './telemetry.ts'
const text=(value:unknown):string=>typeof value==='string'?value.slice(0,200):''
const num=(value:unknown):number|null=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null
const array=(value:unknown):Record<string,unknown>[]=>Array.isArray(value)?value.map(object):[]
export function hpeDevice(site:Record<string,unknown>,raw:Record<string,unknown>):HpeDevice|null {
  const kind=raw.deviceType==='gateway'||raw.deviceRole==='gateway'||raw.isRouter===true?'ROUTER':raw.deviceType==='accessPoint'?'ACCESS_POINT':raw.deviceType==='switch'?'SWITCH':null
  const id=text(raw.id),siteId=text(site.id)
  if(!kind||!id||!siteId)return null
  const radios=array(raw.radios).map(r=>({band:text(r.band),channel:num(r.channel),clients:num(r.wirelessClientsCount)??0,utilization:num(r.utilizationPercent)}))
  const mgmt=object(raw.managementIpAddress)
  // HPE inventory uses uplinkSummary for a wireless/mesh uplink; wired APs may have no signal reading.
  const uplink=object(raw.uplinkSummary),quality=uplink.signalQuality
  const wirelessUplink:HpeDevice['wirelessUplink']={quality:quality==='good'||quality==='fair'||quality==='poor'?quality:null,
    snrDb:typeof uplink.snrInDb==='number'&&Number.isFinite(uplink.snrInDb)&&uplink.snrInDb>=-100&&uplink.snrInDb<=100?uplink.snrInDb:null}
  const values:Record<string,unknown>={Site:site.name,'Hardware model':raw.model,'Part number':raw.sku,'IP assignment':raw.ipAssignmentScheme,'Subnet mask':raw.subnetMask,
    'Default gateway':raw.defaultGateway,'Primary DNS':raw.primaryDns,'Secondary DNS':raw.secondaryDns,'Management prefix length':mgmt.staticIpAddressPrefixLength,
    'Uplink device':raw.uplinkDeviceName,'Uplink IP':raw.uplinkDeviceIpAddress,'Uplink MAC':raw.uplinkDeviceMacAddress,'Operational state':raw.operationalState}
  return {siteId,siteName:text(site.name),id,name:text(raw.name)||text(raw.defaultName)||id,kind,ip:privateIPv4(raw.ipAddress)?raw.ipAddress:null,
    model:raw.model==='AP-505'?'AP22 (AP-505)':text(raw.model),mac:text(raw.macAddress)||id,serial:text(raw.serialNumber),firmware:text(raw.deviceSoftwareVersion)||text(raw.currentFirmwareVersion),
    status:text(raw.status),health:text(raw.health),alerts:[...(Array.isArray(raw.activeAlerts)?raw.activeAlerts:[]),...(Array.isArray(raw.healthConditions)?raw.healthConditions:[])].map(a=>typeof a==='string'?text(a):text(object(a).description)||text(object(a).name)||text(object(a).condition)||text(object(a).type)).filter(Boolean),
    uptimeSeconds:num(raw.uptimeInSeconds),clients:radios.reduce((n,r)=>n+r.clients,0)+(num(raw.wiredClientsCount)??0),wirelessUplink,
    canRestart:Array.isArray(site.userPermissions)&&site.userPermissions.includes('inventory_execute_reboot'),
    configuration:Object.entries(values).filter(([,v])=>v!==null&&v!==undefined&&v!=='').map(([label,v])=>({label,value:String(v).slice(0,200)})),radios,
    ports:array(raw.ethernetPorts).map(p=>({name:text(p.name)||`Port ${p.faceplatePortNumber??p.portNumber??'?'}`,linkUp:p.isLinkUp===true,speed:text(p.speed),
      downMbps:num(p.downstreamThroughputInBitsPerSecond)===null?null:Number(p.downstreamThroughputInBitsPerSecond)/1e6,
      upMbps:num(p.upstreamThroughputInBitsPerSecond)===null?null:Number(p.upstreamThroughputInBitsPerSecond)/1e6}))}
}


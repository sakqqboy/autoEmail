import type { HpeState, NetworkDevice } from './networkMonitor'

export interface ReportedClientCount { count:number|null; reason:string|null }
export interface NetworkClientCounts {
  total:ReportedClientCount
  bands:Array<{label:string;reading:ReportedClientCount}>
  source:string
  at:string|null
}
const unavailable=(reason:string):ReportedClientCount=>({count:null,reason})
// The existing feed defaults absent provider counters to zero. Only positive
// integers retain evidence of a reported count; zero cannot be recovered in UI.
const reported=(value:unknown):ReportedClientCount=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0
  ?{count:value,reason:null}:unavailable('No confirmed count in this snapshot; zero and missing data cannot be distinguished.')
const bandKey=(value:string):string=>value.toLowerCase().replace(/\s/g,'')
export function networkClientCounts(row:NetworkDevice,hpe:HpeState|undefined,now=Date.now(),readError?:string|null):NetworkClientCounts|null {
  if(!['ACCESS_POINT','ROUTER','SWITCH'].includes(row.kind))return null
  const bands=row.kind==='ACCESS_POINT'?[{label:'2.4 GHz',key:'2.4ghz'},{label:'5 GHz',key:'5ghz'}]:[]
  const matches=row.hpeSiteId&&row.hpeRemoteId?hpe?.devices.filter(device=>device.siteId===row.hpeSiteId&&device.id===row.hpeRemoteId&&device.ip===row.ip&&device.kind===row.kind)??[]:[]
  const remote=matches.length===1?matches[0]:undefined
  const at=remote&&Number.isFinite(Date.parse(hpe?.lastSyncAt??''))?hpe!.lastSyncAt:null
  const source=remote?'HPE Instant On · device inventory':'No verified client-count source'
  const empty=(reason:string):NetworkClientCounts=>({source,at,total:unavailable(reason),bands:bands.map(band=>({label:band.label,reading:unavailable(reason)}))})
  if(!row.enabled||row.status==='PAUSED')return empty('Device monitoring is paused.')
  if(!remote)return empty(matches.length>1?'The snapshot contains duplicate device identities.':'No matching HPE device reports a client count for this device. Reachability alone does not provide a count.')
  if(readError||!hpe?.connected||hpe.error)return empty('The latest HPE snapshot is unavailable.')
  const age=now-Date.parse(at??'')
  if(!Number.isFinite(age)||age < -5_000||age>=120_000)return empty('The HPE snapshot has expired or has no valid observation time.')
  if(row.status!=='UP'||remote.status.toLowerCase()!=='up')return empty('The device is not confirmed online in the latest snapshot.')
  const radios=remote.radios??[]
  const keys=radios.map(radio=>bandKey(radio.band))
  // Radio identities were not retained by the existing feed. Never sum or pick
  // between multiple radios with the same band: they may be duplicate entries.
  const duplicate=keys.some((key,index)=>keys.indexOf(key)!==index)
  const total=duplicate?unavailable('Multiple radio entries share a band; a unique total cannot be verified.'):reported(remote.clients)
  const positiveRadioSum=radios.reduce((sum,radio)=>sum+(reported(radio.clients).count??0),0)
  if(total.count!==null&&total.count<positiveRadioSum)return empty('The reported total and radio counts disagree in this snapshot.')
  return {source,at,total,bands:bands.map(band=>{
    const found=radios.filter(radio=>bandKey(radio.band)===band.key)
    return {label:band.label,reading:found.length===1?reported(found[0]!.clients):unavailable(found.length?'Multiple radio entries report this band; a unique count cannot be verified.':'HPE did not provide a count for this Wi-Fi band.')}
  })}
}

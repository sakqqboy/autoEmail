import { formatStorageBytes, OFFICE_SERVERS, serverMembers, type ServerTelemetry } from '@shared/networkServers'
import type { NetworkDevice } from '@shared/networkMonitor'

const fullDate = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',day:'2-digit',month:'2-digit',year:'numeric'})
const percentage = new Intl.NumberFormat('en-GB',{style:'percent',maximumFractionDigits:1})
const status={UP:'Online',DOWN:'Offline',WARNING:'Checking failure',STALE:'No recent result',PAUSED:'Paused'}

export function NetworkServerReadings({device,rows,readings,pathReady,expanded,onEdit,onFollowup}:{device:NetworkDevice;rows:NetworkDevice[];readings:ServerTelemetry[];pathReady:boolean;expanded:boolean;onEdit:(row:NetworkDevice)=>void;onFollowup:(row:NetworkDevice)=>void}):React.JSX.Element {
  const server=OFFICE_SERVERS.find(item=>(item.ips as readonly string[]).includes(device.ip))
  const reading=readings.find(item=>item.id===server?.id)
  const age=Date.now()-Date.parse(reading?.checkedAt??'')
  const reachable=serverMembers(device,rows).some(member=>member.enabled && member.status==='UP')
  const fresh=reachable&&pathReady&&reading?.status==='ready'&&age>=-5_000&&age<90_000
  const totals=fresh&&reading.volumes.length?reading.volumes.reduce((a,v)=>({total:a.total+v.totalBytes,used:a.used+v.usedBytes,free:a.free+v.freeBytes}),{total:0,used:0,free:0}):null
  const vpn=fresh?reading.vpn:null
  const trend=totals?reading?.storageTrend:undefined
  const average=trend?.averageBytesPerDay
  let forecast='—'
  if(totals?.free===0) forecast='Already full'
  else if(trend?.estimatedFullAt) forecast=fullDate.format(new Date(trend.estimatedFullAt))
  else if(average!=null) forecast=average<=0?'No net growth':'Beyond year 9999'
  return <div className="network-server-readings">
    <div className="network-server-addresses" aria-label="Internal network connectivity">{(server?.ips??[device.ip]).map(ip=>{
      const target=rows.find(row=>row.ip===ip)
      const state=pathReady?target?.status??'STALE':'STALE'
      return <div key={ip}><code>{ip}</code><span data-state={state}>{status[state]}</span>{expanded&&target&&target.id!==device.id?<span><button onClick={()=>onEdit(target)}>Edit</button>{target.incidentId?<button onClick={()=>onFollowup(target)}>Follow-up</button>:null}</span>:null}</div>
    })}</div>
    {server?.role==='vpn'&&!reading?.volumes.length?<>
      <dl><div><dt>VPN service</dt><dd data-ready={vpn?.ready}>{vpn?vpn.ready?'Ready':'Unavailable':'—'}</dd></div>
        <div><dt>Active connections</dt><dd>{vpn?.activeConnections??'—'}</dd></div>
        <div><dt>Running protocols</dt><dd>{vpn?.protocols.length?vpn.protocols.join(', '):'—'}</dd></div></dl>
      <p>Service status from the VPN server. External sign-in depends on the network and account.</p>
    </>:<>
      <dl className="network-storage"><div><dt>Total storage</dt><dd>{totals?formatStorageBytes(totals.total):'—'}</dd></div>
        <div><dt>Used</dt><dd>{totals?formatStorageBytes(totals.used):'—'}</dd></div>
        <div><dt>Available</dt><dd>{totals?formatStorageBytes(totals.free):'—'}</dd></div></dl>
      {totals?<div className="network-storage-meter">
        <span>{percentage.format(totals.used/totals.total)} used</span>
        <meter min={0} max={totals.total} value={totals.used} aria-label="Used storage"/>
      </div>:null}
      <dl className="network-storage-trend"><div><dt>Avg. daily growth</dt><dd>{average==null?'—':`${formatStorageBytes(average)}/day`}</dd></div>
        <div><dt>Estimated full date</dt><dd>{forecast}</dd></div></dl>
      {totals && !trend?<p>Storage history unavailable.</p>:trend && average===null?<p>Collecting history · at least 24 hours needed.</p>:null}
      <p>{totals?`${reading!.volumes.length} mounted volume${reading!.volumes.length===1?'':'s'} · ${reading!.hostname??server?.name??device.name}`:'Storage readings are not available yet.'}</p>
    </>}
    <p role="status">{fresh?`Updated ${new Date(reading!.checkedAt!).toLocaleTimeString('en-GB')}`:!pathReady?'Office connection unavailable.':reading?.status==='unavailable'?reading.error??'The server reading failed.':reading?.checkedAt?'The last server reading is stale.':'Read-only monitoring is not connected.'}</p>
  </div>
}

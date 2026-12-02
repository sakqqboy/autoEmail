import { currentOfficeReading, type NetworkLiveState, type PrinterTelemetry } from '@shared/networkMonitor'
import { NetworkSignalTrace } from './NetworkSignalTrace'

export const isInternetDevice = (kind: string): boolean => ['ROUTER','SWITCH','ACCESS_POINT'].includes(kind)
const clock = (at:string):string => new Date(at).toLocaleTimeString('en-GB',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit',second:'2-digit'})

export function NetworkInternetPanel({live,workingHours,deviceCounts,active=true}:{live:NetworkLiveState;workingHours:boolean;deviceCounts:{all:number;online:number;offline:number}|null;active?:boolean}):React.JSX.Element {
  const samples=live.samples,source=live.internetSource,officeIp=source?.expectedIp
  const {sample,speed}=currentOfficeReading(live)
  const devicePath='Office collector → central database → this screen'
  const status=source?.status==='not-enrolled'?'Office collector not registered':source?.status==='stale'?'Office collector readings unavailable':!sample?'Waiting for office collector':sample.reachable?'Office Internet reachable':'Office Internet probes failed'
  return <section className="network-internet" aria-label="Office Internet overview">
    <header><div><span className="network-section__eyebrow">01 / INTERNET INFRASTRUCTURE</span><h2>Office Internet</h2><p>Measured by Office Collector on the office LAN{officeIp && <> · <strong>{officeIp}</strong></>}{source?.hostname?` · ${source.hostname}`:''}.</p>
      <p>Last received {source?.lastSeenAt?clock(source.lastSeenAt):'Never'} · Last measurement {source?.lastSampleAt?clock(source.lastSampleAt):'Never'} · Bangkok time</p></div>
      <span className={`network-internet__status ${sample?.reachable?'is-online':''}`}>{status}</span></header>
    <div className="network-internet__body"><div className="network-internet__chart">
      <div className="network-internet__caption"><strong>Connection response over time</strong><span>HTTPS response · ms · lower is faster</span></div>
      <NetworkSignalTrace samples={samples} active={active}/><small>Continuous trace · 5-minute window · 10s display delay · gaps mark failed or missing office measurements</small>
      <p className="network-internet__counts" aria-label="Device totals">
        <span data-state="all" title="Includes devices awaiting a check and paused devices">All devices <b>{deviceCounts?.all??'—'}</b></span>
        <span data-state="online">Online <b>{deviceCounts?.online??'—'}</b></span>
        <span data-state="offline" title="Confirmed connection failures">Offline <b>{deviceCounts?.offline??'—'}</b></span>
      </p>
    </div><aside><span>Office download estimate</span><strong>{speed?speed.downloadMbps!.toFixed(2):'—'} <small>Mbps</small></strong>
      <p>{speed?`Measured ${clock(speed.at)} at ${officeIp}`:'Waiting for a current office speed reading'}</p>
      <div><b>{sample?.latencyMs!==null&&sample?.latencyMs!==undefined?`${sample.latencyMs} ms`:'—'}</b><span>Office HTTPS response</span></div>
      <small>Latest collector download measurement. This is an Internet path estimate, not ISP capacity or total office WAN traffic.</small></aside></div>
    {source?.error?<p role="status" className="network-monitor__error">{source.error}</p>:null}
    <footer><span>Bell alerts · Mon–Fri 08:30–17:30 Bangkok · {workingHours?'Active now':'Outside alert hours'}</span>
      <span>Device checks · {devicePath}{live.connection?.environment==='development'&&live.connection.interfaceName?` · ${live.connection.interfaceName}`:''} · {live.monitor?.status??'Waiting'}{live.monitor?.lastRunAt?` · ${clock(live.monitor.lastRunAt)}`:''}</span></footer>
  </section>
}

export function PrinterReadings({reading}:{reading:PrinterTelemetry|undefined}):React.JSX.Element {
  if(!reading)return <p className="network-device__reading-note">Waiting for printer supplies…</p>
  const stale=Date.now()-new Date(reading.checkedAt).getTime()>90_000
  return <section className="network-printer" aria-label="Live printer supplies">
    <header><strong>{reading.model??'Printer details unavailable'}</strong><span>{stale?'Reading expired':reading.status?.toLowerCase().replaceAll('_',' ')||'Machine state unavailable'} · {clock(reading.checkedAt)}</span></header>
    {stale?<p>Supplies are out of date. Refresh the connection.</p>:<><div className="network-printer__toner">{reading.toner.map(t=><div key={t.colour} className={`network-toner network-toner--${t.colour.toLowerCase()}`}><span>{t.colour}</span><meter min={0} max={100} value={t.percent??0} aria-label={`${t.colour} toner ${t.percent===null?'unknown':`${t.percent}%`}`}/><b>{t.percent===null?'—':`${t.percent}%`}</b></div>)}</div>
      <div className="network-printer__trays">{reading.trays.map(t=><span key={t.name} className={t.percent===0?'is-empty':''}>{t.name} · {t.size||'Size unknown'} <b>{t.percent===null?t.state.toLowerCase().replaceAll('_',' ')||'Unknown':t.percent===0?'Empty':`${t.percent}%`}</b></span>)}</div>
      {reading.alerts.length?<p className="network-printer__warning">{reading.alerts.join(' · ')}</p>:null}</>}
    {reading.error?<p>{reading.error}</p>:null}
  </section>
}

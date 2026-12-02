import type { HpeState, NetworkDevice } from '@shared/networkMonitor'
import { networkClientCounts } from '@shared/networkClientCounts'

const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'medium'})
export function NetworkClientReadings({device,hpe,readError}:{device:NetworkDevice;hpe:HpeState|undefined;readError?:string|null}):React.JSX.Element|null {
  const readings=networkClientCounts(device,hpe,Date.now(),readError)
  if(!readings)return null
  const metrics=[{label:'Reported total',reading:readings.total},...readings.bands]
  const commonReason=metrics.every(metric=>metric.reading.reason===readings.total.reason)?readings.total.reason:null
  return <section className="network-clients" aria-label="Connected clients">
    <header><strong>Connected clients</strong><span>Latest reported counts</span></header>
    <dl>{metrics.map(({label,reading})=><div key={label}><dt>{label}</dt><dd>{reading.count===null?'Unavailable':reading.count.toLocaleString('en-GB')}</dd>{reading.reason&&!commonReason?<p>{reading.reason}</p>:null}</div>)}</dl>
    {commonReason?<p>{commonReason}</p>:null}
    <p className="network-clients__source">Source: {readings.source} · Snapshot: {readings.at?<time dateTime={readings.at}>{clock.format(new Date(readings.at))} Bangkok</time>:'Not available'}</p>
    {readings.total.count!==null?<p>Reported total may be partial and includes reported wired clients and other Wi-Fi bands. Band counts cover only the named Wi-Fi band.</p>:null}
  </section>
}

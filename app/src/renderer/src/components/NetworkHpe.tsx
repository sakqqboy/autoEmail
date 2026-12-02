import type { HpeDevice } from '@shared/networkMonitor'

export const hpeFresh=(at:string|null|undefined):boolean=>{const age=Date.now()-Date.parse(at??'');return Number.isFinite(age)&&age>=-5_000&&age<120_000}
export function HpeReadings({device,at,showConfiguration=false}:{device:HpeDevice|undefined;at:string|null|undefined;showConfiguration?:boolean}):React.JSX.Element|null {
  if(!device)return null
  const fresh=hpeFresh(at)
  return <section className="network-hpe-reading" aria-label="HPE device details"><header><strong>{device.model||'HPE device'}</strong><span>{fresh?`HPE ${device.status} · ${device.health}`:'HPE reading expired'}</span></header>
    <dl><div><dt>MAC / serial</dt><dd>{device.mac}<br/>{device.serial||'—'}</dd></div><div><dt>Firmware</dt><dd>{device.firmware||'—'}</dd></div></dl>
    {device.alerts.length?<p className="network-printer__warning">{device.alerts.join(' · ')}</p>:null}
    {device.kind==='ACCESS_POINT'?<p>Wireless uplink signal: {fresh&&device.wirelessUplink?.quality?`${device.wirelessUplink.quality}${device.wirelessUplink.snrDb===null?'':` · SNR ${device.wirelessUplink.snrDb} dB`}`:'Not reported'} · HPE reading; wired uplinks may not report wireless signal.</p>:null}
    <details open={showConfiguration}><summary>HPE configuration & ports</summary><dl>{device.configuration.map(c=><div key={c.label}><dt>{c.label}</dt><dd>{c.value}</dd></div>)}</dl>
      {device.radios.map((r,i)=><p key={`radio${i}`}>{r.band} · Ch {fresh?r.channel??'—':'—'} · {fresh?r.utilization??'—':'—'}% utilization</p>)}
      {device.ports.map((p,i)=><p key={`port${i}`}>{p.name} · {p.linkUp?'Link up':'Link down'} · {p.speed||'Unknown speed'} · ↓ {p.downMbps?.toFixed(2)??'—'} / ↑ {p.upMbps?.toFixed(2)??'—'} Mbps</p>)}
      <p>Port traffic and link speed are separate from the Internet download estimate.</p>
    </details></section>
}

import type { OfficeRadioHistory as History } from '@shared/networkMonitor'

type AccessPoint = History['accessPoints'][number]
const colors = { '2.4 GHz': '#82e3fb', '5 GHz': '#ffc576', '6 GHz': '#a4e3a4' }
const gapMs = 150_000
const clock = (time: string | number): string => new Date(time).toLocaleTimeString('en-GB', {
  timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', second: '2-digit'
})
const percent = (value: number): string => `${Number(value.toFixed(1))}%`

function AccessPointHistory({ point, start, end, ceiling }: {
  point: AccessPoint; start: number; end: number; ceiling: number
}): React.JSX.Element {
  const x = (at: number): number => 35 + (at - start) / (end - start) * 270
  const y = (busy: number): number => 112 - busy / ceiling * 100
  const series = point.radios.map(({ band, points }) => {
    const values = points.flatMap(({ at, busyPercent }) => busyPercent === null ? [] : [{ at, busyPercent }])
    let prev: number | null = null
    const path = points.map(({ at, busyPercent }) => {
      if (busyPercent === null) { prev = null; return '' }
      const time = Date.parse(at)
      const command = prev !== null && time - prev <= gapMs ? 'L' : 'M'
      prev = time
      return `${command} ${x(time)} ${y(busyPercent)}`
    }).join(' ')
    return { band, path, values, latest: points.at(-1) }
  })
  const hasValues = series.some(radio => radio.values.length)
  return <article className="network-radio-card">
    <header><h3>{point.name}</h3>{point.ip && <span>{point.ip}</span>}</header>
    {hasValues ? <svg viewBox="0 0 313 144" role="img" aria-label={`Channel utilization over time for ${point.name}, in percent`}>
      {[0, ceiling / 2, ceiling].map(value => <g key={value}>
        <line x1="35" x2="305" y1={y(value)} y2={y(value)} />
        <text x="29" y={y(value) + 3} textAnchor="end">{percent(value)}</text>
      </g>)}
      {series.map(radio => <g key={radio.band} color={colors[radio.band]}>
        <path d={radio.path} />
        {radio.values.map(({ at, busyPercent }) => <circle key={at} cx={x(Date.parse(at))} cy={y(busyPercent)} r="2.1">
          <title>{radio.band} · {clock(at)} · {percent(busyPercent)}</title>
        </circle>)}
      </g>)}
      <text x="35" y="133">{clock(start).slice(0, 5)}</text>
      <text x="305" y="133" textAnchor="end">{clock(end).slice(0, 5)}</text>
    </svg> : <p className="network-radio-card__empty">No readings in this period</p>}
    <ul aria-label="Latest readings by band">{series.map(({ band, latest }) => <li key={band}>
      <span style={{ color: colors[band] }}>{band}</span>
      {latest?.busyPercent !== undefined && latest.busyPercent !== null
        ? <><strong>{percent(latest.busyPercent)}</strong><time dateTime={latest.at}>
          {clock(latest.at)}{end - Date.parse(latest.at) > gapMs ? ' · stale' : ''}
        </time></>
        : <span>No data</span>}
    </li>)}</ul>
  </article>
}

export function OfficeRadioHistory({ history }: { history?: History }): React.JSX.Element {
  const points = history?.accessPoints ?? []
  const start = Date.parse(history?.from ?? '')
  const end = Date.parse(history?.to ?? '')
  let peak = 0
  for (const point of points) for (const radio of point.radios) for (const sample of radio.points) {
    if (sample.busyPercent !== null) peak = Math.max(peak, sample.busyPercent)
  }
  const ceiling = Math.max(10, Math.ceil(peak / 10) * 10)
  return <section className="network-radio-history" aria-label="Access point channel utilization">
    <h2>Access point channel utilization</h2>
    <p>HPE Instant On · Radio airtime busy (%) · Last 30 minutes · Bangkok time</p>
    {points.length && end > start
      ? <div className="network-radio-grid">{points.map(point =>
        <AccessPointHistory key={point.id} point={point} start={start} end={end} ceiling={ceiling} />)}</div>
      : <p role="status">Waiting for access point readings from the office collector.</p>}
  </section>
}

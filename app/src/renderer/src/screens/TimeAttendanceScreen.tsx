import { useAppControl } from '@renderer/state/appControl'
import { canOperateProgram } from '@shared/appControl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ArrowDownToLine, ArrowRight, Check, ChevronLeft, ChevronRight, Clock3,
  Database, Fingerprint, LoaderCircle, Radio, Search, Settings2, ShieldCheck, Users, Wifi, X } from 'lucide-react'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { attendanceToday, DEFAULT_TERMINAL, idleAttendanceState,
  type AttendanceTerminal, type TerminalSettings, type TimeAttendancePage, type TimeAttendanceState } from '@shared/timeAttendance'
import './TimeAttendanceScreen.css'

const EMPTY: TimeAttendancePage = { records: [], total: 0, summary: { total: 0, today: 0, peopleToday: 0, hourly: Array(24).fill(0) } }
const count = (value: number): string => value.toLocaleString('en-US')
const working = (phase: TimeAttendanceState['phase']): boolean => ['connecting', 'reading', 'saving'].includes(phase)
const clock = (stamp: string | null): string => stamp
  ? new Date(stamp).toLocaleString('en-GB', { day:'2-digit',month:'short',year:'numeric',hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Bangkok' }) : 'Not synchronized yet'
const scanDay = (stamp: string): string => new Date(stamp.slice(0, 10) + 'T12:00:00Z')
  .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
const verification = (code: number|null): string => code===null?'Not provided':({ 0: 'Password', 1: 'Fingerprint', 2: 'Card', 3: 'Password', 15: 'Face' } as Record<number, string>)[code] ?? `Code ${code}`

export function TimeAttendanceScreen(): React.JSX.Element {
  const [terminalId,setTerminalId]=useState('tcf')
  return <TerminalWorkspace key={terminalId} terminalId={terminalId} onSelect={setTerminalId} />
}
function TerminalWorkspace({terminalId,onSelect}:{terminalId:string;onSelect:(id:string)=>void}): React.JSX.Element {
  const permitted = useAppControl(s => canOperateProgram('time-attendance', s))
  const close = useNavigation(s => s.closeModule)
  const back = useModuleBackLabel()
  const [settings, setSettings] = useState<TerminalSettings>({ ...DEFAULT_TERMINAL })
  const [readOnly, setReadOnly] = useState(true)
  const canOperate = permitted && !readOnly
  const [terminals,setTerminals]=useState<AttendanceTerminal[]>([])
  const [state, setState] = useState(idleAttendanceState())
  const [data, setData] = useState<TimeAttendancePage>(EMPTY)
  const [connectionOpen, setConnectionOpen] = useState(false)
  const [range, setRange] = useState<'today' | 'week' | 'all' | 'custom'>('today')
  const [day, setDay] = useState(attendanceToday())
  const [from, setFrom] = useState(attendanceToday())
  const [to, setTo] = useState(attendanceToday())
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState<string | null>(null)
  const [fetching, setFetching] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [notice, setNotice] = useState('')
  const live = useRef(true)
  const configured=useRef(false),syncedOnOpen=useRef(false)
  const syncFlight=useRef(false),busyRef=useRef(false)
  const busy = working(state.phase) || pending !== null
  busyRef.current=busy

  useEffect(() => {
    live.current = true
    let timer=0
    const unavailable=(message:string):void=>{
      if(!live.current)return
      setNotice(message);setState(current=>({...current,phase:'error',automatic:false,message,errorCode:'network'}));setLoaded(true)
    }
    const read=async():Promise<void>=>{
      try {
        const result=await window.api.timeAttendance.settings(terminalId)
        if(live.current&&result.ok){
          configured.current=true
          setTerminals(result.value.terminals??[])
          setReadOnly(result.value.readOnly === true)
          setSettings(current=>JSON.stringify(current)===JSON.stringify(result.value.settings)?current:result.value.settings)
          setState(current=>JSON.stringify(current)===JSON.stringify(result.value.state)?current:result.value.state)
          setLoaded(true)
        }else if(!result.ok)unavailable(result.error.message)
      }catch{unavailable('The Time Attendance API server could not be reached.')}
      if(live.current)timer=window.setTimeout(()=>void read(),5000)
    }
    void read()
    return () => { live.current = false;window.clearTimeout(timer) }
  }, [terminalId])
  useEffect(() => {
    const timer = setInterval(() => setDay(attendanceToday()), 30000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!loaded) return
    const timer = setInterval(() => setRevision(value => value + 1), 10000)
    return () => clearInterval(timer)
  }, [loaded])
  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search); setOffset(0) }, 250)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    if(!canOperate||!loaded||!configured.current)return
    const syncVisible=():void=>{
      if(document.visibilityState!=='visible')return
      syncedOnOpen.current=true
      void perform('sync')
    }
    const firstVisible=():void=>{if(!syncedOnOpen.current)syncVisible()}
    firstVisible()
    document.addEventListener('visibilitychange',firstVisible)
    const timer=setInterval(syncVisible,60_000)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',firstVisible)}
  }, [loaded,settings.ip,settings.port,canOperate])
  const query = useMemo(() => {
    const today = day
    const week = new Date(today + 'T12:00:00Z'); week.setUTCDate(week.getUTCDate() - 6)
    return { ip: settings.ip, port: settings.port, search: debouncedSearch, limit: 100, offset,
      ...(range === 'today' ? { from: today, to: today } : range === 'week' ? { from: week.toISOString().slice(0, 10), to: today }
        : range === 'custom' ? { from, to } : {}) }
  }, [settings.ip, settings.port, debouncedSearch, offset, range, from, to, day])
  useEffect(() => {
    if (!loaded) return
    let current = true
    setFetching(true)
    void window.api.timeAttendance.records(query).then(result => {
      if (!current) return
      if (result.ok) setData(result.value)
      else { setNotice(result.error.message); setData(current => ({ ...EMPTY, summary: current.summary })) }
      setFetching(false)
    }).catch(() => { if (current) { setNotice('Attendance records could not be loaded.'); setFetching(false) } })
    return () => { current = false }
  }, [loaded, query, revision])

  async function perform(action: 'test' | 'sync'): Promise<void> {
    if (!canOperate||busyRef.current||syncFlight.current) return
    syncFlight.current=true
    setNotice('')
    setPending(action)
    try {
      setOffset(0)
      const result = await window.api.timeAttendance[action](settings)
      if (!live.current) return
      if (result.ok) {
        setState(result.value); setRevision(n => n + 1)
        if (result.value.phase === 'ready') setConnectionOpen(false)
      } else setNotice(result.error.message)
    } catch { if (live.current) setNotice('The API server connection was interrupted. Please try again.') }
    finally { syncFlight.current=false;if (live.current) setPending(null) }
  }
  async function exportRecords(): Promise<void> {
    setPending('export'); setNotice('')
    try {
      const result = await window.api.timeAttendance.export(query)
      if (!live.current) return
      if (!result.ok) setNotice(result.error.message)
      else if (!result.value.canceled) setNotice(`${count(result.value.records)} records exported successfully.`)
    } catch { if (live.current) setNotice('The CSV file could not be exported.') }
    finally { if (live.current) setPending(null) }
  }
  const maxHour = Math.max(...data.summary.hourly, 1)
  const verified = state.phase === 'ready'&&!!state.lastSyncAt&&Date.now()-Date.parse(state.lastSyncAt)<90_000

  return <PageFrame back={{ label: back, onClick: close }} title="Time Attendance"
    lede="Office fingerprint records stored on the central server."
    meta={<span className="ta-page-meta"><span />PEOPLE OPERATIONS <i /> DEVICE LOCAL TIME</span>}>
    <main className="time-attendance" aria-label="Time Attendance">
      <section className={`ta-hero ta-panel ${working(state.phase) ? 'is-reading' : ''}`}>
        <div className="ta-hero__copy">
          <div className={`ta-device-status ${state.phase === 'error' ? 'is-error' : ''}`}>
            {working(state.phase) ? <LoaderCircle size={13} className="ta-spin" /> : <span />}
            {working(state.phase) ? 'SYNCHRONIZING' : verified ? 'LAST CHECK PASSED' : state.phase === 'error' ? 'ATTENTION NEEDED' : state.lastSyncAt?'SAVED ATTENDANCE HISTORY':'TERMINAL WORKSPACE'}
          </div>
          <h2>Every working moment.<br /><em>Precisely captured.</em></h2>
          <p>View the shared attendance history uploaded by the office Data Service.</p>
          <div className="ta-actions">
            {!readOnly && <button className="ta-button ta-button--primary" disabled={!canOperate || busy || !loaded} onClick={() => void perform('sync')}>
              {working(state.phase) ? <LoaderCircle size={17} className="ta-spin" /> : <ArrowDownToLine size={17} />}Sync records
            </button>}
            <button className="ta-button" aria-expanded={connectionOpen} onClick={() => setConnectionOpen(value => !value)}>
              <Settings2 size={16} />Connection settings
            </button>
          </div>
        </div>
        <div className="ta-terminal">
          <div className="ta-orbit" aria-hidden="true"><i /><i /><i /><div><Fingerprint strokeWidth={1.15} /></div><span className="ta-orbit__node" /></div>
          <div className="ta-terminal__identity">
            {terminals.length>1?<select className="ta-terminal-select" aria-label="Attendance terminal" value={terminalId} disabled={busy} onChange={event=>onSelect(event.target.value)}>{terminals.map(terminal=><option key={terminal.id} value={terminal.id}>{terminal.label}{terminal.enabled?'':' (paused)'}</option>)}</select>:<strong>{settings.label}</strong>}
            <span>{state.device?.model || (settings.driver==='hip'?'HIP attendance terminal':'Fingerprint attendance terminal')}</span></div>
          <div className="ta-link"><span><Wifi size={12} />{settings.ip}:{settings.port}</span><ArrowRight size={13} /><span>Configured API server</span></div>
        </div>
      </section>

      <section className="ta-syncbar" aria-label="Synchronization status">
        <div className={`ta-syncbar__message ${state.phase === 'error' ? 'is-error' : ''}`}>
          {working(state.phase) ? <LoaderCircle size={17} className="ta-spin" /> : state.phase === 'error' ? <Radio size={17} /> : <ShieldCheck size={17} />}
          <span>{state.message}</span>
          {state.progress !== null && <strong>{state.progress}%</strong>}
        </div>
        <div className="ta-syncbar__auto">
          <span>{readOnly ? 'Read only' : 'Automatic sync'} <small>{readOnly ? 'This view refreshes from the central records.' : 'The server checks enabled scanners when this page is closed.'}</small></span>
        </div>
        {state.progress !== null && <div className="ta-syncbar__progress" style={{ width: `${state.progress}%` }} />}
      </section>
      {notice && <p className="ta-notice" role="status">{notice}</p>}

      {connectionOpen && <section className="ta-connection ta-panel" aria-label="Terminal connection settings">
        <header><div><Settings2 size={18} /><h3>{settings.label}</h3></div><button className="ta-icon-button" aria-label="Close connection settings" onClick={() => setConnectionOpen(false)}><X size={18} /></button></header>
        <form onSubmit={event => { event.preventDefault(); void perform('test') }}>
          <div className="ta-connection__grid">
            <label>Terminal name<input value={settings.label} readOnly /></label>
            <label>Office IP address<input value={settings.ip} readOnly /></label>
            <label>Port<input value={settings.port} readOnly /></label>
            <label>Read timeout (seconds)<input value={settings.timeoutMs/1000} readOnly /></label>
            <label>Minimum read interval (seconds)<input value={settings.intervalSeconds} readOnly /></label>
          </div>
          <footer><span><ShieldCheck size={14} />The server stores each office’s uploaded readings.</span>{!readOnly && <button className="ta-button" type="submit" disabled={!canOperate||busy||!loaded}><Wifi size={15} />Check synchronization</button>}</footer>
        </form>
      </section>}

      <section className="ta-metrics" aria-label="Attendance overview">
        {[{ label: "TODAY'S SCANS", value: data.summary.today, note: 'Recorded by the terminal', icon: Fingerprint },
          { label: 'PEOPLE TODAY', value: data.summary.peopleToday, note: 'Distinct terminal user IDs', icon: Users },
          { label: 'SHARED RECORDS', value: data.summary.total, note: data.summary.latestScanAt?`Latest scan: ${clock(data.summary.latestScanAt)}`:'Selected office history', icon: Database },
          { label: 'NEW THIS SYNC', value: state.added, note: state.lastSyncAt ? `Last sync ${clock(state.lastSyncAt)}` : 'Waiting for the first sync', icon: Activity }].map(({ label, value, note, icon: Icon }, index) =>
          <article className={`ta-metric ta-panel ta-metric--${index}`} key={label}><header><span>{label}</span><Icon size={18} /></header><strong>{count(value)}</strong><p>{note}</p></article>)}
      </section>

      <section className="ta-activity ta-panel" aria-label="Today's scan activity">
        <div><span className="ta-eyebrow">DAILY SIGNAL</span><h3>Today's scan activity</h3><p>{data.summary.today ? `${count(data.summary.today)} scans across the working day` : 'Your daily activity will appear after a sync.'}</p></div>
        <div className="ta-activity__chart" role="img" aria-label={`Hourly attendance activity. ${data.summary.today} scans today.`}>
          <div className="ta-bars">{data.summary.hourly.map((value, hour) => <div key={hour} title={`${String(hour).padStart(2, '0')}:00 · ${count(value)} scans`}><i style={{ height: `${Math.max(3, value / maxHour * 100)}%` }} className={value ? 'has-scans' : ''} /></div>)}</div>
          <div className="ta-axis"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>
        </div>
      </section>

      <section className="ta-records ta-panel" aria-label="Attendance records">
        <header className="ta-records__heading"><div><span className="ta-eyebrow">ATTENDANCE LEDGER</span><h3>Scan history <span>{count(data.total)}</span></h3></div>
          <button className="ta-button" disabled={busy || fetching || !data.total} onClick={() => void exportRecords()}><ArrowDownToLine size={15} />Export CSV</button></header>
        <div className="ta-records__filters"><div className="ta-segments" role="group" aria-label="Attendance date range">
          {([['today', 'Today'], ['week', 'Last 7 days'], ['all', 'All records'], ['custom', 'Date range']] as const).map(([value, label]) => <button key={value} aria-pressed={range === value} onClick={() => { setRange(value); setOffset(0) }}>{label}</button>)}</div>
          <label className="ta-search"><Search size={15} /><input aria-label="Search employee name, ID or UID" placeholder="Search employee name, ID or UID" value={search} onChange={event => setSearch(event.target.value)} /></label>
        </div>
        {range === 'custom' && <div className="ta-dates"><label>From<input type="date" value={from} onChange={event => { setFrom(event.target.value); setOffset(0) }} /></label><ArrowRight size={15} /><label>To<input type="date" value={to} onChange={event => { setTo(event.target.value); setOffset(0) }} /></label></div>}
        <div className="ta-table-scroll" aria-busy={fetching}><table><thead><tr><th>EMPLOYEE</th><th>SCAN TIME</th><th>VERIFICATION</th><th>PUNCH CODE</th><th>TERMINAL</th></tr></thead>
          <tbody>{data.records.map(row => <tr key={row.id}><td><div className="ta-person"><span><Fingerprint size={17} /></span><div><strong>{row.employeeName || (row.userId?`Unmatched ID ${row.userId}`:'Unassigned device ID')}</strong><small>Device user ID {row.userId||'not provided'} · Terminal UID {row.uid||'not provided'}</small></div></div></td>
            <td><strong className="ta-scan-clock">{row.scannedAt.slice(11,19)}</strong><small>{scanDay(row.scannedAt)}</small></td>
            <td><span className="ta-verification">{row.status!==null?<Check size={12} />:null}{settings.driver==='hip'?(row.status===null?'Not provided':`Code ${row.status}`):verification(row.status)}</span></td><td><span className="ta-code">{row.punch!==null&&row.punch >= 0 ? String(row.punch).padStart(2, '0') : '—'}</span></td>
            <td><span className="ta-source"><Radio size={12} />{row.deviceIp}</span></td></tr>)}</tbody></table>
          {!data.records.length && <div className="ta-empty">{fetching ? <LoaderCircle size={30} className="ta-spin" /> : <Fingerprint size={40} strokeWidth={1} />}<h4>{fetching ? 'Loading attendance records…' : data.summary.total ? 'No scans match this view' : 'Your attendance history starts here'}</h4><p>{data.summary.total ? 'Try another date range or employee ID.' : 'Connect the terminal and sync records to bring your working day into focus.'}</p></div>}
        </div>
        <footer className="ta-records__footer"><span>{data.total ? `${count(offset + 1)}–${count(Math.min(offset + 100, data.total))} of ${count(data.total)} records` : '0 records'}<i />Device clock · Bangkok</span>
          <div><button className="ta-icon-button" aria-label="Previous page" disabled={fetching || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 100))}><ChevronLeft size={17} /></button><button className="ta-icon-button" aria-label="Next page" disabled={fetching || offset + 100 >= data.total} onClick={() => setOffset(value => value + 100)}><ChevronRight size={17} /></button></div></footer>
      </section>
      <footer className="ta-footnote"><span><ShieldCheck size={13} />TCF attendance history · Original terminal data and desktop archives stay intact</span><span><Clock3 size={13} />{clock(state.lastSyncAt)}</span></footer>
    </main>
  </PageFrame>
}

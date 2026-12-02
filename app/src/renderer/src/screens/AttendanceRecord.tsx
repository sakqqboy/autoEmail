import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Clock3, RefreshCw, UserRound } from 'lucide-react'
import {
  attendancePeriods,
  overtimeDuration,
  attendanceClockOut,
  type AttendanceReviewDecision,
  type AttendanceDay,
  type AttendancePeriod,
  type AttendanceRecordSet
} from '@shared/attendance'
import type { AuthSession } from '@shared/auth'
import {saveAttendanceOvernight,reviewAttendanceScan} from '../state/assetApi'

const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
const PERIOD_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export function AttendanceRecord({ session }: { session: AuthSession | null }): React.JSX.Element {
  const fallbackPeriods = useMemo(() => attendancePeriods(36), [])
  const [periods, setPeriods] = useState<AttendancePeriod[]>(fallbackPeriods)
  const [period, setPeriod] = useState<AttendancePeriod>(fallbackPeriods[0]!)
  const [records, setRecords] = useState<AttendanceRecordSet | null>(null)
  const [employeeId, setEmployeeId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [saving,setSaving]=useState(false)
  const [saveError,setSaveError]=useState('')
  const loadedPeriod = useRef('')
  useEffect(() => {
    const timer = setInterval(() => setReload(value => value + 1), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let live = true
    void window.api.attendance.periods().then((result) => {
      if (live && result.ok && result.value.length) setPeriods(result.value)
    }).catch(() => undefined)
    return () => { live = false }
  }, [])

  useEffect(() => {
    let live = true
    const key = `${period.startDate}:${period.endDate}`
    if (loadedPeriod.current !== key) setLoading(true)
    loadedPeriod.current = key
    setError('')
    void window.api.attendance.records(period).then((result) => {
      if (!live) return
      if (!result.ok) {
        setRecords(null)
        setError(result.error.message)
        setLoading(false)
        return
      }
      setRecords(result.value)
      const own = result.value.employees.find((employee) =>
        employee.id === session?.user.id || employee.employeeCode === session?.user.employeeId)
      setEmployeeId((current) =>
        result.value.employees.some((employee) => employee.id === current)
          ? current
          : (own ?? result.value.employees[0])?.id ?? '')
      setLoading(false)
    }).catch(() => {
      if (!live) return
      setRecords(null)
      setError('Attendance records could not be loaded from the finger scanner.')
      setLoading(false)
    })
    return () => { live = false }
  }, [period, reload, session?.user.employeeId, session?.user.id])

  const employee = records?.employees.find((candidate) => candidate.id === employeeId) ?? null
  const days = useMemo(() => dateRange(period.startDate, period.endDate), [period])
  async function save(action:()=>ReturnType<typeof saveAttendanceOvernight>){
    if(saving)return
    setSaving(true);setSaveError('')
    try{const result=await action();if(!result.ok)setSaveError(result.error.message)}
    catch{setSaveError('The attendance choice could not be saved. Try again.')}
    finally{setSaving(false);setReload(value=>value+1)}
  }

  return <section className="attendance-record" aria-live="polite">
    <div className="attendance-record__filters">
      <label>
        <span><CalendarDays size={14} aria-hidden />Attendance period</span>
        <select value={period.key} onChange={(event) => {
          const selected = periods.find((candidate) => candidate.key === event.target.value)
          if (selected) setPeriod(selected)
        }}>
          {periods.map((candidate, index) => <option key={candidate.key} value={candidate.key}>
            {index === 0 ? 'Current · ' : ''}{periodLabel(candidate)}
          </option>)}
        </select>
      </label>
      <label>
        <span><UserRound size={14} aria-hidden />Employee</span>
        <select value={employeeId} disabled={loading || !records?.employees.length}
          onChange={(event) => setEmployeeId(event.target.value)}>
          {(records?.employees ?? []).map((candidate) => <option key={candidate.id} value={candidate.id}>
            {candidate.name}{candidate.employeeCode ? ` · ${candidate.employeeCode}` : ''}
          </option>)}
        </select>
      </label>
      <button type="button" className="attendance-record__refresh" disabled={loading}
        aria-label="Refresh attendance records" title="Refresh attendance records"
        onClick={() => setReload((value) => value + 1)}>
        <RefreshCw size={17} aria-hidden className={loading ? 'is-spinning' : ''} />
      </button>
    </div>

    {loading ? <div className="attendance-record__state">
      <RefreshCw size={25} aria-hidden className="is-spinning" />
      <p>Loading attendance records…</p>
    </div> : error ? <div className="attendance-record__state is-error" role="alert">
      <p>{error}</p>
      <button type="button" onClick={() => setReload((value) => value + 1)}>Try again</button>
    </div> : !employee ? <div className="attendance-record__state">
      <p>No attendance record is available for this period.</p>
    </div> : <>
      <header className="attendance-record__person">
        <div>
          <strong>{employee.name}</strong>
          <span>{[employee.employeeCode, employee.department, employee.team].filter(Boolean).join(' · ')}</span>
        </div>
        <span className="attendance-record__scope">
          {records!.employees.length > 1 ? `${records!.employees.length} people available within your access` : 'Your attendance'}
        </span>
      </header>
      {records?.source === 'finger-scan' && <p role="status">{employee.scanPolicy?'TCF · Work starts at 08:30; check-out from 17:30; OT from 18:00. Select Overnight OT on the workday to include next-day scans before 06:00. Unclear early scans stay pending review. At office resets at 00:00. Bangkok time; scan spans include breaks.':'Finger scan · First and last scan per day. Hours show the scan span; late arrivals and absences require a work schedule.'}{employee.sourceMessage ? ` ${employee.sourceMessage}` : ''}</p>}
      {saveError&&<p role="alert" className="is-error">{saveError}</p>}
      <div className="attendance-record__summary" aria-label="Attendance summary">
        <Summary label="Days worked" value={String(employee.summary.daysWorked)} />
        {records?.source !== 'finger-scan' && <><Summary label="Late arrivals" value={String(employee.summary.daysLate)} tone="late" />
        <Summary label="Absent" value={String(employee.summary.daysAbsent)} tone="absent" /></>}
        <Summary label={records?.source === 'finger-scan' ? 'Scan span' : 'Total hours'} value={hours(employee.summary.totalHours)} icon />
        {employee.scanPolicy&&<Summary label="OT" value={overtimeDuration(employee.summary.overtimeSeconds??0)} />}
      </div>
      <div className="attendance-record__table-wrap">
        <table className="attendance-record__table">
          <thead><tr><th>Date</th><th>{records?.source === 'finger-scan'&&!employee.scanPolicy ? 'First scan' : 'Clock in'}</th><th>{records?.source === 'finger-scan'&&!employee.scanPolicy ? 'Last scan' : 'Clock out'}</th><th>{records?.source === 'finger-scan' ? 'Scan span' : 'Hours'}</th>{employee.scanPolicy&&<><th>OT</th><th>Overnight OT</th></>}<th>Status / review</th></tr></thead>
          <tbody>{days.map((date) => <AttendanceRow key={`${employee.id}:${date}`} date={date} day={employee.daily[date]} raw={records?.source === 'finger-scan'&&!employee.scanPolicy} policy={Boolean(employee.scanPolicy)}
            enabled={employee.overnightOptions?.[date]?.enabled??false} editable={Boolean(employee.canEditAttendance)&&!saving}
            onOvernight={enabled=>void save(()=>saveAttendanceOvernight({employeeId:employee.id,workDate:date,enabled,revision:employee.overnightOptions?.[date]?.revision??0}))}
            onReview={(scan,decision)=>void save(()=>reviewAttendanceScan({employeeId:employee.id,scannedAt:scan.scannedAt,revision:scan.revision,decision}))} />)}</tbody>
        </table>
      </div>
    </>}
  </section>
}

function Summary({ label, value, tone = '', icon = false }: { label: string; value: string; tone?: string; icon?: boolean }): React.JSX.Element {
  return <div className={`attendance-record__metric${tone ? ` is-${tone}` : ''}`}>
    <span>{icon && <Clock3 size={13} aria-hidden />}{label}</span><strong>{value}</strong>
  </div>
}

function AttendanceRow({ date, day, raw,policy,enabled,editable,onOvernight,onReview }: { date: string; day?: AttendanceDay; raw?: boolean;policy?:boolean;enabled:boolean;editable:boolean;onOvernight:(enabled:boolean)=>void;onReview:(scan:NonNullable<AttendanceDay['earlyScans']>[number],decision:AttendanceReviewDecision)=>void }): React.JSX.Element {
  const presentation = statusPresentation(day, raw)
  return <tr className={presentation.tone}>
    <td><strong>{DAY_FORMAT.format(new Date(`${date}T12:00:00`))}</strong></td>
    <td className="is-time">{clock(day?.clockIn)}</td>
    <td className="is-time">{attendanceClockOut(day)}</td>
    <td className="is-time">{day?.totalHours ? hours(day.totalHours) : '—'}</td>
    {policy&&<td className="is-time">{day?overtimeDuration(day.overtimeSeconds??0):'—'}</td>}
    {policy&&<td><input type="checkbox" aria-label={`Overnight OT ${date}`} checked={enabled} disabled={!editable} onChange={event=>onOvernight(event.target.checked)} /></td>}
    <td><span className="attendance-record__status">{presentation.label}</span>
      {!!day?.earlyScans?.length&&<details className="attendance-record__review"><summary>{day.earlyScans.length} early scan{day.earlyScans.length===1?'':'s'}</summary>
        {day.earlyScans.map(scan=><label key={scan.scannedAt}>
          <span>{new Date(scan.scannedAt).toLocaleTimeString('en-GB',{timeZone:'Asia/Bangkok',hour12:false})} · {scan.classification==='pending_review'?'Pending review':scan.classification==='clock_in'?'New-day clock-in':'Previous-day checkout'}</span>
          <select aria-label={`Review scan ${scan.scannedAt}`} value={scan.decision} disabled={!editable} onChange={event=>onReview(scan,event.target.value as AttendanceReviewDecision)}>
            <option value="auto">Automatic / pending</option><option value="clock_in">New-day clock-in</option><option value="previous_day_out">Previous-day checkout</option>
          </select>
        </label>)}
      </details>}
    </td>
  </tr>
}

function statusPresentation(day?: AttendanceDay, raw = false): { label: string; tone: string } {
  if (!day) return { label: 'No record', tone: 'is-none' }
  if(day.flags.pendingReview)return {label:'Pending review',tone:'is-warning'}
  if(day.flags.missingClockIn)return {label:'Missing clock in',tone:'is-warning'}
  if (day.flags.missingClockOut) return { label: raw ? 'Single scan' : 'Missing clock out', tone: 'is-warning' }
  if (day.leaveType) return { label: day.leaveType, tone: 'is-leave' }
  if (day.flags.isLate) return { label: 'Late', tone: 'is-late' }
  const labels: Record<string, [string, string]> = {
    checked_out:['Checked out','is-muted'],
    overnight_checkout:['Previous-day checkout','is-muted'],
    present: ['Present', 'is-present'], absent: ['Absent', 'is-absent'],
    leave: ['Leave', 'is-leave'], pending_leave: ['Leave pending', 'is-leave'],
    half_day: ['Half day', 'is-leave'], weekend: ['Weekend', 'is-muted'],
    weekend_worked: ['Weekend worked', 'is-present'], holiday: ['Holiday', 'is-holiday'],
    holiday_worked: ['Holiday worked', 'is-present'], future: ['Upcoming', 'is-muted']
  }
  const result = labels[day.status] ?? [titleCase(day.status), day.clockIn ? 'is-present' : 'is-none']
  return { label: result[0], tone: result[1] }
}

function periodLabel(period: AttendancePeriod): string {
  return `${PERIOD_FORMAT.format(new Date(`${period.startDate}T12:00:00`))} – ${PERIOD_FORMAT.format(new Date(`${period.endDate}T12:00:00`))}`
}

function clock(value: string | null | undefined): string {
  return value ? value.slice(0, 5) : '—'
}

function hours(value: number): string {
  const whole = Math.floor(value)
  const minutes = Math.round((value - whole) * 60)
  return minutes ? `${whole}h ${minutes}m` : `${whole}h`
}

function dateRange(start: string, end: string): string[] {
  const dates: string[] = []
  const cursor = new Date(`${start}T12:00:00`)
  const last = new Date(`${end}T12:00:00`)
  while (cursor <= last && dates.length < 40) {
    dates.push(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`)
    cursor.setDate(cursor.getDate() + 1)
  }
  return dates
}

function titleCase(value: string): string {
  return value.replaceAll('_', ' ').replace(/^./, (letter) => letter.toLocaleUpperCase())
}

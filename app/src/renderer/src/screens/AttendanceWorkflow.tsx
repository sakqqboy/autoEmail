import { useEffect, useMemo } from 'react'
import {
  ArrowRight,
  CalendarDays,
  Check,
  FileText,
  Loader2,
  RefreshCw,
  Sparkles,
  Users
} from 'lucide-react'
import { attendancePeriodForMonth } from '@shared/attendance'
import { employeeKey } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { useSession } from '@renderer/state/session'
import './AttendanceWorkflow.css'

export function AttendancePeriodScreen(): React.JSX.Element {
  const period = useSession((state) => state.attendancePeriod)
  const periods = useSession((state) => state.attendancePeriods)
  const loading = useSession((state) => state.periodsLoading)
  const busy = useSession((state) => state.busy)
  const error = useSession((state) => state.error)
  const loadPeriods = useSession((state) => state.loadAttendancePeriods)
  const selectPeriod = useSession((state) => state.selectAttendancePeriod)
  const continueToEmployees = useSession((state) => state.continueFromAttendancePeriod)
  const dismissError = useSession((state) => state.dismissError)

  useEffect(() => { void loadPeriods() }, [loadPeriods])

  const setMonth = (key: string): void => {
    const [year, month] = key.split('-').map(Number)
    if (year && month) selectPeriod(attendancePeriodForMonth(year, month - 1))
  }

  return <AppShell title="Select Attendance Period" subtitle="Step 1 · The reporting window ends on the 20th">
    {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} /> : null}
    <section className="aw-hero">
      <div className="aw-hero__halo"><CalendarDays size={34} strokeWidth={1.45} /></div>
      <div className="aw-hero__copy">
        <span className="aw-kicker">MONTHLY ATTENDANCE RUN</span>
        <h2>Choose the payroll window</h2>
        <p>The default is the completed cycle from the 21st of last month through the 20th of this month.</p>
      </div>
      <label className="aw-month">
        <span>Reporting month</span>
        <input type="month" value={period.key} onChange={(event) => setMonth(event.currentTarget.value)} />
      </label>
    </section>

    <section className="aw-period-card">
      <div><span>START DATE</span><strong>{formatDate(period.startDate)}</strong></div>
      <div className="aw-period-card__line"><i /><span>31-day reporting cycle</span><i /></div>
      <div><span>END DATE</span><strong>{formatDate(period.endDate)}</strong></div>
    </section>

    <div className="aw-history">
      <span>{loading ? 'Loading available periods…' : `${periods.length} reporting periods available from the system`}</span>
      <Button variant="primary" attention attentionMessage="Click here" icon={<Users size={16} />} disabled={busy !== null}
        onClick={() => void continueToEmployees()}>
        {busy === 'employee-list' ? 'Loading employees…' : 'Load Employees'}
      </Button>
    </div>
  </AppShell>
}

export function AttendanceEmployeesScreen(): React.JSX.Element {
  const attendance = useSession((state) => state.attendanceRecords)
  const employees = useSession((state) => state.directoryEmployees)
  const selected = useSession((state) => state.employeeImport?.employees ?? [])
  const issues = useSession((state) => state.employeeImport?.issues ?? [])
  const busy = useSession((state) => state.busy)
  const error = useSession((state) => state.error)
  const period = useSession((state) => state.attendancePeriod)
  const setSelected = useSession((state) => state.setDirectoryEmployeeSelected)
  const setAll = useSession((state) => state.setAllDirectoryEmployeesSelected)
  const refresh = useSession((state) => state.continueFromAttendancePeriod)
  const goTo = useSession((state) => state.goTo)
  const dismissError = useSession((state) => state.dismissError)
  const selectedKeys = useMemo(() => new Set(selected.map(employeeKey)), [selected])

  return <AppShell title="Choose Employees" subtitle={`${formatShort(period.startDate)} – ${formatShort(period.endDate)}`}>
    {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} /> : null}
    {attendance?.message && <p role="status">Finger scan: {attendance.message}</p>}
    <div className="aw-toolbar">
      <div><span className="aw-selected"><strong>{selected.length}</strong> employees selected</span><span className="aw-muted"> of {employees.length} available</span></div>
      <div className="aw-toolbar__actions">
        {issues.length ? <details className="aw-errors"><summary>{issues.length} directory issues</summary><div>{issues.slice(0, 8).map((issue, index) => <p key={`${issue.sourceRow}-${index}`}>{issue.message}</p>)}</div></details> : null}
        <button type="button" onClick={() => setAll(true)} disabled={selected.length === employees.length}>Select all</button>
        <button type="button" onClick={() => setAll(false)} disabled={!selected.length}>Clear</button>
        <button type="button" onClick={() => void refresh()} disabled={busy !== null}><RefreshCw size={13} />Refresh</button>
      </div>
    </div>
    <section className="aw-table-card">
      <div className="aw-table-scroll"><table className="aw-table"><thead><tr><th>Send</th><th>Department</th><th>Team</th><th>Position</th><th>Employee</th><th>Email</th></tr></thead>
        <tbody>{employees.map((employee) => {
          const key = employeeKey(employee)
          const checked = selectedKeys.has(key)
          return <tr key={key} className={checked ? '' : 'is-off'}>
            <td><input type="checkbox" checked={checked} aria-label={`Send to ${employee.fullName}`} onChange={(event) => setSelected(key, event.currentTarget.checked)} /></td>
            <td>{employee.department}</td><td>{employee.team}</td><td>{employee.position}</td>
            <td><strong>{employee.fullName}</strong><small>{employee.employeeId}</small></td><td className="mono">{employee.email}</td>
          </tr>
        })}</tbody></table></div>
    </section>
    <div className="aw-footer"><span>Your selection is remembered as next month&rsquo;s default on this computer.</span>
      <Button variant="primary" attention attentionMessage="Check the information, then click here" iconTrailing icon={<ArrowRight size={16} />} disabled={!selected.length} onClick={() => goTo('match')}>Continue to PDF Generation</Button>
    </div>
  </AppShell>
}

export function AttendancePdfScreen(): React.JSX.Element {
  const match = useSession((state) => state.matchResult)
  const selected = useSession((state) => state.employeeImport?.employees ?? [])
  const period = useSession((state) => state.attendancePeriod)
  const busy = useSession((state) => state.busy)
  const error = useSession((state) => state.error)
  const generate = useSession((state) => state.generateAttendancePdfs)
  const goTo = useSession((state) => state.goTo)
  const dismissError = useSession((state) => state.dismissError)

  if (!match) return <AppShell title="Generate Attendance PDFs" subtitle={`${selected.length} employees · ${formatShort(period.startDate)} – ${formatShort(period.endDate)}`}>
    {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} /> : null}
    <section className="aw-generate">
      <span className="aw-generate__icon">{busy === 'match' ? <Loader2 className="spin" size={38} /> : <FileText size={38} />}</span>
      <span className="aw-kicker">PERSONALISED ATTACHMENTS</span>
      <h2>{busy === 'match' ? 'Creating secure PDF files…' : 'Ready to create the attendance reports'}</h2>
      <p>TCF Connect will create one PDF from each selected employee&rsquo;s attendance record. No email is sent in this step.</p>
      <div className="aw-generate__facts"><span><Users size={15} />{selected.length} recipients</span><span><CalendarDays size={15} />{formatShort(period.startDate)} – {formatShort(period.endDate)}</span></div>
      <Button variant="primary" attention attentionMessage="Check the information, then click here" icon={<Sparkles size={16} />} disabled={busy !== null} onClick={() => void generate()}>
        {busy === 'match' ? 'Generating PDFs…' : `Generate ${selected.length} PDFs`}
      </Button>
    </section>
  </AppShell>

  const ready = match.rows.filter((row) => row.status === 'READY')
  return <AppShell title="PDF Files Ready" subtitle={`${ready.length} attachments created`} actions={<Button size="sm" icon={<RefreshCw size={14} />} onClick={() => void generate()} disabled={busy !== null}>Regenerate</Button>}>
    {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} /> : null}
    <div className="aw-ready"><span><Check size={19} /></span><div><strong>Generation complete</strong><small>{ready.length} of {selected.length} employee reports are ready to attach.</small></div></div>
    <section className="aw-files"><div className="aw-files__head"><span>Employee</span><span>Generated attachment</span><span>Status</span></div>
      {match.rows.map((row) => <div className="aw-file" key={employeeKey(row.employee)}><div><strong>{row.employee.fullName}</strong><small>{row.employee.employeeId} · {row.employee.email}</small></div><span className="mono">{row.pdf?.fileName ?? 'No file created'}</span><b className={row.status === 'READY' ? '' : 'is-error'}>{row.status === 'READY' ? 'READY' : 'FAILED'}</b></div>)}
    </section>
    <div className="aw-footer"><span>Review every recipient and attachment before sending.</span><Button variant="primary" attention attentionMessage="Check the information, then click here" iconTrailing icon={<ArrowRight size={16} />} disabled={!ready.length} onClick={() => goTo('review')}>Continue to Email Summary</Button></div>
  </AppShell>
}

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`)
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'long', year: 'numeric' }).format(date)
}

function formatShort(value: string): string {
  const date = new Date(`${value}T00:00:00`)
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(date)
}

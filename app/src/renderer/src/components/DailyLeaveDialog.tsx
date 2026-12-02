import { useEffect, useRef, useState } from 'react'
import { CalendarDays, CheckCircle2, Clock3, RefreshCw, X } from 'lucide-react'
import type { DailyLeaves, DailyLeaveRequest } from '@shared/dailyLeaves'
import * as api from '@renderer/state/assetApi'
import { EmployeePhoto } from './EmployeePhoto'
import './DailyLeaveDialog.css'

const displayDate = (value: string): string => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok'
}).format(new Date(`${value}T00:00:00+07:00`))

export function DailyLeaveDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<DailyLeaves | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setData(null)
    void api.dailyLeaves().then((result) => {
      if (!active) return
      if (result.ok) setData(result.value)
      else setError(result.error.detail || result.error.message)
    }).catch(() => {
      if (active) setError('Leave details could not be loaded. Please try again.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [revision])
  return <dialog ref={dialog} className="home-dialog daily-leave-dialog" aria-labelledby="daily-leave-title"
    onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) {
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
    } }}>
    <header className="home-dialog__head">
      <div><span className="daily-leave-dialog__eyebrow">TCG Workspace</span><h2 id="daily-leave-title">Leave today</h2></div>
      <button type="button" aria-label="Close leave details" onClick={onClose}><X size={20} /></button>
    </header>
    <div className="daily-leave-dialog__toolbar">
      <span><CalendarDays size={16} />{data ? displayDate(data.date) : 'Today'}</span>
      <button type="button" disabled={loading} onClick={() => setRevision((value) => value + 1)}>
        <RefreshCw size={14} />{loading ? 'Loading…' : 'Refresh'}
      </button>
    </div>
    <div aria-live="polite" aria-busy={loading}>
      {loading && <p className="daily-leave-dialog__state">Loading leave details from TCG Workspace…</p>}
      {error && <p className="daily-leave-dialog__state" role="alert">{error}</p>}
      {data && <>
        <LeaveSection kind="approved" rows={data.approved} />
        <LeaveSection kind="pending" rows={data.pending} />
        <p className="daily-leave-dialog__note">Requests covering today. Pending requests are not included in the Home leave count.</p>
        <p className="daily-leave-dialog__note">Leave reasons are not shared by the TCG Workspace attendance summary.</p>
      </>}
    </div>
  </dialog>
}

function LeaveSection({ kind, rows }: { kind: 'approved' | 'pending'; rows: DailyLeaveRequest[] }): React.JSX.Element {
  const approved = kind === 'approved'
  return <section className={`daily-leave-section is-${kind}`} aria-labelledby={`daily-leave-${kind}`}>
    <h3 id={`daily-leave-${kind}`}>{approved ? <CheckCircle2 size={19} /> : <Clock3 size={19} />}
      {approved ? 'Approved' : 'Pending approval'}<span>{rows.length}</span>
    </h3>
    {rows.length ? <ul>{rows.map((row) => <li key={row.id}>
      <div className="daily-leave-person">
        <span className="daily-leave-person__photo"><EmployeePhoto id={row.employeeId} fallback={row.name.trim().slice(0, 1)} /></span>
        <div><strong>{row.name}{row.nickname ? ` (${row.nickname})` : ''}</strong><small>{row.leaveType}</small></div>
        <span className="daily-leave-person__days">{row.days === null ? 'Days unavailable' : `${row.days} ${row.days === 1 ? 'day' : 'days'}`}</span>
      </div>
      <dl>
        <div><dt>Leave dates</dt><dd>{displayDate(row.startDate)}{row.startDate !== row.endDate ? ` – ${displayDate(row.endDate)}` : ''}</dd></div>
        {!approved && row.waitingOn && <div><dt>Waiting for</dt><dd>{row.waitingOn}</dd></div>}
        {!approved && row.approvedSteps !== null && row.totalSteps !== null && row.totalSteps > 0 &&
          <div><dt>Approval progress</dt><dd>{row.approvedSteps} of {row.totalSteps} steps</dd></div>}
      </dl>
    </li>)}</ul> : <p className="daily-leave-section__empty">{approved ? 'No approved leave for today.' : 'No leave requests awaiting approval for today.'}</p>}
  </section>
}

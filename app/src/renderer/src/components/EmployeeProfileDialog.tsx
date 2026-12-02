import { EmployeePhoto } from '@renderer/components/EmployeePhoto'
import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw, UserRound, X } from 'lucide-react'
import {attendanceClockOut,overtimeDuration,type AttendanceDay,type AttendanceEmployee} from '@shared/attendance'
import type { EmployeeLeaveBalance, EmployeeLeaveRecord, EmployeeProfileSubject } from '@shared/employeeProfile'
import './EmployeeProfileDialog.css'

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })
const MONTH_FORMAT = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' })
const NUMBER_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })

function currentMonth(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function shiftMonth(value: string, offset: number): string {
  const [year, month] = value.split('-').map(Number)
  const next = new Date(year!, month! - 1 + offset, 1)
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
}

function daysInMonth(value: string): string[] {
  const [year, month] = value.split('-').map(Number)
  const length = new Date(year!, month!, 0).getDate()
  return Array.from({ length }, (_, index) => `${value}-${String(index + 1).padStart(2, '0')}`)
}

function status(day: AttendanceDay | undefined): { label: string; tone: string } {
  if (!day) return { label: 'No record', tone: 'muted' }
  if(day.flags.pendingReview)return {label:'Pending review',tone:'warning'}
  if(day.status==='overnight_checkout')return {label:'Previous-day checkout',tone:'muted'}
  if(day.flags.missingClockIn)return {label:'Missing clock in',tone:'warning'}
  if(day.status==='checked_out')return {label:`Checked out${day.overtimeSeconds?` · OT ${overtimeDuration(day.overtimeSeconds)}`:''}`,tone:'muted'}
  if (day.leaveType) return { label: day.leaveType, tone: 'leave' }
  if (day.flags.missingClockOut) return { label: 'Missing clock out', tone: 'warning' }
  if (day.status === 'pending_leave') return { label: 'Leave pending', tone: 'warning' }
  if (day.status === 'leave' || day.status === 'half_day') return { label: day.status === 'half_day' ? 'Half day' : 'Leave', tone: 'leave' }
  if (day.status === 'absent') return { label: 'Absent', tone: 'absent' }
  if (day.flags.isLate) return { label: 'Late', tone: 'warning' }
  if (day.status === 'present' || day.status === 'weekend_worked' || day.status === 'holiday_worked') return { label: 'Present', tone: 'present' }
  if (day.status === 'weekend' || day.status === 'holiday' || day.status === 'future') return { label: day.status.replaceAll('_', ' '), tone: 'muted' }
  return { label: day.status.replaceAll('_', ' '), tone: day.clockIn ? 'present' : 'muted' }
}

function amount(value: number | null): string {
  return value === null ? '—' : NUMBER_FORMAT.format(value)
}

export function EmployeeProfileDialog({ subject, onClose, section }: {
  subject: EmployeeProfileSubject
  onClose: () => void
  section?: 'attendance' | 'leave'
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [month, setMonth] = useState(currentMonth)
  const [leave, setLeave] = useState<EmployeeLeaveBalance[] | null>(null)
  const [leaveError, setLeaveError] = useState('')
  const [selectedLeave, setSelectedLeave] = useState<EmployeeLeaveBalance | null>(null)
  const [records, setRecords] = useState<EmployeeLeaveRecord[] | null>(null)
  const [recordsError, setRecordsError] = useState('')
  const [attendance, setAttendance] = useState<AttendanceEmployee | null>(null)
  const [attendanceLoading, setAttendanceLoading] = useState(true)
  const [attendanceError, setAttendanceError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const showLeave = section !== 'attendance'
  const showAttendance = section !== 'leave'
  const showLeaveRecords = showLeave && (section === 'leave' || selectedLeave !== null)

  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])

  useEffect(() => {
    if (!showLeave) return
    let active = true
    setLeave(null)
    setLeaveError('')
    void window.api.profile.leaveBalance(subject.id).then((result) => {
      if (!active) return
      if (result.ok) setLeave(result.value)
      else { setLeave([]); setLeaveError(result.error.detail || result.error.message) }
    }).catch(() => {
      if (active) { setLeave([]); setLeaveError('Leave balances could not be loaded from TCG Workspace.') }
    })
    return () => { active = false }
  }, [showLeave, subject.id, refresh])

  useEffect(() => {
    if (!showAttendance) return
    let active = true
    setAttendanceLoading(true)
    setAttendanceError('')
    setAttendance(null)
    void window.api.profile.attendanceMonth(subject.id, month).then((result) => {
      if (!active) return
      if (result.ok) setAttendance(result.value)
      else setAttendanceError(result.error.detail || result.error.message)
      setAttendanceLoading(false)
    }).catch(() => {
      if (active) { setAttendanceError('Attendance could not be loaded from the finger scanner.'); setAttendanceLoading(false) }
    })
    return () => { active = false }
  }, [showAttendance, subject.id, month, refresh])

  useEffect(() => {
    if (!showLeaveRecords) return
    let active = true
    setRecords(null); setRecordsError('')
    void window.api.profile.leaveRecords(subject.id).then((result) => {
      if (!active) return
      if (result.ok) setRecords(result.value)
      else { setRecords([]); setRecordsError(result.error.detail || result.error.message) }
    }).catch(() => { if (active) { setRecords([]); setRecordsError('Leave records could not be loaded from TCG Workspace.') } })
    return () => { active = false }
  }, [showLeaveRecords, subject.id, refresh])
  const visibleRecords = selectedLeave
    ? records?.filter((item) => [selectedLeave.code, selectedLeave.name].some((key) => key.trim().toLowerCase() === item.type.trim().toLowerCase())) ?? []
    : records ?? []

  const fields = [
    ['Employee ID', subject.employeeCode], ['Nickname', subject.nickname], ['Email', subject.email],
    ['Position', subject.position], ['Department', subject.department],
    ['Team', subject.team], ['Employment', subject.employmentStatus], ['Manager', subject.manager]
  ].filter((entry): entry is [string, string] => Boolean(entry[1]))
  const days = daysInMonth(month)

  return <dialog ref={dialog} className="employee-profile-dialog" aria-labelledby="employee-profile-title"
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="employee-profile-dialog__surface">
      <header className="employee-profile-dialog__head">
        <div className="employee-profile-dialog__avatar" aria-hidden><EmployeePhoto id={subject.id} fallback={<UserRound size={30} />} /></div>
        <div><span>{section === 'attendance' ? 'MY ATTENDANCE' : section === 'leave' ? 'MY LEAVE' : 'EMPLOYEE PROFILE'}</span><h2 id="employee-profile-title">{subject.name}</h2>
          <p>{[subject.position, subject.department].filter(Boolean).join(' · ') || 'TCG Workspace'}</p></div>
        <button type="button" className="employee-profile-dialog__close" aria-label="Close profile" onClick={onClose}><X size={20} /></button>
      </header>

      <div className="employee-profile-dialog__body">
        {!section && <section className="employee-profile-dialog__section" aria-labelledby="employee-profile-basic">
          <h3 id="employee-profile-basic">Basic information</h3>
          <div className="employee-profile-dialog__facts">{fields.map(([label, value]) =>
            <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
        </section>}

        {showLeave && <section className="employee-profile-dialog__section" aria-labelledby="employee-profile-leave">
          <div className="employee-profile-dialog__section-head"><div><h3 id="employee-profile-leave">Current leave balance</h3>
            <p>Live balance from TCG Workspace · days</p></div>
            <button type="button" aria-label="Refresh profile data" title="Refresh profile data" onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={16} /></button>
          </div>
          {leave === null ? <p className="employee-profile-dialog__state">Loading leave balances…</p>
            : leaveError ? <p className="employee-profile-dialog__state is-error" role="alert">{leaveError}</p>
              : leave.length === 0 ? <p className="employee-profile-dialog__state">No leave balance is available for this employee.</p>
                : <div className="employee-profile-dialog__balances">{leave.map((item, index) => <button type="button" key={item.code}
                  style={{ '--leave-hue': (index * 137.5 + 195) % 360 } as React.CSSProperties}
                  aria-pressed={selectedLeave?.code === item.code} aria-label={`View ${item.name} details`}
                  onClick={() => setSelectedLeave(item)}>
                  <span>{item.name}</span><strong>{amount(item.remaining)} <small>remaining</small></strong>
                  <p>{amount(item.used)} used · {amount(item.quota)} allowance</p>
                <span className="employee-profile-dialog__leave-link">View leave details →</span>
                </button>)}</div>}
          {showLeaveRecords ? <section className="employee-profile-dialog__leave-details" aria-label={selectedLeave ? `${selectedLeave.name} details` : 'Leave records'}>
            <div className="employee-profile-dialog__section-head"><h3>{selectedLeave ? `${selectedLeave.name} · Leave records` : 'Leave records'}</h3>
              {selectedLeave && <button type="button" aria-label={section === 'leave' ? 'Clear leave type filter' : 'Close leave details'} onClick={() => setSelectedLeave(null)}><X size={16} /></button>}</div>
            {recordsError ? <p role="alert" className="employee-profile-dialog__state is-error">{recordsError}</p>
              : records === null ? <p className="employee-profile-dialog__state">Loading leave records…</p>
                : visibleRecords.length === 0 ? <p className="employee-profile-dialog__state">{selectedLeave ? 'No leave records for this type.' : 'No leave records available.'}</p>
                  : <div className="employee-profile-dialog__table-wrap"><table><thead><tr>{!selectedLeave && <th>Type</th>}<th>Start date</th><th>End date</th><th>Days</th><th>Reason</th><th>Status</th></tr></thead>
                    <tbody>{visibleRecords.map((item) => <tr key={item.id}>{!selectedLeave && <td>{item.type || '—'}</td>}<td>{item.startDate || '—'}</td><td>{item.endDate || '—'}</td>
                      <td>{amount(item.days)}</td><td className="employee-profile-dialog__reason">{item.reason || 'Not specified'}</td><td>{item.status || '—'}</td></tr>)}</tbody></table></div>}
          </section> : null}
        </section>}

        {showAttendance && <section className="employee-profile-dialog__section" aria-labelledby="employee-profile-attendance">
          <div className="employee-profile-dialog__section-head"><div><h3 id="employee-profile-attendance">Attendance</h3>
            <p>First and last scan from the finger scanner · hours show the scan span</p></div>
            <div className="employee-profile-dialog__month">
              <button type="button" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={17} /></button>
              <label><CalendarDays size={15} aria-hidden /><input type="month" aria-label="Attendance month" value={month} max={currentMonth()}
                onChange={(event) => { if (/^\d{4}-\d{2}$/.test(event.target.value)) setMonth(event.target.value) }} /></label>
              <button type="button" aria-label="Next month" disabled={month >= currentMonth()} onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={17} /></button>
            </div>
          </div>
          <p className="employee-profile-dialog__period">{MONTH_FORMAT.format(new Date(`${month}-01T12:00:00`))}
            {attendance ? ` · ${attendance.summary.daysWorked} days with scans` : ''}</p>
          {attendance?.sourceMessage && <p className="employee-profile-dialog__state" role="status">{attendance.sourceMessage}</p>}
          {attendanceLoading ? <p className="employee-profile-dialog__state">Loading attendance…</p>
            : attendanceError ? <p className="employee-profile-dialog__state is-error" role="alert">{attendanceError}</p>
              : !attendance ? <p className="employee-profile-dialog__state">No attendance is available for this employee and month with your current access.</p>
                : <div className="employee-profile-dialog__table-wrap"><table>
                  <thead><tr><th>Date</th><th>First scan</th><th>Last scan</th><th>Scan span</th><th>Status</th></tr></thead>
                  <tbody>{days.map((date) => {
                    const day = attendance.daily[date]
                    const presentation = attendance.source === 'finger-scan' && !attendance.scanPolicy && day?.flags.missingClockOut ? { label: 'Single scan', tone: 'warning' } : status(day)
                    return <tr key={date}><td>{DATE_FORMAT.format(new Date(`${date}T12:00:00`))}</td>
                      <td>{day?.clockIn?.slice(0, 5) ?? '—'}</td><td>{attendanceClockOut(day)}</td>
                      <td>{day?.totalHours ? `${NUMBER_FORMAT.format(day.totalHours)}h` : '—'}</td>
                      <td><span className={`employee-profile-dialog__status is-${presentation.tone}`}>{presentation.label}</span></td></tr>
                  })}</tbody>
                </table></div>}
        </section>}
      </div>
    </div>
  </dialog>
}

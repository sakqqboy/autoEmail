import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow } from 'electron'
import type {
  AttendanceDay,
  AttendancePdfBatch,
  AttendancePdfEmployee,
  AttendancePeriod
} from '../../shared/attendance'
import {attendanceClockOut,overtimeDuration} from '../../shared/attendance'
import { employeeKey } from '../../shared/types'

/** Generates one immutable attachment per selected employee in a fresh folder. */
export async function generateAttendancePdfBatch(
  period: AttendancePeriod,
  rows: readonly AttendancePdfEmployee[]
): Promise<AttendancePdfBatch> {
  if (rows.length === 0) throw new Error('Select at least one employee before generating PDFs.')

  const folder = await mkdtemp(join(tmpdir(), 'tcf-attendance-'))
  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })

  try {
    const files: AttendancePdfBatch['files'] = []
    for (const [index, row] of rows.entries()) {
      const fileName = attendancePdfFileName(row, period, index)
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(attendancePdfHtml(row, period))}`)
      const bytes = await window.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.35, bottom: 0.35, left: 0.35, right: 0.35 }
      })
      await writeFile(join(folder, fileName), bytes)
      files.push({ employeeKey: employeeKey(row.employee), fileName, size: bytes.byteLength })
    }
    return { folder, files }
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
}

export function attendancePdfFileName(
  row: AttendancePdfEmployee,
  period: AttendancePeriod,
  index = 0
): string {
  const code = safeFilePart(row.employee.employeeId || `employee-${index + 1}`)
  const name = safeFilePart(row.employee.fullName).slice(0, 56)
  return `${code}_${name}_${period.startDate}_${period.endDate}.pdf`
}

export function attendancePdfHtml(
  row: AttendancePdfEmployee,
  period: AttendancePeriod
): string {
  const days = Object.values(row.attendance.daily).sort((left, right) => left.date.localeCompare(right.date))
  const summary = row.attendance.summary
  const raw = row.attendance.source === 'finger-scan'
  const policy=Boolean(row.attendance.scanPolicy)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
  :root { --navy:#071b30; --navy-2:#102c49; --gold:#c8a02c; --gold-light:#e7ca79; --silver:#cbd6e2; --white:#ffffff; --muted:#61758b; --line:#dbe3eb; --pale:#f4f7fa; --danger:#b5483f; }
  * { box-sizing:border-box; }
  body { margin:0; color:var(--navy); font-family:"Segoe UI",Tahoma,sans-serif; font-size:10px; }
  .mast { padding:22px 26px 19px; color:var(--white); background:linear-gradient(130deg,var(--navy),var(--navy-2)); border-bottom:3px solid var(--gold); }
  .eyebrow { color:var(--gold-light); font-size:8px; letter-spacing:.2em; text-transform:uppercase; }
  h1 { margin:6px 0 2px; font-size:22px; font-weight:600; letter-spacing:.01em; }
  .period { color:var(--silver); font-size:10px; }
  .identity { display:grid; grid-template-columns:1fr 1fr; gap:6px 28px; padding:17px 26px; border-bottom:1px solid var(--line); }
  .field { display:flex; gap:8px; }
  .label { min-width:78px; color:var(--muted); text-transform:uppercase; letter-spacing:.08em; font-size:8px; }
  .value { font-weight:600; }
  .stats { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin:15px 26px; }
  .stat { padding:10px 12px; border:1px solid var(--line); border-top:2px solid var(--gold); background:var(--pale); }
  .stat b { display:block; margin-top:3px; font-size:17px; font-weight:600; }
  table { width:calc(100% - 52px); margin:0 26px 18px; border-collapse:collapse; }
  th { padding:7px 6px; color:var(--white); background:var(--navy-2); text-align:left; font-size:8px; letter-spacing:.06em; text-transform:uppercase; }
  td { padding:6px; border-bottom:1px solid var(--line); vertical-align:top; }
  tbody tr:nth-child(even) { background:var(--pale); }
  .flag { color:var(--danger); font-weight:600; }
  .empty { padding:24px 6px; color:var(--muted); text-align:center; }
  footer { margin:0 26px; padding-top:9px; border-top:1px solid var(--line); color:var(--muted); font-size:8px; display:flex; justify-content:space-between; }
</style></head><body>
  <header class="mast"><div class="eyebrow">Tokyo Consulting Firm · Thailand</div><h1>Attendance Record</h1><div class="period">${escapeHtml(displayDate(period.startDate))} – ${escapeHtml(displayDate(period.endDate))}</div></header>
  <section class="identity">
    <div class="field"><span class="label">Employee</span><span class="value">${escapeHtml(row.employee.fullName)}</span></div>
    <div class="field"><span class="label">Employee ID</span><span class="value">${escapeHtml(row.employee.employeeId)}</span></div>
    <div class="field"><span class="label">Department</span><span class="value">${escapeHtml(row.attendance.department ?? '—')}</span></div>
    <div class="field"><span class="label">Team</span><span class="value">${escapeHtml(row.attendance.team ?? '—')}</span></div>
  </section>
  <section class="stats">
    ${raw ? stat('Days with scans', summary.daysWorked) + stat('Scan span (hours)', summary.totalHours.toFixed(2))
      : stat('Days worked', summary.daysWorked) + stat('Days late', summary.daysLate) + stat('Days absent', summary.daysAbsent) + stat('Total hours', summary.totalHours.toFixed(2))}
    ${policy?stat('OT',overtimeDuration(summary.overtimeSeconds??0)):''}
  </section>
  ${raw ? `<p style="margin:0 26px 14px">${policy?'TCF · Check-out scans from 17:30. OT from 18:00 to the latest check-out scan (Bangkok time). Scan spans include breaks.':'Finger scan · First and last scan per day. Scan spans do not deduct breaks. Late arrivals and absences require a work schedule.'}${row.attendance.sourceMessage ? ' ' + escapeHtml(row.attendance.sourceMessage) : ''}</p>` : ''}
  <table><thead><tr><th>Date</th><th>${raw&&!policy ? 'First scan' : 'Clock in'}</th><th>${raw&&!policy ? 'Last scan' : 'Clock out'}</th><th>${raw ? 'Scan span' : 'Hours'}</th>${policy?'<th>OT</th>':''}<th>Status / Leave</th><th>Flags</th></tr></thead>
  <tbody>${days.length ? days.map(day => dayRow(day, raw,policy)).join('') : `<tr><td class="empty" colspan="${policy?7:6}">No attendance entries were returned for this period.</td></tr>`}</tbody></table>
  <footer><span>Generated by TCF Connect · Attendance Mail Sender</span><span>${escapeHtml(row.employee.email)}</span></footer>
</body></html>`
}

function dayRow(day: AttendanceDay, raw = false,policy=false): string {
  const flags = [day.flags.pendingReview?'Pending review':'',day.overnight?'Overnight OT':'',day.flags.missingClockIn?'Missing clock-in':'',day.flags.isLate ? 'Late' : '', day.flags.isEarlyOut ? 'Early out' : '', day.flags.missingClockOut ? raw&&!policy ? 'Single scan' : 'Missing clock-out' : ''].filter(Boolean)
  const state = [day.status==='pending_review'?'Pending review':day.status==='overnight_checkout'?'Previous-day checkout':day.status, day.leaveType].filter(Boolean).join(' · ') || '—'
  return `<tr><td>${escapeHtml(displayDate(day.date))}</td><td>${escapeHtml(day.clockIn ?? '—')}</td><td>${escapeHtml(policy?attendanceClockOut(day):day.clockOut ?? '—')}</td><td>${day.totalHours.toFixed(2)}</td>${policy?`<td>${escapeHtml(overtimeDuration(day.overtimeSeconds??0))}</td>`:''}<td>${escapeHtml(state)}</td><td class="${flags.length ? 'flag' : ''}">${escapeHtml(flags.join(', ') || '—')}</td></tr>`
}

function stat(label: string, value: string | number): string {
  return `<div class="stat"><span class="label">${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b></div>`
}

function safeFilePart(value: string): string {
  return value.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, ' ') || 'employee'
}

function displayDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  if (!year || !month || !day) return value
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    .format(new Date(year, month - 1, day))
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]!)
}

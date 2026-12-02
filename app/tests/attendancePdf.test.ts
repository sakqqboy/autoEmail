import { describe, expect, it } from 'vitest'
import { attendancePdfFileName, attendancePdfHtml } from '../src/main/attendance/pdf'
import {overtimeDuration,type AttendancePdfEmployee} from '../src/shared/attendance'

const report: AttendancePdfEmployee = {
  employee: {
    sourceRow: 1,
    employeeId: 'TH5002',
    email: 'employee@example.com',
    fullName: 'Example <Employee>',
    firstName: 'Example',
    lastName: 'Employee'
  },
  attendance: {
    id: 'employee-1',
    employeeCode: 'TH5002',
    name: 'Example Employee',
    department: 'IT',
    team: 'Systems',
    summary: { daysWorked: 1, daysLate: 1, daysAbsent: 0, totalHours: 7.5 },
    daily: {
      '2026-08-21': {
        date: '2026-08-21',
        clockIn: '09:00',
        clockOut: '17:30',
        totalHours: 7.5,
        status: 'present',
        leaveType: null,
        flags: { isLate: true, isEarlyOut: false, missingClockOut: false }
      }
    }
  }
}

const period = { startDate: '2026-08-21', endDate: '2026-09-20', key: '2026-09' }

describe('attendance PDF generation', () => {
  it('shows the next-day checkout date, overnight option and pending review in exported rows',()=>{
    const copy=structuredClone(report);copy.attendance.source='finger-scan';copy.attendance.scanPolicy='tcf-1730-1800'
    Object.assign(copy.attendance.daily['2026-08-21']!,{clockOut:'05:00:00',clockOutDate:'2026-08-22',overnight:true,overtimeSeconds:39600})
    let html=attendancePdfHtml(copy,period)
    expect(html).toContain('05:00 (+1 day)');expect(html).toContain('Overnight OT');expect(html).toContain('11h')
    copy.attendance.daily['2026-08-21']!.flags.pendingReview=true
    html=attendancePdfHtml(copy,period);expect(html).toContain('Pending review')
  })
  it('shows the checkout rule and separate OT without changing the recorded checkout time',()=>{
    const copy=structuredClone(report)
    copy.attendance.source='finger-scan';copy.attendance.scanPolicy='tcf-1730-1800'
    copy.attendance.summary.overtimeSeconds=4500
    copy.attendance.daily['2026-08-21']!.clockOut='19:15'
    copy.attendance.daily['2026-08-21']!.overtimeSeconds=4500
    const html=attendancePdfHtml(copy,period)
    expect(html).toContain('17:30');expect(html).toContain('18:00');expect(html).toContain('19:15')
    expect(html).toContain('1h 15m');expect(html).toContain('<th>OT</th>');expect(html).not.toContain('<th>Last scan</th>')
    expect(overtimeDuration(1)).toBe('<1m');expect(overtimeDuration(3599)).toBe('59m');expect(overtimeDuration(3600)).toBe('1h')
  })
  it('uses a safe, period-specific attachment name', () => {
    expect(attendancePdfFileName(report, period)).toBe(
      'TH5002_Example -Employee-_2026-08-21_2026-09-20.pdf'
    )
  })

  it('renders the employee, attendance rows and flags without unsafe HTML', () => {
    const html = attendancePdfHtml(report, period)
    expect(html).toContain('Example &lt;Employee&gt;')
    expect(html).toContain('09:00')
    expect(html).toContain('Late')
    expect(html).toContain('21 Aug 2026')
    expect(html).not.toContain('Example <Employee>')
  })
  it('labels raw scanner spans and source outages without claiming calculated absence totals', () => {
    const raw = structuredClone(report)
    raw.attendance.source = 'finger-scan'
    raw.attendance.sourceMessage = 'IAPF could not be reached.'
    raw.attendance.daily['2026-08-21']!.flags = { isLate: false, isEarlyOut: false, missingClockOut: true }
    const html = attendancePdfHtml(raw, period)
    expect(html).toContain('Scan span (hours)')
    expect(html).toContain('Single scan')
    expect(html).toContain('IAPF could not be reached.')
    expect(html).not.toContain('Days absent')
    expect(html).not.toContain('Days late')
  })
})

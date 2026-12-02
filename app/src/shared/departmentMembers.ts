import type { PresenceStatus } from './presence'

export type MemberAttendanceStatus = 'at-office' | 'checked-out' | 'pending-review' | 'leave' | 'no-record'

export const MEMBER_ATTENDANCE_LABEL: Record<MemberAttendanceStatus, string> = {
  'at-office': 'At office', 'checked-out':'Checked out', 'pending-review':'Pending review', leave: 'Leave', 'no-record': 'No record'
}

export interface DepartmentMemberStatus {
  employeeId: string
  presenceStatus: PresenceStatus
  attendanceStatus: MemberAttendanceStatus | null
}

export interface DepartmentMemberStatuses {
  date: string
  updatedAt: string | null
  attendanceAvailable: boolean
  leaveAvailable?:boolean
  members: DepartmentMemberStatus[]
}

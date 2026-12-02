/** The fields shared on the TCG Workspace attendance wall, not private profile records. */
export interface DailyLeaveRequest {
  id: string
  employeeId: string
  name: string
  nickname: string | null
  leaveType: string
  startDate: string
  endDate: string
  days: number | null
  waitingOn: string | null
  approvedSteps: number | null
  totalSteps: number | null
}
export interface DailyLeaves {
  date: string
  updatedAt: string
  approved: DailyLeaveRequest[]
  pending: DailyLeaveRequest[]
}

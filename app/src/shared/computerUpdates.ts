export interface ComputerNotice {
  id: number
  employeeName: string
  emailAddress?: string
  readyAt?: string
  department: string
  status: string
  pickedBy: { id: number; displayName: string } | null
}
export interface ComputerUpdate {
  revision: string
  notify: boolean
  notifyPickup?: boolean
  requests: ComputerNotice[]
}
export function newComputerRequests(rows: ComputerNotice[], seen: Set<number> | null): ComputerNotice[] {
  return seen === null ? [] : rows.filter(row => row.status === 'REQUESTED' && !seen.has(row.id))
}
export function readyComputerRequests(rows: ComputerNotice[], seen: Set<number>): ComputerNotice[] {
  return rows.filter(row => row.status === 'READY' && !seen.has(row.id))
}
export function pickupMessage(row: ComputerNotice): string {
  return `The computer prepared for ${row.employeeName} (${row.emailAddress ?? 'email not available'}) is ready for pickup. Please collect it from the IT department.`
}
export interface DesktopBackgroundBridge {
  usesSystemNotifications: boolean
  notifyComputers(ids: number[]): Promise<void>
  notify(kind: import('./systemNotifications').SystemNoticeKind): Promise<void>
  onOpenComputers(listener: () => void): () => void
}

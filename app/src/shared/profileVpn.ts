import type { OfficeVpnResult } from './networkMonitor'

export interface ProfileVpnState {
  username: string
  connection: OfficeVpnResult
}

export const vpnStageText = {
  preparing: 'กำลังเตรียมการตั้งค่า TCF VPN',
  provisioning: 'กำลังรับค่าตั้งค่า VPN จาก TCF Connect',
  network: 'กำลังตรวจเครือข่ายและโปรไฟล์ VPN บนเครื่อง',
  machine: 'กำลังเตรียมค่า Windows หากมีหน้าต่างขอสิทธิ์ผู้ดูแลระบบ ให้ยืนยันเพื่อดำเนินการต่อ',
  profile: 'กำลังสร้างโปรไฟล์ TCF VPN ของผู้ใช้บน Windows',
  routes: 'กำลังตั้งค่าเส้นทางไปเครือข่ายสำนักงาน',
  credentials: 'กำลังบันทึกข้อมูลเชื่อมต่อ VPN ใน Windows',
  hello: 'กำลังรอให้คุณยืนยันตัวตนในหน้าต่าง Windows Security',
  dial: 'กำลังเชื่อมต่อกับเซิร์ฟเวอร์ TCF VPN',
  verifyRoute: 'กำลังตรวจผลการเชื่อมต่อและเส้นทางไปสำนักงาน'
} as const
export type VpnStage = keyof typeof vpnStageText
export type VpnProgress = { id: string; stage: VpnStage; startedAt: number }
export type ReportVpnStage = (stage: VpnStage) => void

export function vpnUsername(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Enter your VPN username.')
  const username = value.trim()
  if (!/^[\p{L}\p{N}_.@\\-]{1,256}$/u.test(username)) throw new Error('Enter a valid VPN username (up to 256 characters).')
  const parts = username.split('\\')
  if (parts.length > 2 || parts.length === 2 && (!parts[0] || parts[0].length > 15 || !parts[1]))
    throw new Error('Use username, email, or DOMAIN\\username (domain up to 15 characters).')
  return username
}

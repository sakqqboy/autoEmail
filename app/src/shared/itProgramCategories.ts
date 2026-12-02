import type { ModuleDefinition, ModuleId } from './departments'

/** Presentation only: callers must supply the programs allowed by current policy. */
export const IT_PROGRAM_CATEGORIES = [
  { id: 'network', name: 'Network & System', summary: 'Monitor connections and keep maintenance on schedule.',
    programs: ['network-monitor', 'configuration-reminders'], keywords: 'เครือข่าย ระบบ' },
  { id: 'email', name: 'Email & Documents', summary: 'Passwords, signatures and document delivery.',
    programs: ['reset-email-password', 'email-signature', 'document-mail-sender', 'new-employee-email', 'attendance-mail-sender'], keywords: 'อีเมล เอกสาร จดหมาย' },
  { id: 'support', name: 'IT Support & Equipment', summary: 'Resolve issues, prepare computers and manage assets.',
    programs: ['it-issue-report', 'new-employee-computers', 'pc-setup', 'asset-it', 'asset-accounting', 'asset-hr', 'asset-legal', 'asset-ma'], keywords: 'บริการ อุปกรณ์ แจ้งปัญหา คอมพิวเตอร์ ทรัพย์สิน' },
  { id: 'access', name: 'Program Permission', summary: 'Manage program access for each department.',
    programs: ['app-control'], keywords: 'สิทธิ์ สิทธิ โปรแกรม การเข้าถึง' },
  { id: 'people', name: 'People and Announcement', summary: 'Find employee information and share updates.',
    programs: ['employee-directory', 'announcement-it', 'time-attendance', 'announcement-accounting', 'announcement-audit', 'announcement-hr', 'announcement-legal', 'announcement-ma'], keywords: 'พนักงาน ประกาศ ข่าวสาร' }
] as const satisfies readonly { id: string; name: string; summary: string; programs: readonly ModuleId[]; keywords: string }[]

export type ItProgramCategoryId = typeof IT_PROGRAM_CATEGORIES[number]['id']

const SEARCH_ALIASES: Partial<Record<ModuleId, string>> = {
  'it-issue-report': 'แจ้งปัญหา แจ้งซ่อม ช่วยเหลือ helpdesk support ticket',
  'new-employee-computers': 'คอมพิวเตอร์ พนักงานใหม่ ส่งมอบ laptop onboarding',
  'asset-it': 'ทรัพย์สิน อุปกรณ์ เบิก คลัง stock inventory',
  'reset-email-password': 'รหัสผ่าน ลืมรหัส รีเซ็ต password reset',
  'email-signature': 'ลายเซ็น เทมเพลต signature template',
  'document-mail-sender': 'ส่งเอกสาร ส่งเมล ไฟล์ delivery',
  'network-monitor': 'เน็ต อินเทอร์เน็ต ไวไฟ เครื่องพิมพ์ เซิร์ฟเวอร์ สแกนนิ้ว printer wifi wi-fi server nas scanner internet',
  'configuration-reminders': 'เตือน กำหนด หมดอายุ ต่ออายุ ตั้งค่า calendar expiry renew maintenance',
  'employee-directory': 'รายชื่อ บุคลากร โครงสร้าง directory employee',
  'announcement-it': 'ประกาศ ข่าว แจ้งข่าว announcement',
  'app-control': 'สิทธิ์ สิทธิ อนุญาต permission access control'
}

export function groupItPrograms(programs: readonly ModuleDefinition[], query = '') {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean)
  return IT_PROGRAM_CATEGORIES.map(category => ({
    ...category,
    modules: category.programs.flatMap(id => {
      const program = programs.find(candidate => candidate.id === id)
      if (!program) return []
      const searchable = `${program.name} ${program.summary} ${SEARCH_ALIASES[id] ?? ''} ${category.name} ${category.keywords}`.toLocaleLowerCase()
      return terms.every(term => searchable.includes(term)) ? [program] : []
    })
  })).filter(category => category.modules.length > 0)
}

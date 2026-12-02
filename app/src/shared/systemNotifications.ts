/** Fixed, non-sensitive text sent to the operating system notification center. */
export const SYSTEM_NOTICES = {
  network: { title: 'Network device alert', body: 'An office device needs IT attention. Open Network Monitor in TCF Connect.' },
  message: { title: 'New message', body: 'Open TCF Connect to read your message.' },
  request: { title: 'Request update', body: 'A request needs your attention in TCF Connect.' },
  announcement: { title: 'New announcement', body: 'Open TCF Connect to read the announcement.' },
  workday: { title: 'Workday reminder', body: 'Your scheduled end of workday is approaching.' },
  configuration: { title: 'Configuration reminder', body: 'A program setting needs to be updated.' },
  attendanceReport: { title: 'Attendance report ready', body: 'Save your Attendance Mail Sender report.' },
  documentReport: { title: 'Document report ready', body: 'Save your Document Mail Sender report.' }
} as const

export type SystemNoticeKind = keyof typeof SYSTEM_NOTICES

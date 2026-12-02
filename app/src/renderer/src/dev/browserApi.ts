import type {
  AppSettings,
  Employee,
  EmployeeImport,
  MatchResult,
  MessagePreview,
  ParsedPdfName,
  SenderProfile,
  SettingsStatus
} from '@shared/types'
import { subjectFor, headingFor, greetingFor } from '@shared/thai'
import { attendancePeriods, type AttendancePdfEmployee, type AttendanceRecordSet } from '@shared/attendance'
import { DEFAULT_TERMINAL, idleAttendanceState } from '@shared/timeAttendance'

/**
 * A stand-in for the Electron bridge, so the interface can be opened in an
 * ordinary browser tab — VS Code's Simple Browser, for instance — while a
 * screen is being worked on.
 *
 * This is a LOOK, not the application. Nothing here touches a real file, a
 * real mail server or a real employee: the dialogs answer instantly with the
 * sample data below, and sending is not wired up at all. Anything involving
 * actual files or actual email has to be tried in the real application.
 *
 * It is installed only when `window.api` is absent and only in a development
 * build. `main.tsx` guards the import with `import.meta.env.DEV`, so the
 * bundler drops this file entirely from a production build — it can never
 * reach the packaged application.
 */

const PERIOD = { start: '2026-07-21', end: '2026-08-20' }
const SAMPLE_RECIPIENT = 'Piyatida Kalaboot'

function previewAttendanceRecords(startDate: string, endDate: string): AttendanceRecordSet {
  return {
    startDate,
    endDate,
    employees: [{
      id: 'preview-user', employeeCode: 'TH5002', name: 'Preview User',
      department: 'Human Resource Management', team: 'People Operations',
      summary: { daysWorked: 18, daysLate: 2, daysAbsent: 1, totalHours: 143.5 },
      daily: {
        [startDate]: {
          date: startDate, clockIn: '08:43:00', clockOut: '17:36:00', totalHours: 8.05,
          status: 'present', leaveType: null,
          flags: { isLate: false, isEarlyOut: false, missingClockOut: false }
        }
      }
    }]
  }
}

/** Shaped exactly like the real list: TH-prefixed IDs, one Name column. */
const SAMPLE: [string, string, string][] = [
  ['TH1065', 'Piyatida Kalaboot', 'or_piyatida@example-tcf.com'],
  ['TH1068', 'Preamrutai Jeensorn', 'jpreamrutai@example-tcf.com'],
  ['TH5002', 'Surasak Nakngam', 'ssurasak@example-tcf.com'],
  ['TH1180', 'Quazi Ehsan Hossain', 'hquazi@example-tcf.com'],
  ['TH1203', 'Wipawadee Lar-on', 'lwipawadee@example-tcf.com'],
  ['MM144', 'Thandar Aung', 'athandar@example-tcf.com'],
  ['TH2065', 'Nutnicha Apayang', 'nnutnicah@example-tcf.com'],
  ['TH1240', 'Somchai Jaidee', 'jsomchai@example-tcf.com'],
  ['TH1301', 'Kanya Srisuk', 'skanya@example-tcf.com'],
  ['TH1400', 'Absent Person', 'pabsent@example-tcf.com']
]

const EMPLOYEES: Employee[] = SAMPLE.map(([employeeId, fullName, email], i) => {
  const [firstName, ...rest] = fullName.split(' ')
  return {
    sourceRow: i + 2,
    employeeId,
    email,
    fullName,
    firstName: firstName ?? '',
    lastName: rest.join(' ')
  }
})

const PROFILES: SenderProfile[] = [
  {
    id: 'lalmisa',
    file: 'HR-Attendance_Lalmisa.xml',
    displayName: 'Lalmisa Phacharahemwong',
    displayNameThai: 'ลัลญ์มิษาง์ พชรเหมวงศ์',
    department: 'hr',
    email: 'plalmisa@tokyoconsultingfirmthailand.com'
  },
  {
    id: 'janissata',
    file: 'HR-Attendance_Janissata.xml',
    displayName: 'Janissata Siangpho',
    displayNameThai: 'จณิสตา เสียงเพราะ',
    department: 'hr',
    email: 'cjanissata@tokyoconsultingfirmthailand.com'
  },
  {
    id: 'surasak',
    file: 'TCF-IT_Surasak.xml',
    displayName: 'Surasak Nakngam',
    displayNameThai: 'สุรศักดิ์ นาคงาม',
    department: 'it',
    email: 'ssurasak@tokyoconsultingfirmthailand.com'
  }
]

const SETTINGS: AppSettings = {
  smtp: {
    host: 'mail-359.thaidata.cloud',
    port: 587,
    encryption: 'starttls',
    username: 'plalmisa@tokyoconsultingfirmthailand.com'
  },
  senderProfileId: 'lalmisa',
  sendDelayMs: 1000
}

const ok = <T,>(value: T) => ({ ok: true as const, value })

function pdfFor(employee: Employee): ParsedPdfName {
  return {
    fileName: `${employee.employeeId}_${employee.firstName}_${employee.lastName}_nickname_ 2026-07-20_2026-08-21.pdf`,
    employeeId: employee.employeeId,
    descriptor: `_${employee.firstName}_${employee.lastName}_(x)`,
    period: PERIOD
  }
}

/** One of each outcome, so every state on the matching screen is visible. */
function buildMatchResult(): MatchResult {
  const rows: MatchResult['rows'] = EMPLOYEES.map((employee, index) => {
    if (index === 6) {
      return {
        employee,
        status: 'DUPLICATE_PDF',
        pdf: null,
        candidates: [pdfFor(employee), pdfFor(employee)],
        reason: `2 PDFs were found for employee ID ${employee.employeeId}. Remove all but one from the folder and scan again.`
      }
    }
    if (index === 7) {
      return {
        employee,
        status: 'NAME_MISMATCH',
        pdf: null,
        candidates: [],
        reason: `The PDF is named Somchai Wrongname, but the list says ${employee.fullName}.`
      }
    }
    if (index === 8) {
      return {
        employee,
        status: 'INVALID_PDF_FILENAME',
        pdf: null,
        candidates: [],
        reason: `A file for ${employee.employeeId} is in the folder, but its name cannot be read. The file name does not end with an attendance period, such as 2026-07-20_2026-08-21.`
      }
    }
    if (index === 9) {
      return {
        employee,
        status: 'MISSING_PDF',
        pdf: null,
        candidates: [],
        reason: `No attendance PDF was found for employee ID ${employee.employeeId}.`
      }
    }
    return { employee, status: 'READY', pdf: pdfFor(employee), candidates: [], reason: '' }
  })

  return {
    rows,
    orphans: [
      {
        fileName: '9999_Nobody_Here_ 2026-07-20_2026-08-21.pdf',
        employeeId: 'TH9999',
        descriptor: '_Nobody_Here_(x)',
        period: PERIOD
      }
    ],
    unparsed: [
      { fileName: 'TH1301_Broken_filename.pdf', problem: 'period', looseId: 'TH1301' }
    ],
    period: PERIOD,
    mixedPeriods: [],
    counts: {
      READY: 6,
      MISSING_PDF: 1,
      INVALID_PDF_FILENAME: 1,
      DUPLICATE_PDF: 1,
      NAME_MISMATCH: 1,
      SENT: 0,
      FAILED: 0
    },
    totalPdfs: 11
  }
}

/** A rough stand-in for the signature, since the real XML is not served here. */
function previewHtml(profile: SenderProfile): string {
  const heading = headingFor(PERIOD)
  return `
<table cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center">
<table cellpadding="0" cellspacing="0" border="0" width="640" style="width:640px;background:#FFFFFF;border:1px solid #E6EAF1;border-radius:14px;overflow:hidden;font-family:Tahoma,'Segoe UI',Arial,sans-serif;">
  <tr><td style="background:#0E2A47;padding:20px 26px;">
    <table cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="padding-right:16px;"><table cellpadding="0" cellspacing="0" border="0"><tr>
        <td align="center" style="width:54px;height:54px;background:#FF7A1A;border-radius:12px;color:#fff;font-size:21px;font-weight:bold;line-height:54px;">HR</td>
      </tr></table></td>
      <td><div style="color:#fff;font-size:18px;font-weight:bold;letter-spacing:1.5px;">HUMAN RESOURCES DEPARTMENT</div>
      <div style="color:#C7D3E4;font-size:14px;margin-top:3px;">ฝ่ายทรัพยากรบุคคล</div></td>
    </tr></table>
  </td></tr>
  <tr><td style="height:5px;font-size:0;background:#FF7A1A;">&nbsp;</td></tr>
  <tr><td style="padding:6px 28px 8px;font-family:Tahoma,sans-serif;font-size:13px;color:#25313F;line-height:1.75;">
    <div>${greetingFor(SAMPLE_RECIPIENT)}</div>
    <div style="padding:4px 0 0 28px;">ฝ่ายทรัพยากรบุคคลขอนำส่ง</div>
    <div style="font-size:20px;font-weight:bold;color:#0E2A47;line-height:1.5;padding:12px 0 10px;">${heading}</div>
    <div>โปรดดูไฟล์สรุปตารางการเข้างานที่แนบมาพร้อมอีเมลนี้ และดูรายละเอียดเพิ่มเติมได้ที่</div>
    <div style="color:#5B6572;font-size:12px;">Please see the attendance summary attached to this email. Further details are available at</div>
    <div style="margin-top:10px;background:#FFF7F0;border:1px solid #E6EAF1;border-left:4px solid #FF7A1A;border-radius:10px;padding:12px 14px;">
      <div style="color:#0E2A47;font-size:13px;font-weight:bold;">TCG Workspace · Link Vault</div>
      <div style="color:#123C6B;font-size:12px;text-decoration:underline;">https://tcgworkspace.com/link-vault</div>
    </div>
  </td></tr>
  <tr><td style="padding:0 28px 22px;">
    <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FFF7F0;border:1px solid #E6EAF1;border-left:4px solid #FF7A1A;border-radius:10px;">
      <tr><td style="padding:16px 18px;">
        <div style="color:#0E2A47;font-size:15px;font-weight:bold;">${profile.displayName}</div>
        <div style="color:#5B6572;font-size:12px;">${profile.displayNameThai}</div>
        <div style="color:#25313F;font-size:12px;margin-top:6px;">&#9742;&nbsp;02-210-0038</div>
        <div style="margin:9px 0 8px;height:3px;width:56px;background:#FF7A1A;border-radius:2px;"></div>
        <div style="color:#0B2545;font-size:12px;font-weight:bold;">TOKYO CONSULTING FIRM CO., LTD.</div>
        <div style="color:#5B6572;font-size:11px;">Room 184, 18th Floor, Thai CC Tower, Sathorn, Bangkok 10120</div>
      </td></tr>
    </table>
  </td></tr>
</table>
</td></tr></table>`
}

export function installBrowserApi(): void {
  const status: SettingsStatus = {
    settings: SETTINGS,
    hasPassword: true,
    canStoreSecrets: true
  }

  const employeeImport: EmployeeImport = {
    employees: EMPLOYEES,
    issues: [
      {
        sourceRow: 6,
        severity: 'error',
        field: 'email',
        message: 'This email address is not valid.',
        value: 'wsuchada@tokyoconsulting'
      },
      {
        sourceRow: 9,
        severity: 'warning',
        field: 'name',
        message:
          'This name is a single word, so only the first name can be checked against the PDF.',
        value: 'Somchai'
      }
    ],
    totalRows: 11,
    columns: { employeeId: 'ID', email: 'e-mail', name: 'Name' },
    sheetName: 'Sheet1',
    fileName: 'TCF Email-name 2026.xlsx'
  }

  const api = {
    auth: {
      session: async () => ok(null),
      login: async ({ employeeId }: { employeeId: string; password: string }) =>
        ok({
          user: {
            id: 'preview-user', employeeId, name: 'Preview User', username: employeeId,
            role: 'HR', designation: 'Human Resources', email: null, status: 'Active',
            entityId: 'entity_tcf'
          },
          signedInAt: new Date().toISOString(),
          expiresAt: null
        }),
      logout: async () => ok(null)
    },
    profile: {
      photo: async () => ({ ok: true, value: null }),
      leaveRecords: async () => ({ ok: true, value: [
        { id: 'leave-1', type: 'AL', startDate: '2026-10-01', endDate: '2026-10-02', days: 2, reason: 'Family trip', status: 'approved' },
        { id: 'leave-2', type: 'SL', startDate: '2026-09-10', endDate: '2026-09-10', days: 0.5, reason: 'Medical appointment', status: 'approved' }
      ] }),
      leaveBalance: async () => ok([
        { code: 'AL', name: 'Annual leave', quota: 10, used: 3, remaining: 7 },
        { code: 'SL', name: 'Sick leave', quota: 30, used: 1, remaining: 29 }
      ]),
      attendanceMonth: async (_employeeId: string, month: string) =>
        ok(previewAttendanceRecords(`${month}-01`, `${month}-28`).employees[0] ?? null)
    },
    pcSetup: {
      status: async () => ({machine: 'Browser preview', user: '', running: false, message: 'Use the Windows app.', success: false, canRestart: false}),
      start: async () => { throw new Error('PC Setup requires Windows.') },
      restart: async () => { throw new Error('PC Setup requires Windows.') }
    },
    remoteSupport: {
      setupUrl: async () => null,
      installed: async () => false,
      start: async () => ({ ok: false as const, error: { message: 'Remote Desktop requires Windows.' } })
    },
    profileVpn: {
      onProgress: () => () => {},
      onUsernameRequest: () => () => {},
      answerUsername: async () => {},
      status: async () => ({ ok: false as const, error: { message: 'TCF VPN requires the Windows desktop application.' } }),
      setup: async () => ({ ok: false as const, error: { message: 'TCF VPN requires the Windows desktop application.' } }),
      connect: async () => ({ ok: false as const, error: { message: 'TCF VPN requires the Windows desktop application.' } }),
      disconnect: async () => ({ ok: false as const, error: { message: 'TCF VPN requires the Windows desktop application.' } })
    },
    networkMonitor: {
      source:async()=>ok({source:'development' as const,canSelect:true,readOnly:false,apiUrl:'http://127.0.0.1:9060/api/v1',revision:0}),
      setSource:async(source:'development'|'production')=>ok({source,canSelect:true,readOnly:source==='production',apiUrl:source==='production'?'https://kpconnext.com/api/v1':'http://127.0.0.1:9060/api/v1',revision:1}),
      connection:async()=>ok({environment:'development' as const,mode:'dev-office' as const,interfaceName:null,status:'unavailable' as const,message:'Use the Windows Local application to choose an office connection.'}),
      setConnection:async()=>({ok:false as const,error:{message:'Choose the development connection from the Windows Local application.'}}),
      connectVpn:async()=>({ok:false as const,error:{message:'Connect TCF VPN from the Windows Local application.'}}),
      disconnectVpn:async()=>({ok:false as const,error:{message:'Disconnect TCF VPN from the Windows Local application.'}}),
      hpeConnect:async()=>({ok:false as const,error:{message:'Connect HPE from the Windows desktop application.'}}),
      hpeRestart:async()=>({ok:false as const,error:{message:'Restart HPE devices from the Windows desktop application.'}}),
      live:async()=>ok({samples:[],printers:[],discovery:null,scanning:false,error:'Live network readings require the Windows desktop application.'}),
      manage:async()=>({ok:false as const,error:{message:'Open management from the Windows desktop application.'}}),
      state:async()=>ok({enabled:false,busy:false,lastRunAt:null,error:null}),
      start:async()=>ok({enabled:true,busy:false,lastRunAt:null,error:null}),
      stop:async()=>ok({enabled:false,busy:false,lastRunAt:null,error:null})
    },
    timeAttendance: {
      settings: async () => ({ ok: true as const, value: { settings: DEFAULT_TERMINAL, state: idleAttendanceState() } }),
      records: async () => ({ ok: true as const, value: { records: [], total: 0, summary: { total: 0, today: 0, peopleToday: 0, hourly: Array(24).fill(0) } } }),
      test: async () => ({ ok: false as const, error: { message: 'Use the desktop application to connect to the fingerprint terminal.' } }),
      sync: async () => ({ ok: false as const, error: { message: 'Use the desktop application to read terminal records.' } }),
      start: async () => ({ ok: false as const, error: { message: 'Automatic terminal sync is available in the desktop application.' } }),
      stop: async () => ({ ok: true as const, value: idleAttendanceState() }),
      export: async () => ({ ok: false as const, error: { message: 'Export terminal records from the desktop application.' } }),
      onStateChanged: () => () => undefined
    },
    attendance: {
      periods: async () => ok(attendancePeriods(36)),
      records: async ({ startDate, endDate }: { startDate: string; endDate: string }) =>
        ok(previewAttendanceRecords(startDate, endDate)),
      mailRecords: async ({ startDate, endDate }: { startDate: string; endDate: string }) =>
        ok(previewAttendanceRecords(startDate, endDate)),
      generatePdfs: async ({ period, employees }: { period: { startDate: string; endDate: string }; employees: AttendancePdfEmployee[] }) =>
        ok({
          folder: 'D:\\TCF Connect\\Generated Attendance',
          files: employees.map(({ employee }) => ({
            employeeKey: employee.employeeId,
            fileName: `${employee.employeeId}_${employee.fullName}_${period.startDate}_${period.endDate}.pdf`,
            size: 48210
          }))
        })
    },
    organization: {
      summary: async () => ok({
        databasePath: 'browser preview', schemaVersion: 1,
        employees: { total: 1, active: 1, inactive: 0, withEmail: 0 },
        assignments: { RESOLVED: 1, PARTIAL: 0, UNRESOLVED: 0 }, lastSync: null
      }),
      workforcePresence: async () => ok({
        present: 87,
        total: 112,
        unmatchedScans: 0,
        arrivals: [
          { employeeId: 'preview-employee', employeeCode: 'TH5002', fullName: 'Preview User', firstScanAt: new Date(new Date().setHours(7, 45, 0, 0)).toISOString(), rank: 1, points: 5, sourceId: 'tcf', sourceName: 'HQ Thai CC Building' }
        ],
        recognition: null,
        status: 'live' as const,
        updatedAt: new Date().toISOString(),
        message: null,
        sources: [
          { id: 'tcf', name: 'HQ Thai CC Building', status: 'live' as const, message: null },
          { id: 'iapf', name: 'IAPF office', status: 'live' as const, message: null }
        ]
      }),
      employees: async () =>
        ok([
          {
            id: 'preview-employee', externalId: 'preview-user', employeeCode: 'TH5002',
            fullName: 'Preview User', firstName: 'Preview', lastName: 'User', nickname: null,
            email: null, status: 'Active', employmentStatus: 'Permanent',
            organizationUnitId: 'unit-people-ops', organizationUnitName: 'People Operations',
            organizationUnitType: 'TEAM', positionCode: 'HR-OFF', positionName: 'HR Officer',
            assignmentResolution: null, assignmentSource: 'API', externalEntityId: 'entity_tcf',
            externalDepartment: 'Human Resource Management', externalTeamId: 'unit-people-ops',
            externalPosition: 'HR Officer', managerId: null, managerName: null, isActive: true,
            lastSyncedAt: new Date().toISOString()
          }
        ]),
      catalog: async () =>
        ok({
          units: [
            { id: 'unit-tcf', code: 'TCF', name: 'Tokyo Consulting Firm', type: 'COMPANY', parentId: null, legalEntityId: 'entity_tcf', depth: 0, employeeCount: 1 },
            { id: 'unit-hr', code: 'HR', name: 'Human Resource Management', type: 'DEPARTMENT', parentId: 'unit-tcf', legalEntityId: 'entity_tcf', depth: 1, employeeCount: 1 },
            { id: 'unit-people-ops', code: 'HR-OPS', name: 'People Operations', type: 'TEAM', parentId: 'unit-hr', legalEntityId: 'entity_tcf', depth: 2, employeeCount: 1 }
          ],
          positions: []
        })
    },
    selectEmployeeList: async () =>
      ok({
        canceled: false as const,
        path: 'D:\\HR\\TCF Email-name 2026.xlsx',
        fileName: 'TCF Email-name 2026.xlsx',
        size: 14836
      }),
    selectPdfFolder: async () =>
      ok({ canceled: false as const, path: 'D:\\HR\\Attendance\\2026-07', pdfCount: 11 }),
    importEmployees: async () => ok(employeeImport),
    runMatch: async () => ok(buildMatchResult()),
    listSenderProfiles: async () => ok({ profiles: PROFILES, defaultProfileId: 'lalmisa' }),
    previewMessage: async (profileId: string) => {
      const profile = PROFILES.find((p) => p.id === profileId) ?? (PROFILES[0] as SenderProfile)
      const preview: MessagePreview = {
        profile,
        signatureName: `HR – Attendance Schedule (${profile.displayName})`,
        subject: subjectFor(PERIOD),
        heading: headingFor(PERIOD),
        greeting: greetingFor(SAMPLE_RECIPIENT),
        html: previewHtml(profile),
        text: `${greetingFor(SAMPLE_RECIPIENT)}
${headingFor(PERIOD)}`
      }
      return ok(preview)
    },
    readSettings: async () => ok(SETTINGS),
    writeSettings: async () => ok(SETTINGS),
    canStoreSecrets: async () => ok(true),
    settingsStatus: async () => ok(status),
    saveSettings: async () => ok(status),
    verifyMailServer: async () => ({
      ok: false as const,
      error: {
        message:
          'This is the browser preview, so no mail server was contacted. Open the real application to check the connection.',
        detail: 'browser preview — window.api is a stand-in'
      }
    }),

    /*
     * Nothing sends in the preview, so there is no progress to report — but
     * `AuthenticatedApp` subscribes at the root the moment anyone signs in,
     * and without this the whole shell threw `onRunProgress is not a function`
     * and rendered an empty navy page. It has to return its unsubscribe, or
     * React's cleanup throws in its place.
     */
    onRunProgress: () => () => undefined,

    /*
     * The stores, as they answer for somebody who keeps the IT store and heads
     * the department. There is no server behind this: the real program asks
     * the main process, which asks the API on 127.0.0.1:9060. This is here so
     * the screens can be looked at in a browser tab, and the banner at the
     * bottom of the preview is what stops that being mistaken for the truth.
     */
    asset: {
      health: async () => ok({ status: 'ok' as const, database: 'up' as const, time: new Date().toISOString() }),
      address: async () => ok('http://127.0.0.1:9060/api/v1 (preview — nothing is called)'),

      /*
       * The master-data screens, with a few rows of each thing so the tables
       * have something in them. Writing answers with the sentence the real
       * server would have sent if it had refused — nothing here can change
       * anything, and a preview that pretended otherwise would be worse than
       * one that says so.
       */
      request: async <T,>({ method = 'GET', path }: { method?: string; path: string }) => {
        if (path === '/chat/updates') { await new Promise((resolve) => setTimeout(resolve, 1400)); return ok({ revision: '0', conversations: [], unread: { people: 0, messages: 0 } } as T) }
        if (method !== 'GET') {
          return {
            ok: false as const,
            error: {
              message: 'This is the browser preview, so nothing was saved. Open the real application to change the stores.',
              detail: 'browser preview — window.api is a stand-in'
            }
          }
        }
        const rows: Record<string, unknown> = {
          '/workforce/leaves': {
            date: new Date().toISOString().slice(0, 10), updatedAt: new Date().toISOString(), approved: [], pending: []
          },
          '/workforce/member-status': {
            date: new Date().toISOString().slice(0, 10), updatedAt: new Date().toISOString(), attendanceAvailable: true,
            members: [{ employeeId: 'preview-employee', presenceStatus: 'online', attendanceStatus: 'at-office' }]
          },
          '/departments': [
            { id: 1, code: 'ACC', nameEn: 'Accounting', nameTh: null, ownsStock: true, portalDepartment: 'accounting', isActive: true, aliases: ['Accounts Department'] },
            { id: 2, code: 'HR', nameEn: 'Human Resources', nameTh: null, ownsStock: true, portalDepartment: 'hr', isActive: true, aliases: ['HR Department'] },
            { id: 3, code: 'IT', nameEn: 'Information Technology', nameTh: null, ownsStock: true, portalDepartment: 'it', isActive: true, aliases: ['IT Department'] },
            { id: 6, code: 'JPM', nameEn: 'JP Management', nameTh: null, ownsStock: false, portalDepartment: null, isActive: true, aliases: ['JP Management'] }
          ],
          '/warehouses': [
            { id: 3, code: 'WH-IT', name: 'Information Technology Store', department: { id: 3, code: 'IT', nameEn: 'Information Technology' }, isActive: true },
            { id: 2, code: 'WH-HR', name: 'Human Resources Store', department: { id: 2, code: 'HR', nameEn: 'Human Resources' }, isActive: true }
          ],
          '/warehouses/3/locations': [
            { id: 10, warehouseId: 3, code: 'MAIN', name: 'Main', sortOrder: 0, isActive: true },
            { id: 12, warehouseId: 3, code: 'CAB-A2', name: 'Cabinet A, shelf 2', sortOrder: 20, isActive: true }
          ],
          '/item-categories': [
            { id: 1, code: 'GENERAL', name: 'General', parentId: null, isActive: true },
            { id: 2, code: 'STATIONERY', name: 'Stationery', parentId: null, isActive: true }
          ],
          '/units': [
            { id: 1, code: 'PCS', name: 'Piece', isActive: true },
            { id: 2, code: 'BOX', name: 'Box', isActive: true }
          ],
          '/items': [
            {
              id: 101, code: 'PEN-BLUE', nameEn: 'Blue pen', nameTh: 'ปากกาน้ำเงิน',
              category: { id: 2, code: 'STATIONERY', name: 'Stationery', parentId: null, isActive: true },
              baseUnit: { id: 1, code: 'PCS', name: 'Piece' }, itemType: 'CONSUMABLE', isShareable: true,
              spec: null, remark: null, isActive: true,
              units: [
                { unit: { id: 1, code: 'PCS', name: 'Piece' }, factorToBase: 1 },
                { unit: { id: 2, code: 'BOX', name: 'Box' }, factorToBase: 12 }
              ],
              barcodes: [{ barcode: '8850000000018', unitId: 2 }],
              createdAt: '2026-09-20T02:00:00Z', updatedAt: '2026-09-20T02:00:00Z'
            },
            {
              id: 102, code: 'LAPTOP-X1', nameEn: 'Laptop', nameTh: null,
              category: { id: 1, code: 'GENERAL', name: 'General', parentId: null, isActive: true },
              baseUnit: { id: 1, code: 'PCS', name: 'Piece' }, itemType: 'ASSET', isShareable: false,
              spec: null, remark: null, isActive: true,
              units: [{ unit: { id: 1, code: 'PCS', name: 'Piece' }, factorToBase: 1 }],
              barcodes: [],
              createdAt: '2026-09-20T02:00:00Z', updatedAt: '2026-09-20T02:00:00Z'
            }
          ],
          '/users': [
            {
              id: 17, tcgUserId: 'emp_1', employeeCode: 'TH5002', displayName: 'Preview User',
              department: { id: 3, code: 'IT', nameEn: 'Information Technology' }, departmentSource: 'DIRECTORY',
              tcgDepartment: 'IT Department', isActive: true, lastLoginAt: '2026-09-20T02:00:00Z',
              lastSeenInDirectoryAt: '2026-09-20T02:00:00Z',
              roles: [{
                id: 1, user: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' }, role: 'STOCK_KEEPER',
                department: null, warehouse: { id: 3, code: 'WH-IT', name: 'Information Technology Store', departmentId: 3 },
                assignedBy: null, assignedAt: '2026-09-20T02:00:00Z'
              }]
            },
            {
              id: 40, tcgUserId: 'emp_2', employeeCode: 'TH7001', displayName: 'Somchai Jaidee',
              department: null, departmentSource: null, tcgDepartment: 'Special Projects', isActive: true,
              lastLoginAt: null, lastSeenInDirectoryAt: '2026-09-20T02:00:00Z', roles: []
            }
          ],
          '/department-aliases': [
            { id: 1, alias: 'IT Department', department: { id: 3, code: 'IT', nameEn: 'Information Technology' } },
            { id: 2, alias: 'HR Department', department: { id: 2, code: 'HR', nameEn: 'Human Resources' } }
          ],
          '/directory/unresolved': [{ name: 'Special Projects', people: 1 }],
          '/settings': {
            requisition: { internalRequiresApproval: true, requesterDepartmentApproval: false },
            count: { defaultMode: 'FREEZE', blindByDefault: true },
            pagination: { defaultPageSize: 20, maxPageSize: 200 }
          }
        }
        const item = (id: number, code: string, name: string): unknown => ({
          id, code, nameEn: name, nameTh: null, itemType: 'CONSUMABLE',
          baseUnit: { id: 1, code: 'PCS', name: 'Piece' }
        })
        const store = { id: 3, code: 'WH-IT', name: 'Information Technology Store', departmentId: 3 }
        const previewCount = {
          id: 9, docNo: 'CNT-202609-0003', warehouse: store,
          periodYear: 2026, periodMonth: 9, mode: 'FREEZE', isBlind: true, status: 'REVIEW',
          snapshotAt: '2026-09-20T02:00:00Z', openedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' },
          startedAt: '2026-09-20T02:05:00Z', submittedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' },
          submittedAt: '2026-09-20T04:00:00Z', approvedBy: null, approvedAt: null, adjustmentDocument: null,
          closedBy: null, closedAt: null, cancelledBy: null, cancelledAt: null, cancelReason: null,
          progress: { lines: 3, counted: 3, withVariance: 2, needsRecount: 0 }, accuracyRate: null, rowVersion: 3
        }
        const countLines = [
          {
            id: 5011, item: item(101, 'PEN-BLUE', 'Blue pen'), location: { id: 10, code: 'MAIN', name: 'Main' },
            systemQty: 640, movementQty: 0, expectedQty: 640, countedQty: 638, varianceQty: -2,
            recountNo: 0, needsRecount: false, reasonCode: 'LOST', note: 'Two pens missing',
            countedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' }, countedAt: '2026-09-20T03:00:00Z',
            assetUnits: [], entries: [{ recountNo: 0, countedQty: 638, countedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' }, countedAt: '2026-09-20T03:00:00Z', note: null }]
          },
          {
            id: 5012,
            item: { id: 102, code: 'LAPTOP-X1', nameEn: 'Laptop', nameTh: null, itemType: 'ASSET', baseUnit: { id: 1, code: 'PCS', name: 'Piece' } },
            location: { id: 12, code: 'CAB-A2', name: 'Cabinet A, shelf 2' },
            systemQty: 4, movementQty: 0, expectedQty: 4, countedQty: 3, varianceQty: -1,
            recountNo: 1, needsRecount: false, reasonCode: null, note: null,
            countedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' }, countedAt: '2026-09-20T03:10:00Z',
            assetUnits: [
              { id: 61, assetTag: 'IT-NB-0041', serialNo: 'PF3ZK20A' },
              { id: 62, assetTag: 'IT-NB-0042', serialNo: 'PF3ZK20B' },
              { id: 63, assetTag: 'IT-NB-0043', serialNo: 'PF3ZK20C' },
              { id: 64, assetTag: 'IT-NB-0044', serialNo: 'PF3ZK20D' }
            ],
            entries: [
              { recountNo: 0, countedQty: 2, countedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' }, countedAt: '2026-09-20T03:05:00Z', note: null },
              { recountNo: 1, countedQty: 3, countedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' }, countedAt: '2026-09-20T03:10:00Z', note: null }
            ]
          },
          {
            id: 5013, item: item(103, 'PAPER-A4', 'A4 paper'), location: { id: 10, code: 'MAIN', name: 'Main' },
            systemQty: 5000, movementQty: 0, expectedQty: 5000, countedQty: 5000, varianceQty: 0,
            recountNo: 0, needsRecount: false, reasonCode: null, note: null,
            countedBy: { id: 21, displayName: 'Keeper One', employeeCode: 'TH1240' }, countedAt: '2026-09-20T03:20:00Z', assetUnits: [], entries: []
          }
        ]
        const reportItem = (id: number, code: string, nameEn: string, nameTh: string | null = null) => ({
          id, code, nameEn, nameTh, itemType: 'CONSUMABLE', baseUnit: { id: 1, code: 'PCS', name: 'Piece' }
        })
        const reportMovements = [
          { id: 4411, entryAt: '2026-09-18T02:05:00Z', postingDate: '2026-09-18', item: reportItem(101, 'PEN-BLUE', 'Blue pen', 'ปากกาน้ำเงิน'), warehouse: store,
            location: { id: 10, code: 'MAIN', name: 'Main' }, qtyChange: 720, balanceAfter: 720, movementType: 'RECEIPT',
            document: { id: 901, docNo: 'RCV-202609-0007', docType: 'RECEIVE' }, createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' }, reversalOfId: null },
          { id: 4412, entryAt: '2026-09-19T04:20:00Z', postingDate: '2026-09-19', item: reportItem(101, 'PEN-BLUE', 'Blue pen', 'ปากกาน้ำเงิน'), warehouse: store,
            location: { id: 10, code: 'MAIN', name: 'Main' }, qtyChange: -80, balanceAfter: 640, movementType: 'ISSUE',
            document: { id: 904, docNo: 'ISS-202609-0011', docType: 'ISSUE' }, createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' }, reversalOfId: null }
        ]
        const lowRows = [
          { item: reportItem(102, 'MOUSE-M190', 'Logitech M190 mouse', 'เมาส์ไร้สาย Logitech M190'), category: { id: 1, code: 'GENERAL', name: 'General' }, warehouse: store, location: null, qty: 0, reorderPoint: 4, belowReorderPoint: true },
          { item: reportItem(103, 'LAN-CAT6-3M', 'LAN cable Cat6 3 m', 'สายแลน Cat6 3 เมตร'), category: { id: 1, code: 'GENERAL', name: 'General' }, warehouse: store, location: null, qty: 3, reorderPoint: 8, belowReorderPoint: true },
          { item: reportItem(104, 'SSD-870-1TB', 'Samsung 870 EVO SSD 1 TB', 'SSD Samsung 870 EVO 1 TB'), category: { id: 1, code: 'GENERAL', name: 'General' }, warehouse: store, location: null, qty: 1, reorderPoint: 2, belowReorderPoint: true },
          { item: reportItem(105, 'TONER-26A', 'HP 26A toner', 'ตลับหมึก HP 26A'), category: { id: 1, code: 'GENERAL', name: 'General' }, warehouse: store, location: null, qty: 2, reorderPoint: 3, belowReorderPoint: true }
        ]
        const stock: Record<string, unknown> = {
          '/dashboard': {
            warehouse: store,
            stock: { itemCount: 2, lowStockCount: 1, outOfStockCount: 0 },
            requisitions: { mineOpen: 0, toApprove: 0, toIssue: 0 },
            currentCount: null,
            incomingTransfers: 1
          },
          '/stock/balances': [
            {
              item: item(101, 'PEN-BLUE', 'Blue pen'),
              category: { id: 2, code: 'STATIONERY', name: 'Stationery', parentId: null, isActive: true },
              warehouse: store, location: { id: 10, code: 'MAIN', name: 'Main' },
              qty: 640, reorderPoint: 120, belowReorderPoint: false
            },
            {
              item: item(102, 'TONER-26A', 'Toner 26A'),
              category: { id: 1, code: 'GENERAL', name: 'General', parentId: null, isActive: true },
              warehouse: store, location: { id: 12, code: 'CAB-A2', name: 'Cabinet A, shelf 2' },
              qty: 2, reorderPoint: 4, belowReorderPoint: true
            }
          ],
          '/stock-documents': [
            {
              id: 901, docNo: 'RCV-202609-0007', docType: 'RECEIVE', status: 'POSTED', warehouse: store,
              toWarehouse: null, postingDate: '2026-09-18', reasonCode: null, lineCount: 2,
              createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
              createdAt: '2026-09-18T02:00:00Z', postedAt: '2026-09-18T02:05:00Z', rowVersion: 2
            },
            {
              id: 902, docNo: 'ADJ-202609-0002', docType: 'ADJUST', status: 'WAITING_APPROVAL', warehouse: store,
              toWarehouse: null, postingDate: null, reasonCode: 'DAMAGED', lineCount: 1,
              createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
              createdAt: '2026-09-19T03:10:00Z', postedAt: null, rowVersion: 2
            },
            {
              id: 903, docNo: 'TRF-202609-0001', docType: 'TRANSFER', status: 'IN_TRANSIT', warehouse: store,
              toWarehouse: { id: 2, code: 'WH-HR', name: 'Human Resources Store', departmentId: 2 },
              postingDate: '2026-09-20', reasonCode: null, lineCount: 1,
              createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
              createdAt: '2026-09-20T01:00:00Z', postedAt: '2026-09-20T01:02:00Z', rowVersion: 2
            }
          ],
          '/count-sessions': [previewCount]
        }
        const requests: Record<string, unknown> = {
          '/catalog': [
            {
              item: item(101, 'PEN-BLUE', 'Blue pen'),
              category: { id: 2, code: 'STATIONERY', name: 'Stationery', parentId: null, isActive: true },
              warehouse: store, available: 640,
              units: [{ unit: { id: 1, code: 'PCS', name: 'Piece' }, factorToBase: 1 }, { unit: { id: 2, code: 'BOX', name: 'Box' }, factorToBase: 12 }]
            },
            {
              item: item(103, 'PAPER-A4', 'A4 paper'),
              category: { id: 2, code: 'STATIONERY', name: 'Stationery', parentId: null, isActive: true },
              warehouse: store, available: 5000,
              units: [{ unit: { id: 1, code: 'PCS', name: 'Piece' }, factorToBase: 1 }]
            }
          ],
          '/requisitions': [
            {
              id: 77, docNo: 'REQ-202609-0019', status: 'APPROVED',
              requester: { id: 40, displayName: 'Somchai Jaidee', employeeCode: 'TH7001' },
              requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' },
              sourceWarehouse: store, isCrossDepartment: true, needByDate: '2026-09-25',
              purpose: 'Printing for the October audit', lineCount: 1,
              createdAt: '2026-09-19T02:00:00Z', rowVersion: 4
            },
            {
              id: 78, docNo: 'REQ-202609-0020', status: 'SUBMITTED',
              requester: { id: 41, displayName: 'Ploy Wongsawat', employeeCode: 'TH7002' },
              requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' },
              sourceWarehouse: store, isCrossDepartment: true, needByDate: null,
              purpose: 'Spare toner for the HR printer', lineCount: 1,
              createdAt: '2026-09-20T01:30:00Z', rowVersion: 2
            }
          ]
        }
        const base = path.split('?')[0] as string
        if (base === '/reports/stock-card') return ok({ item: reportItem(101, 'PEN-BLUE', 'Blue pen', 'ปากกาน้ำเงิน'), warehouse: store, from: '2026-09-01', to: '2026-09-30', openingBalance: 0, closingBalance: 640, entries: reportMovements } as T)
        if (base === '/reports/movement') return ok(reportMovements as T)
        if (base === '/reports/balance') return ok(lowRows.map((row, index) => ({ ...row, location: { id: 10 + index, code: index ? `SHELF-C${index + 2}` : 'MAIN', name: index ? `Shelf C${index + 2}` : 'Main' } })) as T)
        if (base === '/reports/low-stock') return ok(lowRows as T)
        if (base === '/reports/count-accuracy') return ok([
          { session: { id: 8, docNo: 'CNT-202608-0002', docType: 'COUNT' }, warehouse: store, period: '2026-08', linesTotal: 14, linesMatched: 13, accuracyRate: 92.86, closedAt: '2026-09-04T03:00:00Z' },
          { session: { id: 7, docNo: 'CNT-202607-0003', docType: 'COUNT' }, warehouse: store, period: '2026-07', linesTotal: 13, linesMatched: 13, accuracyRate: 100, closedAt: '2026-08-03T03:00:00Z' }
        ] as T)
        if (base === '/reports/cross-department') return ok([{
          requisition: { id: 77, docNo: 'REQ-202609-0019', docType: 'REQUISITION' }, status: 'APPROVED',
          requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' }, ownerDepartment: { id: 3, code: 'IT', nameEn: 'Information Technology' },
          item: reportItem(103, 'PAPER-A4', 'A4 paper'), unit: { id: 2, code: 'BOX', name: 'Box' }, qtyRequested: 4, qtyApproved: 3, qtyIssued: 1,
          approvedBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' }, approvedAt: '2026-09-19T04:00:00Z'
        }] as T)
        if (requests[base]) return ok(requests[base] as T)
        if (/^\/requisitions\/\d+$/.test(base)) {
          return ok({
            id: 77, docNo: 'REQ-202609-0019', status: 'APPROVED', waitingFor: 'STOCK_KEEPER',
            requester: { id: 40, displayName: 'Somchai Jaidee', employeeCode: 'TH7001' },
            requesterDepartment: { id: 2, code: 'HR', nameEn: 'Human Resources' },
            sourceWarehouse: store, isCrossDepartment: true, needByDate: '2026-09-25',
            purpose: 'Printing for the October audit', lineCount: 1,
            createdAt: '2026-09-19T02:00:00Z', rowVersion: 4,
            rejectionReason: null, cancelReason: null, shortCloseReason: null,
            lines: [
              {
                id: 311, lineNo: 1, item: item(103, 'PAPER-A4', 'A4 paper'),
                unit: { id: 2, code: 'BOX', name: 'Box' },
                qtyRequested: 4, qtyApproved: 3, qtyIssued: 1, qtyOutstanding: 2, available: 10, remark: null
              }
            ],
            approvals: [
              {
                id: 1, stepNo: 2, step: 'OWNER_DEPARTMENT',
                approver: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
                action: 'APPROVE', comment: 'Three boxes is plenty', actedAt: '2026-09-19T03:00:00Z'
              }
            ],
            issues: [{ id: 912, docNo: 'ISS-202609-0042', docType: 'ISSUE' }]
          } as T)
        }
        if (stock[base]) return ok(stock[base] as T)
        if (/^\/count-sessions\/\d+\/lines$/.test(base)) return ok(countLines as T)
        if (/^\/count-sessions\/\d+$/.test(base)) return ok(previewCount as T)
        if (/^\/items\/\d+\/ledger$/.test(base)) {
          return ok([
            {
              id: 4411, entryAt: '2026-09-18T02:05:00Z', postingDate: '2026-09-18', item: item(101, 'PEN-BLUE', 'Blue pen'),
              warehouse: store, location: { id: 10, code: 'MAIN', name: 'Main' }, qtyChange: 720, balanceAfter: 720,
              movementType: 'RECEIPT', document: { id: 901, docNo: 'RCV-202609-0007', docType: 'RECEIVE' },
              createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' }, reversalOfId: null
            },
            {
              id: 4412, entryAt: '2026-09-19T04:20:00Z', postingDate: '2026-09-19', item: item(101, 'PEN-BLUE', 'Blue pen'),
              warehouse: store, location: { id: 10, code: 'MAIN', name: 'Main' }, qtyChange: -80, balanceAfter: 640,
              movementType: 'ISSUE', document: { id: 904, docNo: 'ISS-202609-0011', docType: 'ISSUE' },
              createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' }, reversalOfId: null
            }
          ] as T)
        }
        if (/^\/stock-documents\/\d+$/.test(base)) {
          return ok({
            id: 901, docNo: 'RCV-202609-0007', docType: 'RECEIVE', status: 'POSTED', warehouse: store, toWarehouse: null,
            postingDate: '2026-09-18', reasonCode: null, lineCount: 2, rowVersion: 2, remark: 'Delivery note DN-45821',
            cancelReason: null, reversalOf: null, reversedBy: null,
            createdBy: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
            createdAt: '2026-09-18T02:00:00Z', postedAt: '2026-09-18T02:05:00Z',
            lines: [
              {
                id: 1301, lineNo: 1, item: item(101, 'PEN-BLUE', 'Blue pen'), unit: { id: 2, code: 'BOX', name: 'Box' },
                qty: 6, qtyBase: 720, location: { id: 10, code: 'MAIN', name: 'Main' }, adjustSign: null, assetUnits: []
              },
              {
                id: 1302, lineNo: 2, item: item(102, 'TONER-26A', 'Toner 26A'), unit: { id: 1, code: 'PCS', name: 'Piece' },
                qty: 4, qtyBase: 4, location: { id: 12, code: 'CAB-A2', name: 'Cabinet A, shelf 2' }, adjustSign: null, assetUnits: []
              }
            ]
          } as T)
        }
        return ok((rows[base] ?? []) as T)
      },
      export: async () => ok({ canceled: false as const, path: 'C:\\Reports\\preview-report.xlsx' }),
      connect: async () =>
        ok({
          health: { status: 'ok' as const, database: 'up' as const, time: new Date().toISOString() },
          version: { apiVersion: '0.2.0', minClientVersion: '0.5.0', schemaVersion: 20 },
          me: {
            user: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
            department: {
              id: 3, code: 'IT', nameEn: 'Information Technology', nameTh: null, ownsStock: true,
              portalDepartment: 'it' as const, isActive: true, aliases: ['IT Department']
            },
            // The administrator as well as the store keeper, so the preview
            // shows every tab — including the master-data screens.
            roles: [
              {
                id: 1, role: 'STOCK_KEEPER' as const,
                user: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
                department: null,
                warehouse: { id: 3, code: 'WH-IT', name: 'Information Technology Store', departmentId: 3 },
                assignedBy: null, assignedAt: new Date().toISOString()
              },
              {
                id: 2, role: 'SYS_ADMIN' as const,
                user: { id: 17, displayName: 'Preview User', employeeCode: 'TH5002' },
                department: null, warehouse: null, assignedBy: null, assignedAt: new Date().toISOString()
              }
            ],
            can: { request: true, administer: true, audit: true, headOfDepartmentIds: [], keeperOfWarehouseIds: [3] }
          }
        })
    },
    emclient: {
      preview: async () => ({ ok: false as const, error: { message: 'Open the desktop application to preview and export eM Client templates.' } }),
      save: async () => ({ ok: false as const, error: { message: 'Open the desktop application to save the XML file.' } }),
      share: async () => ({ ok: false as const, error: { message: 'Open the desktop application to create and email the eM Client package.' } }),
      reveal: async () => ({ ok: true as const, value: null })
    }
  }

  Object.assign(window, { api })

  // A visible reminder, so a screenshot of this is never mistaken for the
  // real application talking to real data.
  const banner = document.createElement('div')
  banner.textContent = 'BROWSER PREVIEW · sample data · no files, no email'
  banner.setAttribute(
    'style',
    'position:fixed;bottom:0;left:0;right:0;z-index:9999;background:#8A6D12;color:#fff;' +
      "font:500 11px/1.9 'IBM Plex Mono',monospace;letter-spacing:.12em;text-align:center;" +
      'text-transform:uppercase;pointer-events:none;'
  )
  document.body.appendChild(banner)
}

import type { NetworkDataSource, NetworkDataSourceId } from '../shared/networkDataSource'
import { contextBridge, ipcRenderer } from 'electron'
import type { PcRequest, PcState, PcAssetReview, PcAssetSave, PcAssetSaved } from '../shared/pcSetup'
import type { UpdateBridge } from '../shared/update'
import type { ProfileVpnState, VpnProgress } from '../shared/profileVpn'
import type { DevNetworkMode, HpeState, NetworkAgentState, NetworkConnection, NetworkLiveState, OfficeVpnResult } from '../shared/networkMonitor'
import type { DesktopBackgroundBridge } from '../shared/computerUpdates'
import type { SystemNoticeKind } from '../shared/systemNotifications'

contextBridge.exposeInMainWorld('desktopBackground', {
  usesSystemNotifications: process.platform === 'win32',
  notifyComputers: (ids: number[]) => ipcRenderer.invoke('background:computer-notification', ids),
  notify: (kind: SystemNoticeKind) => ipcRenderer.invoke('background:notification', kind),
  onOpenComputers: (listener: () => void) => {
    const handler = (): void => listener()
    ipcRenderer.on('background:open-computers', handler)
    return () => ipcRenderer.removeListener('background:open-computers', handler)
  }
} satisfies DesktopBackgroundBridge)

contextBridge.exposeInMainWorld('startupUpdate', {
  status: () => ipcRenderer.invoke('update:status'),
  retry: () => ipcRenderer.invoke('update:retry'),
  quit: () => ipcRenderer.invoke('update:quit')
} satisfies UpdateBridge)
import type { AuthSession, LoginRequest } from '../shared/auth'
import type { EmployeeLeaveBalance, EmployeeLeaveRecord } from '../shared/employeeProfile'
import type {
  AttendancePdfBatch,
  AttendancePdfEmployee,
  AttendanceEmployee,
  AttendancePeriod as AttendanceRecordPeriod,
  AttendanceRecordSet
} from '../shared/attendance'
import type { SignatureRequest, SignatureShareRequest, SignatureShareResult } from '../shared/emclient'
import type {
  DocumentMatchResult,
  DocumentMessageDraft,
  DocumentPreview,
  DocumentRow
} from '../shared/documents'
import type {
  CrossCompanyAssignment,
  CrossCompanyAssignmentRequest,
  EmployeeSyncSummary,
  ManualAssignmentRequest,
  OrganizationCatalog,
  OrganizationSummary,
  ReportingLineRequest,
  StoredEmployee,
} from '../shared/organization'
import type { AssetConnection, AssetExportRequest, AssetHealth, AssetRequest } from '../shared/asset'
import type { DataServiceCommand, DataServiceCredentialInput, DataServiceRestartInput, DataServiceRestartReceipt, DataServiceResult, DataServiceTarget } from '../shared/dataServiceControl'
import type { WorkforcePresenceSummary } from '../shared/workforcePresence'
import type { AttendanceTerminal, TerminalRequest, TerminalSettings, TimeAttendancePage, TimeAttendanceQuery, TimeAttendanceState } from '../shared/timeAttendance'
import type {
  AppSettings,
  Cancellable,
  Employee,
  EmployeeImport,
  EmployeeListSelection,
  AttendancePeriod,
  IpcResult,
  MatchedRow,
  MatchResult,
  MessagePreview,
  RunProgress,
  RunRowState,
  RunSummary,
  PdfFolderSelection,
  SenderProfile,
  SettingsStatus
} from '../shared/types'

/**
 * The whole surface the renderer is given. Every entry is a named function
 * over a fixed channel โ€” the renderer can never reach `ipcRenderer` itself,
 * and never sees Node.
 */
const api = {
  pcSetup: {
    inspectComputer: (): Promise<PcAssetReview> => ipcRenderer.invoke('pc-setup:inspect-computer'),
    saveComputer: (input:PcAssetSave): Promise<PcAssetSaved> => ipcRenderer.invoke('pc-setup:save-computer',input),
    status: (): Promise<PcState> => ipcRenderer.invoke('pc-setup:status'),
    start: (job: PcRequest): Promise<void> => ipcRenderer.invoke('pc-setup:start', job),
    restart: (): Promise<void> => ipcRenderer.invoke('pc-setup:restart')
  },
  remoteSupport: {
    setupUrl: (): Promise<string | null> => ipcRenderer.invoke('support:setup-url'),
    installed: (): Promise<boolean> => ipcRenderer.invoke('support:installed'),
    start: (code?: string): Promise<IpcResult<void>> => ipcRenderer.invoke('support:start', code)
  },
  profileVpn: {
    onProgress: (receive: (active: VpnProgress[]) => void): (() => void) => {
      let fresh = true
      const listener = (_event: Electron.IpcRendererEvent, active: VpnProgress[]) => {
        fresh = false
        receive(active)
      }
      ipcRenderer.on('profile-vpn:progress', listener)
      void ipcRenderer.invoke('profile-vpn:progress-snapshot').then(active => { if (fresh) receive(active) }).catch(() => {})
      return () => { fresh = false; ipcRenderer.removeListener('profile-vpn:progress', listener) }
    },
    onUsernameRequest: (receive: (id: string | null) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, id: string | null) => receive(id)
      ipcRenderer.on('profile-vpn:request-username', listener)
      return () => { ipcRenderer.removeListener('profile-vpn:request-username', listener) }
    },
    answerUsername: (id: string, name: string | null): Promise<void> => ipcRenderer.invoke('profile-vpn:answer-username', id, name),
    status: (): Promise<IpcResult<ProfileVpnState>> => ipcRenderer.invoke('profile-vpn:status'),
    setup: (username: string): Promise<IpcResult<ProfileVpnState>> => ipcRenderer.invoke('profile-vpn:setup', username),
    connect: (username?: string): Promise<IpcResult<ProfileVpnState>> => ipcRenderer.invoke('profile-vpn:connect', username),
    disconnect: (): Promise<IpcResult<ProfileVpnState>> => ipcRenderer.invoke('profile-vpn:disconnect')
  },
  networkMonitor: {
    source:():Promise<IpcResult<NetworkDataSource>>=>ipcRenderer.invoke('network-monitor:source'),
    setSource:(source:NetworkDataSourceId):Promise<IpcResult<NetworkDataSource>>=>ipcRenderer.invoke('network-monitor:set-source',source),
    connection:():Promise<IpcResult<NetworkConnection>>=>ipcRenderer.invoke('network-monitor:connection'),
    setConnection:(mode:DevNetworkMode):Promise<IpcResult<NetworkConnection>>=>ipcRenderer.invoke('network-monitor:set-connection',mode),
    connectVpn:():Promise<IpcResult<OfficeVpnResult>>=>ipcRenderer.invoke('network-monitor:connect-vpn'),
    disconnectVpn:():Promise<IpcResult<OfficeVpnResult>>=>ipcRenderer.invoke('network-monitor:disconnect-vpn'),
    hpeRestart:(id:number,rowVersion:number):Promise<IpcResult<{message:string}>>=>ipcRenderer.invoke('network-monitor:hpe','restart',{id,rowVersion,confirmed:true}),
    hpeConnect:(input:{email:string;password:string;otp:string}):Promise<IpcResult<HpeState>>=>ipcRenderer.invoke('network-monitor:hpe','connect',input),
    live: (rescan = false): Promise<IpcResult<NetworkLiveState>> => ipcRenderer.invoke('network-monitor:live',rescan),
    manage: (id: number): Promise<IpcResult<void>> => ipcRenderer.invoke('network-monitor:manage',id),
    state: (): Promise<IpcResult<NetworkAgentState>> => ipcRenderer.invoke('network-monitor:state'),
    start: (): Promise<IpcResult<NetworkAgentState>> => ipcRenderer.invoke('network-monitor:start'),
    stop: (): Promise<IpcResult<NetworkAgentState>> => ipcRenderer.invoke('network-monitor:stop')
  },
  dataService: {
    list: (): Promise<DataServiceResult<DataServiceTarget[]>> => ipcRenderer.invoke('data-service:list'),
    command: (id: string): Promise<DataServiceResult<DataServiceCommand>> => ipcRenderer.invoke('data-service:command', id),
    restart: ({ collectorId, generation, password }: DataServiceRestartInput): Promise<DataServiceResult<DataServiceRestartReceipt>> =>
      ipcRenderer.invoke('data-service:restart', collectorId, generation, password),
    changeCredentials: ({ collectorId, generation, password, username, newPassword }: DataServiceCredentialInput): Promise<DataServiceResult<DataServiceRestartReceipt>> =>
      ipcRenderer.invoke('data-service:credentials', collectorId, generation, password, username, newPassword)
  },
  // --- application sign-in ------------------------------------------------
  // The password only travels renderer -> main and the JWT never comes back.
  auth: {
    session: (): Promise<IpcResult<AuthSession | null>> => ipcRenderer.invoke('auth:session'),

    login: (request: LoginRequest): Promise<IpcResult<AuthSession>> =>
      ipcRenderer.invoke('auth:login', request),

    connections: (): Promise<Array<{ name: string; ready: boolean; detail: string; hpeLoginEmail?: string }>> => ipcRenderer.invoke('auth:connections'),
    rememberLogin: (password: string): Promise<IpcResult<null>> => ipcRenderer.invoke('auth:remember-login', password),
    logout: (): Promise<IpcResult<null>> => ipcRenderer.invoke('auth:logout')
  },

  profile: {
    photo: (employeeId: string): Promise<IpcResult<string | null>> => ipcRenderer.invoke('profile:photo', employeeId),
    leaveRecords: (employeeId: string): Promise<IpcResult<EmployeeLeaveRecord[]>> => ipcRenderer.invoke('profile:leave-records', employeeId),
    leaveBalance: (employeeId: string): Promise<IpcResult<EmployeeLeaveBalance[]>> =>
      ipcRenderer.invoke('profile:leave-balance', employeeId),
    attendanceMonth: (employeeId: string, month: string): Promise<IpcResult<AttendanceEmployee | null>> =>
      ipcRenderer.invoke('profile:attendance-month', employeeId, month)
  },

  timeAttendance: {
    settings: (terminalId?:string): Promise<IpcResult<{ settings: TerminalSettings; state: TimeAttendanceState; terminals?:AttendanceTerminal[]; readOnly?:boolean }>> => ipcRenderer.invoke('time-attendance:settings',terminalId),
    records: (query: TimeAttendanceQuery): Promise<IpcResult<TimeAttendancePage>> => ipcRenderer.invoke('time-attendance:records', query),
    test: (request: TerminalRequest): Promise<IpcResult<TimeAttendanceState>> => ipcRenderer.invoke('time-attendance:test', request),
    sync: (request: TerminalRequest): Promise<IpcResult<TimeAttendanceState>> => ipcRenderer.invoke('time-attendance:sync', request),
    start: (request: TerminalRequest): Promise<IpcResult<TimeAttendanceState>> => ipcRenderer.invoke('time-attendance:start', request),
    stop: (): Promise<IpcResult<TimeAttendanceState>> => ipcRenderer.invoke('time-attendance:stop'),
    export: (query: TimeAttendanceQuery): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string; records: number }>> => ipcRenderer.invoke('time-attendance:export', query),
    onStateChanged: (listener: (state: TimeAttendanceState) => void): (() => void) => {
      const handle = (_event: unknown, state: TimeAttendanceState): void => listener(state)
      ipcRenderer.on('time-attendance:state-changed', handle)
      return () => { ipcRenderer.off('time-attendance:state-changed', handle) }
    }
  },
  attendance: {
    periods: (): Promise<IpcResult<AttendanceRecordPeriod[]>> => ipcRenderer.invoke('attendance:periods'),
    records: (period: Pick<AttendanceRecordPeriod, 'startDate' | 'endDate'>): Promise<IpcResult<AttendanceRecordSet>> =>
      ipcRenderer.invoke('attendance:records', period),
    mailRecords: (period: Pick<AttendanceRecordPeriod, 'startDate' | 'endDate'>): Promise<IpcResult<AttendanceRecordSet>> =>
      ipcRenderer.invoke('attendance:mail-records', period),
    generatePdfs: (request: {
      period: AttendanceRecordPeriod
      employees: AttendancePdfEmployee[]
    }): Promise<IpcResult<AttendancePdfBatch>> => ipcRenderer.invoke('attendance:generate-pdfs', request)
  },

  selectEmployeeList: (): Promise<IpcResult<Cancellable<EmployeeListSelection>>> =>
    ipcRenderer.invoke('dialog:select-employee-list'),

  selectPdfFolder: (): Promise<IpcResult<Cancellable<PdfFolderSelection>>> =>
    ipcRenderer.invoke('dialog:select-pdf-folder'),

  importEmployees: (
    path: string,
    options?: { employeeIdRequired?: boolean }
  ): Promise<IpcResult<EmployeeImport>> =>
    ipcRenderer.invoke('employees:import', path, options ?? {}),

  runMatch: (folder: string, employees: Employee[]): Promise<IpcResult<MatchResult>> =>
    ipcRenderer.invoke('matching:run', folder, employees),

  listSenderProfiles: (): Promise<
    IpcResult<{ profiles: SenderProfile[]; defaultProfileId: string }>
  > => ipcRenderer.invoke('template:profiles'),

  previewMessage: (
    profileId: string,
    period: AttendancePeriod,
    recipientName: string
  ): Promise<IpcResult<MessagePreview>> =>
    ipcRenderer.invoke('template:preview', profileId, period, recipientName),

  readSettings: (): Promise<IpcResult<AppSettings>> => ipcRenderer.invoke('settings:read'),

  writeSettings: (patch: Partial<AppSettings>): Promise<IpcResult<AppSettings>> =>
    ipcRenderer.invoke('settings:write', patch),

  canStoreSecrets: (): Promise<IpcResult<boolean>> =>
    ipcRenderer.invoke('settings:can-store-secrets'),

  // --- mail server ---------------------------------------------------------
  // The password only ever travels renderer -> main. Nothing reads it back.

  settingsStatus: (): Promise<IpcResult<SettingsStatus>> => ipcRenderer.invoke('smtp:status'),

  saveSettings: (
    patch: Partial<AppSettings>,
    password: string | null
  ): Promise<IpcResult<SettingsStatus>> =>
    ipcRenderer.invoke('smtp:save', patch, password),

  verifyMailServer: (
    password: string | null
  ): Promise<IpcResult<{ verifiedAt: string }>> => ipcRenderer.invoke('smtp:verify', password),

  // --- the run -------------------------------------------------------------
  // Main drives the loop. The renderer starts it and listens; it never paces
  // the sending itself, so no interface event can put two messages in flight.

  startRun: (args: {
    folder: string
    rows: MatchedRow[]
    profileId: string
  }): Promise<IpcResult<RunSummary>> => ipcRenderer.invoke('run:start', args),

  stopRun: (): Promise<IpcResult<null>> => ipcRenderer.invoke('run:stop'),

  sendOneAgain: (args: {
    folder: string
    row: MatchedRow
    profileId: string
  }): Promise<IpcResult<{ sent: boolean; message?: string; detail?: string }>> =>
    ipcRenderer.invoke('run:send-one', args),

  alreadySent: (): Promise<IpcResult<{ employeeIds: string[]; running: boolean }>> =>
    ipcRenderer.invoke('run:already-sent'),

  /** Lifts the close guard: a record of the run now exists outside the app. */
  reportSaved: (): Promise<IpcResult<null>> => ipcRenderer.invoke('run:report-saved'),

  // --- the report ----------------------------------------------------------

  saveReport: (args: {
    match: MatchResult
    runRows: Record<string, RunRowState>
    summary: RunSummary | null
    senderName: string
    senderEmail: string
  }): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> =>
    ipcRenderer.invoke('report:save', args),

  revealInFolder: (path: string): Promise<IpcResult<null>> =>
    ipcRenderer.invoke('report:reveal', path),

  // --- the blank employee list --------------------------------------------

  /** Writes the template wherever the operator points the save dialog. */
  saveEmployeeListTemplate: (): Promise<
    IpcResult<{ canceled: true } | { canceled: false; path: string }>
  > => ipcRenderer.invoke('template-file:save-employee-list'),

  // --- company directory --------------------------------------------------
  // The main process owns both the database and the authenticated session.
  organization: {
    onWorkforceChanged: (listener:()=>void):(()=>void)=>{
      const changed=():void=>listener()
      ipcRenderer.on('organization:presence-changed',changed)
      ipcRenderer.send('organization:presence-watch',true)
      return ()=>{ipcRenderer.removeListener('organization:presence-changed',changed);ipcRenderer.send('organization:presence-watch',false)}
    },
    summary: (force = false): Promise<IpcResult<OrganizationSummary>> =>
      ipcRenderer.invoke('organization:summary', force),

    employees: (force = false): Promise<IpcResult<StoredEmployee[]>> =>
      ipcRenderer.invoke('organization:employees', force),

    workforcePresence: (force = false): Promise<IpcResult<WorkforcePresenceSummary>> =>
      ipcRenderer.invoke('organization:workforce-presence', force),

    syncEmployees: (): Promise<IpcResult<EmployeeSyncSummary>> =>
      ipcRenderer.invoke('organization:sync-employees'),

    catalog: (force = false): Promise<IpcResult<OrganizationCatalog>> =>
      ipcRenderer.invoke('organization:catalog', force),

    setAssignment: (request: ManualAssignmentRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke('organization:set-assignment', request),

    clearAssignment: (employeeId: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke('organization:clear-assignment', employeeId),

    setManager: (request: ReportingLineRequest): Promise<IpcResult<null>> =>
      ipcRenderer.invoke('organization:set-manager', request),

    crossCompanyAssignments: (
      employeeId?: string
    ): Promise<IpcResult<CrossCompanyAssignment[]>> =>
      ipcRenderer.invoke('organization:cross-company-list', employeeId),

    addCrossCompanyAssignment: (
      request: CrossCompanyAssignmentRequest
    ): Promise<IpcResult<{ id: string }>> =>
      ipcRenderer.invoke('organization:cross-company-add', request),

    removeCrossCompanyAssignment: (id: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke('organization:cross-company-remove', id)
  },

  // --- Document Mail Sender ------------------------------------------------
  // The second HR tool. It shares the run-progress channel below, because only
  // one run happens at a time whichever tool started it, and shares nothing
  // else: its own record of who has been sent, its own report.

  documents: {
    selectFolder: (): Promise<IpcResult<Cancellable<PdfFolderSelection>>> =>
      ipcRenderer.invoke('documents:select-folder'),

    match: (folder: string, employees: Employee[]): Promise<IpcResult<DocumentMatchResult>> =>
      ipcRenderer.invoke('documents:match', folder, employees),

    preview: (
      profileId: string,
      recipientName: string,
      draft: DocumentMessageDraft
    ): Promise<IpcResult<DocumentPreview>> =>
      ipcRenderer.invoke('documents:preview', profileId, recipientName, draft),

    startRun: (args: {
      folder: string
      rows: DocumentRow[]
      profileId: string
      draft: DocumentMessageDraft
    }): Promise<IpcResult<RunSummary>> => ipcRenderer.invoke('documents:run-start', args),

    sendOneAgain: (args: {
      folder: string
      row: DocumentRow
      profileId: string
      draft: DocumentMessageDraft
    }): Promise<IpcResult<{ sent: boolean; message?: string; detail?: string }>> =>
      ipcRenderer.invoke('documents:send-one', args),

    alreadySent: (): Promise<IpcResult<{ employeeIds: string[]; running: boolean }>> =>
      ipcRenderer.invoke('documents:already-sent'),

    saveReport: (args: {
      match: DocumentMatchResult
      runRows: Record<string, RunRowState>
      summary: RunSummary | null
      subject: string
      senderName: string
      senderEmail: string
    }): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> =>
      ipcRenderer.invoke('documents:save-report', args)
  },

  /**
   * The eM Client signature builder. `previewSignature` returns the XML itself
   * so the screen can show what it is about to write. Save and share rebuild
   * the complete set in main rather than trusting text that crossed the bridge.
   */
  emclient: {
    preview: (request: SignatureRequest): Promise<IpcResult<string>> =>
      ipcRenderer.invoke('emclient:preview', request),

    save: (
      request: SignatureRequest
    ): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> =>
      ipcRenderer.invoke('emclient:save', request),

    share: (request: SignatureShareRequest): Promise<IpcResult<SignatureShareResult>> =>
      ipcRenderer.invoke('emclient:share', request),

    reveal: (path: string): Promise<IpcResult<null>> =>
      ipcRenderer.invoke('emclient:reveal', path)
  },

  /**
   * The stores (TCF ASSET). The renderer has no network of its own: every call
   * here is answered by the main process, which is where the token lives.
   */
  asset: {
    /** Is the stores server there, and can it reach its database? */
    health: (): Promise<IpcResult<AssetHealth>> => ipcRenderer.invoke('asset:health'),

    /** Health, version and who is signed in โ€” everything a screen needs to open. */
    connect: (): Promise<IpcResult<AssetConnection>> => ipcRenderer.invoke('asset:connect'),

    /** The address in use, for the details an operator copies for IT. */
    address: (): Promise<IpcResult<string>> => ipcRenderer.invoke('asset:address'),

    /**
     * One call to the stores API. The screens name a path from the contract
     * (`/items`, `/users/12`); the main process checks it against the list of
     * calls this program makes, and adds the sign-in. A screen still has no
     * network of its own.
     */
    request: <T>(request: AssetRequest): Promise<IpcResult<T>> => ipcRenderer.invoke('asset:request', request),

    export: (request: AssetExportRequest): Promise<IpcResult<{ canceled: true } | { canceled: false; path: string }>> =>
      ipcRenderer.invoke('asset:export', request)
  },

  /** Subscribes to run progress. Returns a function that unsubscribes. */
  onRunProgress: (listener: (progress: RunProgress) => void): (() => void) => {
    const handler = (_event: unknown, progress: RunProgress): void => listener(progress)
    ipcRenderer.on('run:progress', handler)
    return () => {
      ipcRenderer.off('run:progress', handler)
    }
  }
} as const

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)

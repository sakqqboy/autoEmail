import { create } from 'zustand'
import {
  employeeKey,
  type AppError,
  type Employee,
  type EmployeeImport,
  type EmployeeListSelection,
  type MatchResult,
  type MessagePreview,
  type PdfFolderSelection,
  type RunProgress,
  type RunRowState,
  type RunSummary,
  type ScreenId,
  SenderProfile
} from '@shared/types'
import type { OrganizationUnit, StoredEmployee } from '@shared/organization'
import {
  defaultAttendanceMailPeriod,
  type AttendanceEmployee,
  type AttendancePdfEmployee,
  type AttendancePeriod as AttendanceRecordPeriod,
  type AttendanceRecordSet
} from '@shared/attendance'
import { canEnterStep, currentStep, NO_PROGRESS, type Progress } from '@shared/steps'
import { useAuth } from '@renderer/state/auth'

export type AttendanceEmployeeSource = 'file' | 'directory'

export interface AttendanceDirectoryEmployee extends Employee {
  department: string
  team: string
  position: string
}

/**
 * Everything the application knows, for as long as the window is open.
 *
 * There is no database and no file on disk behind this — closing the window
 * discards it, which is the behaviour the brief asks for. Later phases add the
 * matched rows and the run results to this same store.
 */
interface SessionState {
  screen: ScreenId

  employeeList: EmployeeListSelection | null
  employeeImport: EmployeeImport | null
  employeeSource: AttendanceEmployeeSource | null
  directoryEmployees: AttendanceDirectoryEmployee[]
  attendancePeriod: AttendanceRecordPeriod
  attendancePeriods: AttendanceRecordPeriod[]
  attendanceRecords: AttendanceRecordSet | null
  periodsLoading: boolean
  pdfFolder: PdfFolderSelection | null
  matchResult: MatchResult | null

  senderProfiles: SenderProfile[]
  senderProfileId: string | null
  preview: MessagePreview | null
  previewing: boolean

  /** Per-employee state for the current run, keyed by employee ID. */
  runRows: Record<string, RunRowState>
  runActive: boolean
  runStopping: boolean
  /** Which employee is on the wire right now, and where we are in the queue. */
  runCurrent: { employeeKey: string; index: number; total: number } | null
  runSummary: RunSummary | null
  /** Set once a run has finished and the report has not been saved. */
  runUnsaved: boolean

  /** Set while a dialog, a read or a scan is in flight. */
  busy: null | 'employee-list' | 'pdf-folder' | 'match'

  /** The last thing that went wrong, shown as a banner until dismissed. */
  error: AppError | null

  progress: Progress

  goTo: (screen: ScreenId) => void
  loadAttendancePeriods: () => Promise<void>
  selectAttendancePeriod: (period: AttendanceRecordPeriod) => void
  continueFromAttendancePeriod: () => Promise<void>
  generateAttendancePdfs: () => Promise<void>
  runMatch: () => Promise<void>
  loadSenderProfiles: () => Promise<void>
  chooseSender: (id: string) => void
  loadPreview: () => Promise<void>
  startRun: () => Promise<void>
  stopRun: () => Promise<void>
  sendOneAgain: (key: string) => Promise<void>
  applyProgress: (progress: RunProgress) => void
  markReportSaved: () => void
  saveReport: () => Promise<string | null>
  chooseEmployeeList: () => Promise<void>
  reloadEmployeeList: () => Promise<void>
  chooseEmployeeDirectory: () => Promise<void>
  reloadEmployeeDirectory: () => Promise<void>
  setDirectoryEmployeeSelected: (employeeId: string, selected: boolean) => void
  setAllDirectoryEmployeesSelected: (selected: boolean) => void
  choosePdfFolder: () => Promise<void>
  clearEmployeeList: () => void
  clearPdfFolder: () => void
  dismissError: () => void
}

export const useSession = create<SessionState>((set, get) => ({
  screen: 'employee-list',
  employeeList: null,
  employeeImport: null,
  employeeSource: null,
  directoryEmployees: [],
  attendancePeriod: defaultAttendanceMailPeriod(),
  attendancePeriods: [defaultAttendanceMailPeriod()],
  attendanceRecords: null,
  periodsLoading: false,
  pdfFolder: null,
  matchResult: null,
  senderProfiles: [],
  senderProfileId: null,
  preview: null,
  previewing: false,
  runRows: {},
  runActive: false,
  runStopping: false,
  runCurrent: null,
  runSummary: null,
  runUnsaved: false,
  busy: null,
  error: null,
  progress: NO_PROGRESS,

  goTo: (screen) => {
    if (screen === 'settings' || canEnterStep(screen, get().progress)) {
      set({ screen })
    }
  },

  loadSenderProfiles: async () => {
    if (get().senderProfiles.length > 0) return
    const result = await window.api.listSenderProfiles()
    if (!result.ok) {
      set({ error: result.error })
      return
    }
    set({
      senderProfiles: result.value.profiles,
      senderProfileId: get().senderProfileId ?? result.value.defaultProfileId
    })
  },

  chooseSender: (id) => set({ senderProfileId: id, preview: null }),

  /**
   * Builds the real message so the operator can look at it before committing.
   * The period comes from the matched files, so there is nothing to type.
   */
  loadPreview: async () => {
    const { matchResult, senderProfileId } = get()
    if (!matchResult?.period) return

    if (!senderProfileId) {
      await get().loadSenderProfiles()
    }
    const profileId = get().senderProfileId
    if (!profileId) return

    // Every message now greets its recipient by name, so the preview has to be
    // of somebody real — the first person who will actually be sent.
    const firstReady = matchResult.rows.find((row) => row.status === 'READY')
    const recipientName = firstReady?.employee.fullName ?? ''

    set({ previewing: true, error: null })
    const result = await window.api.previewMessage(
      profileId,
      matchResult.period,
      recipientName
    )

    if (!result.ok) {
      set({ previewing: false, preview: null, error: result.error })
      return
    }
    set({ previewing: false, preview: result.value })
  },

  /**
   * Starts the run and waits for it to finish.
   *
   * Progress arrives separately, as events from the main process — this only
   * kicks it off and records the summary. The renderer never paces the loop.
   */
  startRun: async () => {
    const { pdfFolder, matchResult, senderProfileId, runActive } = get()
    if (runActive || !pdfFolder || !matchResult || !senderProfileId) return

    const rows = matchResult.rows.filter((row) => row.status === 'READY')
    if (rows.length === 0) return

    const waiting: Record<string, RunRowState> = {}
    for (const row of rows) waiting[employeeKey(row.employee)] = { status: 'waiting' }

    set({
      runActive: true,
      runStopping: false,
      runRows: waiting,
      runCurrent: null,
      runSummary: null,
      error: null,
      screen: 'send',
      progress: { ...get().progress, hasSent: true }
    })

    const result = await window.api.startRun({
      folder: pdfFolder.path,
      rows,
      profileId: senderProfileId
    })

    if (!result.ok) {
      set({ runActive: false, runStopping: false, runCurrent: null, runRows: {}, error: result.error })
      return
    }

    set({
      runActive: false,
      runStopping: false,
      runCurrent: null,
      runSummary: result.value,
      runUnsaved: true,
      screen: 'results'
    })
  },

  stopRun: async () => {
    if (!get().runActive) return
    set({ runStopping: true })
    await window.api.stopRun()
  },

  /** Sends one previously failed employee, on an explicit click. */
  sendOneAgain: async (key) => {
    const { pdfFolder, matchResult, senderProfileId, runActive } = get()
    if (runActive || !pdfFolder || !matchResult || !senderProfileId) return

    const row = matchResult.rows.find((r) => employeeKey(r.employee) === key)
    if (!row) return

    set((state) => ({
      runRows: { ...state.runRows, [key]: { status: 'sending' } },
      error: null
    }))

    const result = await window.api.sendOneAgain({
      folder: pdfFolder.path,
      row,
      profileId: senderProfileId
    })

    if (!result.ok) {
      set((state) => ({
        runRows: {
          ...state.runRows,
          [key]: { status: 'failed', message: result.error.message, detail: result.error.detail }
        }
      }))
      return
    }

    const at = new Date().toISOString()
    set((state) => ({
      runRows: {
        ...state.runRows,
        [key]: result.value.sent
          ? { status: 'sent', at }
          : {
              status: 'failed',
              at,
              message: result.value.message ?? 'The email could not be sent.',
              detail: result.value.detail
            }
      },
      runUnsaved: true,
      runSummary: state.runSummary ? reconcile(state.runSummary, key, result.value.sent) : null
    }))
  },

  /**
   * Applies one progress event from the main process.
   *
   * Both tools listen to one channel, so the first thing to do is check the
   * event is ours. Only one run happens at a time, but a late event from a run
   * that has just finished must not be written into the other tool's rows.
   */
  applyProgress: (progress) => {
    if (progress.tool !== 'attendance') return

    if (progress.type === 'stopped') {
      set({ runStopping: false })
      return
    }

    const { employeeKey: key, index, total } = progress

    if (progress.type === 'sending') {
      set((state) => ({
        runCurrent: { employeeKey: key, index, total },
        runRows: { ...state.runRows, [key]: { status: 'sending' } }
      }))
      return
    }

    if (progress.type === 'sent') {
      set((state) => ({
        runRows: { ...state.runRows, [key]: { status: 'sent', at: progress.at } }
      }))
      return
    }

    set((state) => ({
      runRows: {
        ...state.runRows,
        [key]: {
          status: 'failed',
          at: progress.at,
          message: progress.message,
          detail: progress.detail
        }
      }
    }))
  },

  /** Opens the save dialog and writes the report. Returns where it went. */
  saveReport: async () => {
    const { matchResult, runRows, runSummary, senderProfiles, senderProfileId } = get()
    if (!matchResult) return null

    const profile = senderProfiles.find((entry) => entry.id === senderProfileId)

    const result = await window.api.saveReport({
      match: matchResult,
      runRows,
      summary: runSummary,
      senderName: profile?.displayName ?? '',
      senderEmail: profile?.email ?? ''
    })

    if (!result.ok) {
      set({ error: result.error })
      return null
    }
    if (result.value.canceled) return null

    set({ runUnsaved: false })
    return result.value.path
  },

  markReportSaved: () => {
    void window.api.reportSaved()
    set({ runUnsaved: false })
  },

  runMatch: async () => {
    const { pdfFolder, employeeImport } = get()
    if (!pdfFolder || !employeeImport) return

    set({ busy: 'match', error: null })
    const result = await window.api.runMatch(pdfFolder.path, employeeImport.employees)

    if (!result.ok) {
      set({ busy: null, error: result.error, matchResult: null })
      return
    }

    set({
      busy: null,
      matchResult: result.value,
      preview: null,
      progress: { ...get().progress, hasMatched: true, hasSent: false },
      screen: 'match'
    })
  },

  chooseEmployeeList: async () => {
    set({ busy: 'employee-list', error: null })

    const chosen = await window.api.selectEmployeeList()
    if (!chosen.ok) {
      set({ busy: null, error: chosen.error })
      return
    }
    if (chosen.value.canceled) {
      set({ busy: null })
      return
    }

    const { canceled: _canceled, ...selection } = chosen.value
    await loadList(set, get, selection)
  },

  /** Re-reads the same file, for after the operator has fixed it in Excel. */
  reloadEmployeeList: async () => {
    const selection = get().employeeList
    if (!selection) return
    set({ busy: 'employee-list', error: null })
    await loadList(set, get, selection)
  },

  loadAttendancePeriods: async () => {
    if (get().periodsLoading) return
    set({ periodsLoading: true, error: null })
    const result = await window.api.attendance.periods()
    if (!result.ok) {
      set({ periodsLoading: false, error: result.error })
      return
    }
    const selected = get().attendancePeriod
    const periods = result.value.some((period) => period.key === selected.key)
      ? result.value
      : [selected, ...result.value]
    set({ periodsLoading: false, attendancePeriods: periods })
  },

  selectAttendancePeriod: (period) => set({
    attendancePeriod: period,
    attendanceRecords: null,
    employeeList: null,
    employeeImport: null,
    employeeSource: null,
    directoryEmployees: [],
    pdfFolder: null,
    matchResult: null,
    preview: null,
    runRows: {},
    runSummary: null,
    progress: { ...NO_PROGRESS },
    screen: 'employee-list'
  }),

  continueFromAttendancePeriod: async () => {
    const period = get().attendancePeriod
    set({ busy: 'employee-list', error: null })
    const records = await window.api.attendance.mailRecords(period)
    if (!records.ok) {
      set({ busy: null, error: records.error })
      return
    }
    await loadDirectory(set, get)
    const state = get()
    if (state.employeeSource !== 'directory' || !state.employeeImport) return
    set({
      attendanceRecords: records.value,
      busy: null,
      progress: {
        ...state.progress,
        hasEmployeeList: true,
        hasPdfFolder: state.employeeImport.employees.length > 0,
        hasMatched: false,
        hasSent: false
      },
      screen: 'pdf-folder'
    })
  },

  generateAttendancePdfs: async () => {
    const state = get()
    if (!state.employeeImport || !state.attendanceRecords) return
    const selected = state.employeeImport.employees
    if (selected.length === 0) return
    set({ busy: 'match', error: null })

    const reports: AttendancePdfEmployee[] = selected.map((employee) => ({
      employee,
      attendance: attendanceForEmployee(employee, state.attendanceRecords!, state.directoryEmployees)
    }))
    const generated = await window.api.attendance.generatePdfs({
      period: state.attendancePeriod,
      employees: reports
    })
    if (!generated.ok) {
      set({ busy: null, error: generated.error, matchResult: null })
      return
    }

    const files = new Map(generated.value.files.map((file) => [file.employeeKey, file]))
    const period = { start: state.attendancePeriod.startDate, end: state.attendancePeriod.endDate }
    const rows: MatchResult['rows'] = selected.map((employee) => {
      const file = files.get(employeeKey(employee))
      const pdf = file ? {
        fileName: file.fileName,
        employeeId: employee.employeeId,
        descriptor: employee.fullName,
        period
      } : null
      return {
        employee,
        status: pdf ? 'READY' as const : 'MISSING_PDF' as const,
        pdf,
        candidates: pdf ? [pdf] : [],
        reason: pdf ? '' : 'The PDF could not be generated.'
      }
    })
    const counts: MatchResult['counts'] = {
      READY: rows.filter((row) => row.status === 'READY').length,
      MISSING_PDF: rows.filter((row) => row.status === 'MISSING_PDF').length,
      INVALID_PDF_FILENAME: 0,
      DUPLICATE_PDF: 0,
      NAME_MISMATCH: 0,
      SENT: 0,
      FAILED: 0
    }
    set({
      busy: null,
      pdfFolder: { path: generated.value.folder, pdfCount: generated.value.files.length },
      matchResult: {
        rows,
        orphans: [],
        unparsed: [],
        period,
        mixedPeriods: [period],
        counts,
        totalPdfs: generated.value.files.length
      },
      preview: null,
      progress: { ...state.progress, hasMatched: true, hasSent: false },
      screen: 'match'
    })
  },

  chooseEmployeeDirectory: async () => {
    set({ busy: 'employee-list', error: null })
    await loadDirectory(set, get)
  },

  reloadEmployeeDirectory: async () => {
    set({ busy: 'employee-list', error: null })
    await loadDirectory(set, get)
  },

  setDirectoryEmployeeSelected: (id, selected) => {
    const current = get()
    if (current.employeeSource !== 'directory' || !current.employeeImport) return
    const keys = new Set(current.employeeImport.employees.map(employeeKey))
    if (selected) keys.add(id)
    else keys.delete(id)
    applyDirectorySelection(set, get, keys)
  },

  setAllDirectoryEmployeesSelected: (selected) => {
    const keys = selected
      ? new Set(get().directoryEmployees.map(employeeKey))
      : new Set<string>()
    applyDirectorySelection(set, get, keys)
  },

  choosePdfFolder: async () => {
    set({ busy: 'pdf-folder', error: null })
    const result = await window.api.selectPdfFolder()
    if (!result.ok) {
      set({ busy: null, error: result.error })
      return
    }
    if (result.value.canceled) {
      set({ busy: null })
      return
    }

    const { canceled: _canceled, ...selection } = result.value
    // Deliberately stays on this screen rather than jumping to step 3: matching
    // has not run yet, and landing on an empty results table would be a lie.
    set({
      busy: null,
      pdfFolder: selection,
      progress: { ...get().progress, hasPdfFolder: true },
      screen: 'pdf-folder'
    })
  },

  /**
   * Dropping a source invalidates everything downstream of it, so no later
   * phase can leave a stale match on screen.
   */
  clearEmployeeList: () =>
    set({
      employeeList: null,
      employeeImport: null,
      employeeSource: null,
      directoryEmployees: [],
      pdfFolder: null,
      matchResult: null,
      progress: { ...NO_PROGRESS },
      screen: 'employee-list'
    }),

  clearPdfFolder: () =>
    set((state) => {
      const progress: Progress = {
        ...state.progress,
        hasPdfFolder: false,
        hasMatched: false,
        hasSent: false
      }
      return { pdfFolder: null, matchResult: null, progress, screen: currentStep(progress) }
    }),

  dismissError: () => set({ error: null })
}))

type Set = (partial: Partial<SessionState>) => void
type Get = () => SessionState

/**
 * Reads and validates the chosen file.
 *
 * A file that produced no usable employees does not count as progress — the
 * operator cannot move on to the PDF folder until at least one row survives
 * validation, because there would be nothing to match.
 */
async function loadList(set: Set, get: Get, selection: EmployeeListSelection): Promise<void> {
  const imported = await window.api.importEmployees(selection.path)

  if (!imported.ok) {
    set({
      busy: null,
      error: imported.error,
      employeeList: selection,
      employeeImport: null,
      matchResult: null,
      progress: { ...NO_PROGRESS }
    })
    return
  }

  const usable = imported.value.employees.length > 0
  const progress: Progress = usable
    ? { ...get().progress, hasEmployeeList: true }
    : { ...NO_PROGRESS }

  // Stays on this screen either way: the operator reviews what was read before
  // moving on, and if nothing was usable they need to see why.
  set({
    busy: null,
    employeeList: selection,
    employeeImport: imported.value,
    employeeSource: 'file',
    directoryEmployees: [],
    // A different list means any existing match is stale.
    matchResult: null,
    progress,
    screen: 'employee-list'
  })
}

const DIRECTORY_SELECTION_PREFIX = 'tcf.attendance.directory-selection.v1'

function directorySelectionKey(): string {
  const employeeId = useAuth.getState().session?.user.employeeId ?? 'unknown'
  return `${DIRECTORY_SELECTION_PREFIX}.${employeeId.toLocaleUpperCase()}`
}

function readDirectorySelection(): string[] | null {
  try {
    const value = localStorage.getItem(directorySelectionKey())
    if (value === null) return null
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((entry) => typeof entry === 'string') ? parsed : null
  } catch {
    return null
  }
}

function saveDirectorySelection(ids: readonly string[]): void {
  try {
    localStorage.setItem(directorySelectionKey(), JSON.stringify(ids))
  } catch {
    // The current selection still works when persistent browser storage is unavailable.
  }
}

function compareDirectoryText(left: string, right: string): number {
  return left.localeCompare(right, 'en', { sensitivity: 'base', numeric: true })
}

function directoryPlacement(
  person: StoredEmployee,
  byId: ReadonlyMap<string, OrganizationUnit>
): { department: string; team: string } {
  const seen = new Set<string>()
  let unit = person.organizationUnitId ? byId.get(person.organizationUnitId) : undefined
  let department = ''
  let team = ''
  while (unit && !seen.has(unit.id)) {
    seen.add(unit.id)
    if (!team && unit.type === 'TEAM') team = unit.name.trim()
    if (!department && unit.type === 'DEPARTMENT') department = unit.name.trim()
    unit = unit.parentId ? byId.get(unit.parentId) : undefined
  }
  if (!department) department = person.externalDepartment?.trim() ||
    (person.organizationUnitType === 'DEPARTMENT' ? person.organizationUnitName?.trim() : '') ||
    'No department'
  if (!team) team = person.organizationUnitType === 'TEAM'
    ? person.organizationUnitName?.trim() || 'No team'
    : 'No team'
  return { department, team }
}

async function loadDirectory(set: Set, get: Get): Promise<void> {
  const [result, catalog] = await Promise.all([
    window.api.organization.employees(),
    window.api.organization.catalog()
  ])
  if (!result.ok) {
    set({ busy: null, error: result.error })
    return
  }

  const active = result.value.filter((person) => person.isActive)
  const issues: EmployeeImport['issues'] = []
  const employees: AttendanceDirectoryEmployee[] = []
  const units = catalog.ok ? catalog.value.units : []
  const unitsById = new Map(units.map((unit) => [unit.id, unit]))
  for (const [index, person] of active.entries()) {
    const sourceRow = index + 1
    const employeeId = person.employeeCode?.trim() ?? ''
    const email = person.email?.trim() ?? ''
    const fullName = person.fullName.trim()
    if (!employeeId) issues.push({ sourceRow, severity: 'error', field: 'employeeId', message: 'Employee ID is missing.' })
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      issues.push({ sourceRow, severity: 'error', field: 'email', message: email ? 'Email address is not valid.' : 'Email address is missing.', value: email || undefined })
    }
    if (!fullName) issues.push({ sourceRow, severity: 'error', field: 'name', message: 'Employee name is missing.' })
    if (!employeeId || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !fullName) continue
    const placement = directoryPlacement(person, unitsById)
    employees.push({
      sourceRow,
      employeeId,
      email,
      fullName,
      firstName: person.firstName.trim() || fullName.split(/\s+/)[0] || fullName,
      lastName: person.lastName.trim(),
      department: placement.department,
      team: placement.team,
      position: person.positionName?.trim() || person.externalPosition?.trim() || 'No position'
    })
  }
  employees.sort((left, right) =>
    compareDirectoryText(left.department, right.department) ||
    compareDirectoryText(left.team, right.team) ||
    compareDirectoryText(left.position, right.position) ||
    compareDirectoryText(left.fullName, right.fullName))

  const remembered = readDirectorySelection()
  const selectedIds = remembered === null
    ? new Set(employees.map(employeeKey))
    : new Set(remembered)
  const selected = employees.filter((employee) => selectedIds.has(employeeKey(employee)))
  const employeeImport: EmployeeImport = {
    employees: selected,
    issues,
    totalRows: active.length,
    columns: { employeeId: 'Employee Directory', email: 'Employee Directory', name: 'Employee Directory' },
    fileName: 'Employee Directory'
  }
  const progress: Progress = {
    ...get().progress,
    hasEmployeeList: true,
    hasPdfFolder: selected.length > 0,
    hasMatched: false,
    hasSent: false
  }
  set({
    busy: null,
    employeeList: { path: 'system://employee-directory', fileName: 'Employee Directory', size: 0 },
    employeeImport,
    employeeSource: 'directory',
    directoryEmployees: employees,
    matchResult: null,
    preview: null,
    progress,
    screen: 'pdf-folder'
  })
}

function applyDirectorySelection(set: Set, get: Get, ids: ReadonlySet<string>): void {
  const state = get()
  if (state.employeeSource !== 'directory' || !state.employeeImport) return
  const employees = state.directoryEmployees.filter((employee) => ids.has(employeeKey(employee)))
  const selectedIds = employees.map(employeeKey)
  saveDirectorySelection(selectedIds)
  set({
    employeeImport: { ...state.employeeImport, employees },
    matchResult: null,
    preview: null,
    progress: {
      ...state.progress,
      hasEmployeeList: true,
      hasPdfFolder: employees.length > 0,
      hasMatched: false,
      hasSent: false
    },
    pdfFolder: null,
    screen: 'pdf-folder'
  })
}

function attendanceForEmployee(
  employee: Employee,
  records: AttendanceRecordSet,
  directory: readonly AttendanceDirectoryEmployee[]
): AttendanceEmployee {
  const keys = new Set([
    employee.employeeId,
    employee.email,
    directory.find((row) => employeeKey(row) === employeeKey(employee))?.employeeId
  ].filter((value): value is string => !!value).map(normalizedEmployeeAlias))
  const found = records.employees.find((record) =>
    [record.id, record.employeeCode].filter((value): value is string => !!value)
      .some((value) => keys.has(normalizedEmployeeAlias(value))))
  if (found) return found

  const row = directory.find((candidate) => employeeKey(candidate) === employeeKey(employee))
  return {
    ...(records.source ? { source: records.source, sourceMessage: records.message ?? null } : {}),
    id: employee.employeeId,
    employeeCode: employee.employeeId,
    name: employee.fullName,
    department: row?.department ?? null,
    team: row?.team ?? null,
    daily: {},
    summary: { daysWorked: 0, daysLate: 0, daysAbsent: 0, totalHours: 0 }
  }
}

function normalizedEmployeeAlias(value: string): string {
  return value.trim().toLocaleLowerCase()
}

/**
 * Moves one employee between the sent and failed lists after a manual send,
 * so the summary on screen stays true to what has actually happened.
 */
function reconcile(summary: RunSummary, key: string, sent: boolean): RunSummary {
  const failed = summary.failed.filter((f) => f.employeeKey !== key)
  return sent
    ? {
        ...summary,
        sent: summary.sent.includes(key) ? summary.sent : [...summary.sent, key],
        failed
      }
    : summary
}

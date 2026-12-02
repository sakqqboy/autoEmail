import { create } from 'zustand'
import {
  employeeKey,
  type AppError,
  type Employee,
  type EmployeeImport,
  type EmployeeListSelection,
  type PdfFolderSelection,
  type RunProgress,
  type RunRowState,
  type RunSummary,
  type ScreenId,
  SenderProfile
} from '@shared/types'
import type { DocumentMatchResult, DocumentPreview } from '@shared/documents'
import { draftProblem } from '@shared/documents'
import type { OrganizationUnit, StoredEmployee } from '@shared/organization'
import { canEnterStep, currentStep, NO_PROGRESS, type Progress } from '@shared/steps'
import { useAuth } from '@renderer/state/auth'

export type DocumentEmployeeSource = 'file' | 'directory'

export interface DocumentDirectoryEmployee extends Employee {
  department: string
  team: string
  position: string
}

/**
 * Everything Document Mail Sender knows, for as long as the window is open.
 *
 * A sibling of `session.ts`, not a generalisation of it. The two stores hold
 * the same *shape* of thing — a list, a folder, a match, a run — and almost
 * none of the same values: one has an attendance period and a month, the other
 * a sentence the operator typed. Merging them would mean every field carrying
 * a note about which tool it belonged to.
 *
 * What they genuinely share lives elsewhere and is shared properly: the send
 * loop, the transport, the record of who has been sent, the report writer.
 */
interface DocumentState {
  screen: ScreenId

  employeeList: EmployeeListSelection | null
  employeeImport: EmployeeImport | null
  employeeSource: DocumentEmployeeSource | null
  directoryEmployees: DocumentDirectoryEmployee[]
  folder: PdfFolderSelection | null
  matchResult: DocumentMatchResult | null

  senderProfiles: SenderProfile[]
  senderProfileId: string | null

  /** The subject line, typed once per run. */
  subject: string
  /** The message itself, typed once per run. Blank lines split paragraphs. */
  body: string
  preview: DocumentPreview | null
  previewing: boolean

  runRows: Record<string, RunRowState>
  runActive: boolean
  runStopping: boolean
  runCurrent: { employeeKey: string; index: number; total: number } | null
  runSummary: RunSummary | null
  runUnsaved: boolean

  busy: null | 'employee-list' | 'folder' | 'match'
  error: AppError | null
  progress: Progress

  goTo: (screen: ScreenId) => void
  chooseEmployeeList: () => Promise<void>
  chooseEmployeeDirectory: () => Promise<void>
  reloadEmployeeDirectory: () => Promise<void>
  setDirectoryEmployeeSelected: (employeeId: string, selected: boolean) => void
  setAllDirectoryEmployeesSelected: (selected: boolean) => void
  clearEmployeeList: () => void
  chooseFolder: () => Promise<void>
  clearFolder: () => void
  runMatch: () => Promise<void>
  loadSenderProfiles: () => Promise<void>
  chooseSender: (id: string) => void
  setSubject: (subject: string) => void
  setBody: (body: string) => void
  loadPreview: () => Promise<void>
  startRun: () => Promise<void>
  stopRun: () => Promise<void>
  sendOneAgain: (key: string) => Promise<void>
  applyProgress: (progress: RunProgress) => void
  saveReport: () => Promise<string | null>
  dismissError: () => void
}

export const useDocuments = create<DocumentState>((set, get) => ({
  screen: 'employee-list',
  employeeList: null,
  employeeImport: null,
  employeeSource: null,
  directoryEmployees: [],
  folder: null,
  matchResult: null,
  senderProfiles: [],
  senderProfileId: null,
  subject: '',
  body: '',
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
    if (screen === 'settings' || canEnterStep(screen, get().progress)) set({ screen })
  },

  // --- the two sources -----------------------------------------------------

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

    // The ID column is optional here: this tool matches on the person's name,
    // so a list that only has names and addresses is a perfectly good list.
    const imported = await window.api.importEmployees(chosen.value.path, {
      employeeIdRequired: false
    })
    if (!imported.ok) {
      set({ busy: null, error: imported.error })
      return
    }

    const { canceled: _canceled, ...selection } = chosen.value
    set({
      busy: null,
      employeeList: selection,
      employeeImport: imported.value,
      employeeSource: 'file',
      directoryEmployees: [],
      // A different list invalidates everything downstream of it.
      matchResult: null,
      preview: null,
      progress: { ...NO_PROGRESS, hasEmployeeList: true },
      screen: 'pdf-folder'
    })
  },

  clearEmployeeList: () =>
    set({
      employeeList: null,
      employeeImport: null,
      employeeSource: null,
      directoryEmployees: [],
      folder: null,
      matchResult: null,
      preview: null,
      progress: NO_PROGRESS,
      screen: 'employee-list'
    }),

  chooseEmployeeDirectory: async () => {
    set({ busy: 'employee-list', error: null })
    await loadDocumentDirectory(set, get)
  },

  reloadEmployeeDirectory: async () => {
    set({ busy: 'employee-list', error: null })
    await loadDocumentDirectory(set, get)
  },

  setDirectoryEmployeeSelected: (id, selected) => {
    const current = get()
    if (current.employeeSource !== 'directory' || !current.employeeImport) return
    const keys = new Set(current.employeeImport.employees.map(employeeKey))
    if (selected) keys.add(id)
    else keys.delete(id)
    applyDocumentDirectorySelection(set, get, keys)
  },

  setAllDirectoryEmployeesSelected: (selected) => {
    const keys = selected
      ? new Set(get().directoryEmployees.map(employeeKey))
      : new Set<string>()
    applyDocumentDirectorySelection(set, get, keys)
  },

  chooseFolder: async () => {
    set({ busy: 'folder', error: null })
    const chosen = await window.api.documents.selectFolder()

    if (!chosen.ok) {
      set({ busy: null, error: chosen.error })
      return
    }
    if (chosen.value.canceled) {
      set({ busy: null })
      return
    }

    const { canceled: _canceled, ...selection } = chosen.value
    set({
      busy: null,
      folder: selection,
      matchResult: null,
      preview: null,
      progress: { ...get().progress, hasPdfFolder: true, hasMatched: false }
    })
  },

  clearFolder: () =>
    set({
      folder: null,
      matchResult: null,
      preview: null,
      progress: { ...get().progress, hasPdfFolder: false, hasMatched: false },
      screen: 'pdf-folder'
    }),

  // --- matching ------------------------------------------------------------

  runMatch: async () => {
    const { folder, employeeImport } = get()
    if (!folder || !employeeImport) return

    set({ busy: 'match', error: null })
    const result = await window.api.documents.match(folder.path, employeeImport.employees)

    if (!result.ok) {
      set({ busy: null, error: result.error })
      return
    }

    set({
      busy: null,
      matchResult: result.value,
      progress: { ...get().progress, hasMatched: true },
      screen: 'match'
    })
  },

  // --- the message ---------------------------------------------------------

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

  // Typing invalidates the preview: it is a preview of these words.
  setSubject: (subject) => set({ subject, preview: null }),
  setBody: (body) => set({ body, preview: null }),

  loadPreview: async () => {
    const { matchResult, subject, body } = get()
    if (!matchResult || draftProblem({ subject, body }) !== null) return

    if (!get().senderProfileId) await get().loadSenderProfiles()
    const profileId = get().senderProfileId
    if (!profileId) return

    // Of somebody real — the first person who will actually be sent — because
    // the greeting names them. Everything below the greeting is identical in
    // every message, which is what makes one preview a preview of all of them.
    const first = matchResult.rows.find((row) => row.status === 'READY')

    set({ previewing: true, error: null })
    const result = await window.api.documents.preview(profileId, first?.employee.fullName ?? '', {
      subject,
      body
    })

    if (!result.ok) {
      set({ previewing: false, preview: null, error: result.error })
      return
    }
    set({ previewing: false, preview: result.value })
  },

  // --- the run -------------------------------------------------------------

  startRun: async () => {
    const { folder, matchResult, senderProfileId, subject, body, runActive } = get()
    if (runActive || !folder || !matchResult || !senderProfileId) return
    if (draftProblem({ subject, body }) !== null) return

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

    const result = await window.api.documents.startRun({
      folder: folder.path,
      rows,
      profileId: senderProfileId,
      draft: { subject, body }
    })

    if (!result.ok) {
      set({ runActive: false, runStopping: false, runCurrent: null, error: result.error })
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

  sendOneAgain: async (key) => {
    const { folder, matchResult, senderProfileId, subject, body, runActive } = get()
    if (runActive || !folder || !matchResult || !senderProfileId) return

    const row = matchResult.rows.find((r) => employeeKey(r.employee) === key)
    if (!row) return

    set((state) => ({
      runRows: { ...state.runRows, [key]: { status: 'sending' } },
      error: null
    }))

    const result = await window.api.documents.sendOneAgain({
      folder: folder.path,
      row,
      profileId: senderProfileId,
      draft: { subject, body }
    })

    if (!result.ok) {
      set((state) => ({
        runRows: {
          ...state.runRows,
          [key]: {
            status: 'failed',
            message: result.error.message,
            detail: result.error.detail
          }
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
      runUnsaved: true
    }))
  },

  /**
   * Applies one progress event.
   *
   * Both tools listen to one channel, so the first thing to do is check the
   * event is ours — see `ToolId` in shared/types.ts.
   */
  applyProgress: (progress) => {
    if (progress.tool !== 'documents') return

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

  // --- the record ----------------------------------------------------------

  saveReport: async () => {
    const { matchResult, runRows, runSummary, senderProfiles, senderProfileId, subject } =
      get()
    if (!matchResult) return null

    const profile = senderProfiles.find((entry) => entry.id === senderProfileId)

    const result = await window.api.documents.saveReport({
      match: matchResult,
      runRows,
      summary: runSummary,
      subject,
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

  dismissError: () => set({ error: null })
}))

/** The furthest step reachable, for the rail. */
export function documentStep(progress: Progress): ScreenId {
  return currentStep(progress)
}

type DocumentSet = (partial: Partial<DocumentState>) => void
type DocumentGet = () => DocumentState
const DOCUMENT_DIRECTORY_SELECTION_PREFIX = 'tcf.documents.directory-selection.v1'

function documentDirectorySelectionKey(): string {
  const employeeId = useAuth.getState().session?.user.employeeId ?? 'unknown'
  return `${DOCUMENT_DIRECTORY_SELECTION_PREFIX}.${employeeId.toLocaleUpperCase()}`
}

function readDocumentDirectorySelection(): string[] | null {
  try {
    const value = localStorage.getItem(documentDirectorySelectionKey())
    if (value === null) return null
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((entry) => typeof entry === 'string') ? parsed : null
  } catch {
    return null
  }
}

function saveDocumentDirectorySelection(ids: readonly string[]): void {
  try {
    localStorage.setItem(documentDirectorySelectionKey(), JSON.stringify(ids))
  } catch {
    // The current in-memory selection remains usable when storage is unavailable.
  }
}

function documentDirectoryPlacement(person: StoredEmployee, byId: ReadonlyMap<string, OrganizationUnit>): {
  department: string
  team: string
} {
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

async function loadDocumentDirectory(set: DocumentSet, get: DocumentGet): Promise<void> {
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
  const employees: DocumentDirectoryEmployee[] = []
  const units = catalog.ok ? catalog.value.units : []
  const unitsById = new Map(units.map((unit) => [unit.id, unit]))
  for (const [index, person] of active.entries()) {
    const sourceRow = index + 1
    const email = person.email?.trim() ?? ''
    const fullName = person.fullName.trim()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      issues.push({ sourceRow, severity: 'error', field: 'email', message: email ? 'Email address is not valid.' : 'Email address is missing.', value: email || undefined })
    }
    if (!fullName) issues.push({ sourceRow, severity: 'error', field: 'name', message: 'Employee name is missing.' })
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !fullName) continue
    const placement = documentDirectoryPlacement(person, unitsById)
    employees.push({
      sourceRow,
      employeeId: person.employeeCode?.trim() ?? '',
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
    left.department.localeCompare(right.department, 'en', { sensitivity: 'base', numeric: true }) ||
    left.team.localeCompare(right.team, 'en', { sensitivity: 'base', numeric: true }) ||
    left.position.localeCompare(right.position, 'en', { sensitivity: 'base', numeric: true }) ||
    left.fullName.localeCompare(right.fullName, 'en', { sensitivity: 'base', numeric: true }))

  const remembered = readDocumentDirectorySelection()
  const selectedIds = remembered === null ? new Set(employees.map(employeeKey)) : new Set(remembered)
  const selected = employees.filter((employee) => selectedIds.has(employeeKey(employee)))
  const folderReady = Boolean(get().folder && get().folder!.pdfCount > 0)
  set({
    busy: null,
    employeeList: { path: 'system://employee-directory', fileName: 'Employee Directory', size: 0 },
    employeeImport: {
      employees: selected,
      issues,
      totalRows: active.length,
      columns: { employeeId: 'Employee Directory', email: 'Employee Directory', name: 'Employee Directory' },
      fileName: 'Employee Directory'
    },
    employeeSource: 'directory',
    directoryEmployees: employees,
    matchResult: null,
    preview: null,
    progress: { ...NO_PROGRESS, hasEmployeeList: selected.length > 0, hasPdfFolder: folderReady },
    screen: 'pdf-folder'
  })
}

function applyDocumentDirectorySelection(set: DocumentSet, get: DocumentGet, ids: ReadonlySet<string>): void {
  const state = get()
  if (state.employeeSource !== 'directory' || !state.employeeImport) return
  const employees = state.directoryEmployees.filter((employee) => ids.has(employeeKey(employee)))
  saveDocumentDirectorySelection(employees.map(employeeKey))
  set({
    employeeImport: { ...state.employeeImport, employees },
    matchResult: null,
    preview: null,
    progress: {
      ...state.progress,
      hasEmployeeList: employees.length > 0,
      hasMatched: false,
      hasSent: false
    }
  })
}

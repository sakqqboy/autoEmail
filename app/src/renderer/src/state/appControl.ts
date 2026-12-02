import { create } from 'zustand'
import type { ModuleId } from '@shared/departments'
import * as api from './assetApi'
import type { DepartmentProgramAccess, ProgramAccessLevel, ProgramGroup, ProgramGroupChange } from '@shared/appControl'
import type { DepartmentId } from '@shared/departments'

let generation = 0
let readSequence = 0

interface AppControlStore {
  disabled: ModuleId[]
  enabled: ModuleId[]
  loaded: boolean
  canManage: boolean
  access: Partial<Record<ModuleId, ProgramAccessLevel>>
  matrix: DepartmentProgramAccess[]
  catalog: ProgramGroup[]
  department: DepartmentId | null
  error: string | null
  refresh(): Promise<void>
  setEnabled(moduleId: ModuleId, enabled: boolean): Promise<string | null>
  setAccess(department: DepartmentId, moduleId: ModuleId, level: ProgramAccessLevel, revision: number): Promise<string | null>
  setGroup(group: ProgramGroupChange): Promise<string | null>
  reset(): void
}

export const useAppControl = create<AppControlStore>((set, get) => ({
  disabled: [],
  enabled: [],
  loaded: false,
  canManage: false,
  access: {}, matrix: [], catalog: [], department: null,
  error: null,
  async refresh() {
    const current = generation, sequence = ++readSequence
    try {
      const result = await api.appControls()
      if (current !== generation || sequence !== readSequence) return
      if (result.ok) set({ disabled: result.value.disabled, enabled: result.value.enabled ?? [], access: result.value.access ?? {}, matrix: result.value.matrix ?? [], catalog: result.value.catalog ?? [], department: result.value.department ?? null, canManage: result.value.canManage, loaded: true, error: null })
      else set({ access: {}, canManage: false, loaded: false, error: result.error.message })
    } catch {
      if (current === generation && sequence === readSequence) set({ access: {}, canManage: false, loaded: false, error: 'Program access could not be verified. Please refresh.' })
    }
  },
  async setEnabled(moduleId, enabled) {
    const owner = generation
    const result = await api.setAppControl(moduleId, enabled)
    if (owner !== generation) return 'Please sign in again.'
    if (!result.ok) return result.error.message
    set((current) => ({ enabled: enabled
      ? [...new Set([...current.enabled, moduleId])]
      : current.enabled.filter((id) => id !== moduleId), disabled: enabled
      ? current.disabled.filter((id) => id !== moduleId)
      : [...new Set([...current.disabled, moduleId])] }))
    await get().refresh()
    return get().error
  },
  async setAccess(department, moduleId, level, revision) {
    const current = generation
    const result = await api.setDepartmentProgramAccess(department, moduleId, level, revision)
    if (current !== generation) return 'Access changed. Refresh before continuing.'
    if (!result.ok) return result.error.message
    await get().refresh()
    return current === generation ? get().error : 'Please sign in again.'
  },
  async setGroup(group) {
    const current = generation
    const result = await api.setProgramGroup(group)
    if (current !== generation) return 'Please sign in again.'
    if (!result.ok) return result.error.message
    await get().refresh()
    return current === generation ? get().error : 'Please sign in again.'
  },
  reset() { generation++; set({ disabled: [], enabled: [], access: {}, matrix: [], catalog: [], department: null, loaded: false, canManage: false, error: null }) }
}))

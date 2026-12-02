import type { DepartmentId, ModuleDefinition, ModuleId } from './departments'
import { MODULES, modulesFor } from './departments'

export type ProgramAccessLevel = 'none' | 'view' | 'manage'
export interface DepartmentProgramAccess { department: DepartmentId; moduleId: ModuleId; level: ProgramAccessLevel; revision: number }
export interface ProgramGroup { moduleId: ModuleId; scope: 'department' | 'public'; ownerDepartment: DepartmentId; revision: number }
export type ProgramGroupChange = ProgramGroup & { ownerAccess?: ProgramAccessLevel }

export interface AppControlState {
  disabled: ModuleId[]
  enabled: ModuleId[]
  canManage: boolean
  access?: Partial<Record<ModuleId, ProgramAccessLevel>>
  matrix?: DepartmentProgramAccess[]
  catalog?: ProgramGroup[]
  department?: DepartmentId | null
}

/** Assigned public programs must be discoverable on the receiving department's own page. */
export function departmentPrograms(department: DepartmentId, controls: AppControlState): ModuleDefinition[] {
  if (!controls.catalog?.length) return modulesFor(department).filter(module => isProgramVisible(module, controls))
  return MODULES.flatMap(module => {
    const group = controls.catalog?.find(row => row.moduleId === module.id)
    if (!group || !isProgramVisible(module, controls) || module.placement === 'profile') return []
    const listed = group.ownerDepartment === department || (group.scope === 'public' && controls.department === department)
    return listed ? [{ ...module, audience: group.scope === 'public' ? 'service' as const : 'internal' as const }] : []
  })
}

export function programAccess(moduleId: ModuleId, controls: AppControlState): ProgramAccessLevel {
  if (moduleId === 'app-control') return controls.canManage ? 'manage' : 'none'
  if (controls.disabled.includes(moduleId)) return 'none'
  return controls.access?.[moduleId] ?? 'none'
}
export function canOperateProgram(moduleId: ModuleId, controls: AppControlState): boolean {
  return programAccess(moduleId, controls) === 'manage'
}

/** Explicit IT choices override the catalogue's initial availability. */
export function isProgramEnabled(module: ModuleDefinition, controls: Pick<AppControlState, 'disabled' | 'enabled'>): boolean {
  if (module.id === 'app-control') return true
  if (controls.disabled.includes(module.id)) return false
  return controls.enabled.includes(module.id) || module.status === 'ready'
}

/** Inactive programs are listed only in IT's App control screen. */
export function isProgramVisible(module: ModuleDefinition, controls: AppControlState): boolean {
  return isProgramEnabled(module, controls) && programAccess(module.id, controls) !== 'none'
}

export interface AppControlChange {
  moduleId: ModuleId
  enabled: boolean
}

export const appControlPath = '/app-control'
export const appControlModulePath = (moduleId: ModuleId): string => `${appControlPath}/${moduleId}`

import { useAppControl } from './appControl'
import { canOperateProgram } from '@shared/appControl'
import type { ModuleId } from '@shared/departments'
export function useCanOperate(module: ModuleId): boolean { return useAppControl(state => state.loaded && canOperateProgram(module, state)) }

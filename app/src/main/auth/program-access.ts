import type { ModuleId } from '../../shared/departments'
import { programAccess, type AppControlState } from '../../shared/appControl'
import { requestFromRenderer } from '../api/tcf-asset'
import { requireSignedIn } from './session'

/** Privileged local operations use a fresh server policy and recheck the account. */
export async function requireProgramAccess(moduleId: ModuleId, write = false): Promise<void> {
  const owner = requireSignedIn().user.id
  const controls = await requestFromRenderer<AppControlState>({ path: '/app-control' })
  if (requireSignedIn().user.id !== owner) throw new Error('Please sign in again.')
  if (moduleId === 'pc-setup' && controls.department !== 'it') throw new Error('PC Setup requires IT.')
  const level = programAccess(moduleId, controls)
  if (level === 'none' || (write && level !== 'manage')) throw new Error(write
    ? 'Your department has no permission to perform this action. Ask IT for Full access.'
    : 'IT has not granted your department access to this program.')
}

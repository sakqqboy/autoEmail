import { PageFrame } from './PageFrame'
import { MODULES } from '@shared/departments'
import type { ModuleId } from '@shared/departments'
import { programAccess } from '@shared/appControl'
import { useAppControl } from '@renderer/state/appControl'
import { useNavigation } from '@renderer/state/navigation'

export function ProgramAccessBoundary({ module, children }: { module: ModuleId; children: React.ReactNode }): React.JSX.Element {
  const controls = useAppControl(), close = useNavigation(state => state.closeModule)
  const level = programAccess(module, controls)
  // Network Monitor selects its own data authority and enforces that server's access.
  if (module === 'network-monitor') return <>{children}</>
  if (!controls.loaded) return <PageFrame title={MODULES.find(m=>m.id===module)?.name??'Program'} back={{label:'programs',onClick:close}}><p role="status">{controls.error || 'Checking program access…'}</p></PageFrame>
  if (level === 'none') return <PageFrame title={MODULES.find(m=>m.id===module)?.name??'Program'} back={{label:'programs',onClick:close}}><p role="alert">IT has not granted your department access to this program.</p></PageFrame>
  return <div className="program-access-layout">{level === 'view' && <div className="program-access-notice" role="status">View only · You can read information. Actions, creation, editing and deletion require Full access from IT.</div>}<div className="program-access-layout__screen">{children}</div></div>
}

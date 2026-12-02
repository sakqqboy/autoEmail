import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle, ClipboardCheck, ClipboardList, Copy, History, LayoutDashboard, PackageMinus,
  PackageSearch, ListChecks, RefreshCw, Settings, ChartColumn, Warehouse, type LucideIcon
} from 'lucide-react'
import { assetProgramName, findDepartment } from '@shared/departments'
import type { AssetMe, AssetRoleCode } from '@shared/asset'
import { ASSET_VISITOR_SCREENS } from '@shared/asset'
import { ASSET_ARTWORK } from '@renderer/assets/departments'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { useAsset, type AssetScreenId } from '@renderer/state/asset'
import { AssetSettings } from './AssetSettings'
import { AssetDashboardScreen, AssetDocumentsScreen, AssetStoreScreen } from './AssetStock'
import { AssetCatalogueScreen, AssetRequestsScreen } from './AssetRequests'
import { AssetCountsScreen } from './AssetCounts'
import { AssetReportsScreen } from './AssetReports'
import { ItAssetRegister } from './ItAssetRegister'
import './AssetApp.css'

/**
 * `<Department> ASSET` — the department's store.
 *
 * Every department has this program; only the nameplate on it changes. What it
 * shows depends on whose it is: your own department's store shows the work your
 * roles allow, and another department's shows the two screens that are about
 * asking them for something (UI.md §3).
 *
 * **What is here now (Phase 5):** the frame, the connection to the stores
 * server, and who you are on it. The screens that move stock arrive with the
 * phases named on each tab — and they say so plainly rather than showing an
 * empty table, which is the same choice `PlaceholderScreens.tsx` makes for the
 * steps that are not built.
 */
export function AssetApp(): React.JSX.Element {
  const route = useNavigation((s) => s.route)
  const closeModule = useNavigation((s) => s.closeModule)
  const backLabel = useModuleBackLabel()
  const department = route.kind === 'module' ? route.department : 'it'
  const definition = findDepartment(department)
  const canOperate = useCanOperate(`asset-${department}`)

  const status = useAsset((s) => s.status)
  const connection = useAsset((s) => s.connection)
  const error = useAsset((s) => s.error)
  const address = useAsset((s) => s.address)
  const screen = useAsset((s) => s.screen)
  const connect = useAsset((s) => s.connect)
  const openScreen = useAsset((s) => s.openScreen)

  useEffect(() => {
    void connect()
  }, [connect])
  useEffect(() => { if (department === 'it') openScreen('dashboard') }, [department, openScreen])

  const originalMe = connection?.me ?? null
  const me = useMemo(() => !originalMe || canOperate ? originalMe : {...originalMe,can:{...originalMe.can,request:false,administer:false,headOfDepartmentIds:[],keeperOfWarehouseIds:[]}},[originalMe,canOperate])
  const visiting = me ? me.department?.portalDepartment !== department : false
  const screens = useMemo(() => {
    const entries = visibleScreens(me, visiting)
    return department === 'it' && me && !entries.some(entry => entry.id === 'dashboard') ? [SCREENS[0]!, ...entries] : entries
  }, [me, visiting, department])

  // Somebody who may only ask for things must not be left looking at a tab
  // that is not theirs — which is what a remembered screen would do on the way
  // from their own program into another department's.
  useEffect(() => {
    if (screens.length && !screens.some((entry) => entry.id === screen)) openScreen(screens[0]!.id)
  }, [screens, screen, openScreen])

  const programName = definition ? assetProgramName(definition) : 'ASSET'
  const itRegister = department === 'it'
  // The store this program is about: its department's code in the API, which
  // is the portal's own id in capitals for all five.
  const departmentCode = department === 'ma' ? 'MA' : department.toUpperCase()
  const current = screens.find((entry) => entry.id === screen) ?? screens[0]

  return (
    <PageFrame
      back={{ label: backLabel, onClick: closeModule }}
      badge={{ src: ASSET_ARTWORK[department] }}
      title={programName}
      lede={
        visiting
          ? `Ask the ${definition?.name ?? department} store for what it shares with other departments.`
          : itRegister ? 'Devices, people and the complete story behind every asset.' : `What the ${definition?.name ?? department} store holds, what has been asked for, and the monthly count.`
      }
    >
      {status === 'connecting' && !connection ? <Connecting /> : null}
      {status === 'failed' && !connection ? (
        <Unreachable message={error?.message} detail={error?.detail} address={address} onRetry={() => void connect()} />
      ) : null}

      {connection && me ? (
        <div className={itRegister ? 'it-asset-shell' : undefined}>
          {status === 'failed' ? (
            <p className="asset-banner" role="status">
              <AlertTriangle size={17} strokeWidth={1.9} aria-hidden />
              <span>{error?.message ?? 'The stores server stopped answering.'} What is on screen was read before that.</span>
              <button type="button" className="asset-retry asset-retry--inline" onClick={() => void connect()}>
                <RefreshCw size={14} strokeWidth={2} aria-hidden />Try again
              </button>
            </p>
          ) : null}

          <nav className="asset-tabs" aria-label={programName}>
            {screens.map((entry) => (
              <button
                type="button"
                key={entry.id}
                className="asset-tab"
                aria-current={entry.id === screen ? 'page' : undefined}
                onClick={() => openScreen(entry.id)}
              >
                <entry.icon size={17} strokeWidth={1.8} aria-hidden />
                {itRegister && entry.id === 'dashboard' ? 'Asset register' : entry.label}
              </button>
            ))}
          </nav>

          {current?.id === 'settings' ? <AssetSettings me={me} /> : null}
          {current?.id === 'dashboard' ? itRegister ? <ItAssetRegister /> : <AssetDashboardScreen me={me} department={departmentCode} /> : null}
          {current?.id === 'store' ? <AssetStoreScreen me={me} department={departmentCode} /> : null}
          {current?.id === 'documents' ? <AssetDocumentsScreen me={me} department={departmentCode} /> : null}
          {current?.id === 'catalogue' ? <AssetCatalogueScreen me={me} department={departmentCode} /> : null}
          {current?.id === 'requisitions' ? <AssetRequestsScreen me={me} scope="mine" /> : null}
          {current?.id === 'approvals' ? <AssetRequestsScreen me={me} scope="to-approve" /> : null}
          {current?.id === 'issue' ? <AssetRequestsScreen me={me} scope="to-issue" /> : null}
          {current?.id === 'counts' ? <AssetCountsScreen me={me} department={departmentCode} /> : null}
          {current?.id === 'reports' ? <AssetReportsScreen me={me} department={departmentCode} /> : null}
          {current && !BUILT.includes(current.id) ? <Placeholder screen={current} /> : null}
          {!itRegister ? <SignedInCard me={me} visiting={visiting} address={address} connection={connection} /> : null}
        </div>
      ) : null}
    </PageFrame>
  )
}

/** The screens that do their real work now; the rest still say which phase brings them. */
const BUILT: AssetScreenId[] = [
  'dashboard',
  'store',
  'documents',
  'settings',
  'catalogue',
  'requisitions',
  'approvals',
  'issue',
  'counts',
  'reports'
]

interface ScreenEntry {
  id: AssetScreenId
  label: string
  icon: LucideIcon
  /** Which phase of the build brings it, so the note can say so honestly. */
  phase: number
  summary: string
  /** Roles that see the tab at all. The server checks every request regardless. */
  roles: AssetRoleCode[]
}

const ALL: AssetRoleCode[] = ['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'STAFF', 'AUDITOR']
const STOCK: AssetRoleCode[] = ['SYS_ADMIN', 'DEPT_HEAD', 'STOCK_KEEPER', 'AUDITOR']

const SCREENS: ScreenEntry[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, phase: 7, roles: ALL,
    summary: 'What is waiting for you, what the store holds, and the month being counted.' },
  { id: 'store', label: 'My store', icon: Warehouse, phase: 7, roles: STOCK,
    summary: 'Every item with what is on hand, where it sits and what is below its minimum.' },
  { id: 'catalogue', label: 'Request', icon: PackageSearch, phase: 8, roles: ALL,
    summary: 'What each store shares with other departments, and the request you build from it.' },
  { id: 'requisitions', label: 'My requests', icon: ClipboardList, phase: 8, roles: ALL,
    summary: 'What you have asked for and whose move it is now.' },
  { id: 'approvals', label: 'Approvals', icon: ClipboardCheck, phase: 8, roles: ['SYS_ADMIN', 'DEPT_HEAD'],
    summary: 'Requests waiting on your decision, oldest first.' },
  { id: 'issue', label: 'To issue', icon: PackageMinus, phase: 8, roles: ['SYS_ADMIN', 'STOCK_KEEPER'],
    summary: 'Approved requests to hand over, and what leaves the shelf when you do.' },
  { id: 'documents', label: 'Documents', icon: History, phase: 7, roles: STOCK,
    summary: 'Receipts, issues, transfers, returns, adjustments and write-offs.' },
  { id: 'counts', label: 'Counts', icon: ListChecks, phase: 9, roles: STOCK,
    summary: 'The monthly count: the sheet, the differences and the approval that closes it.' },
  { id: 'reports', label: 'Reports', icon: ChartColumn, phase: 10, roles: STOCK,
    summary: 'The six reports, for any store, as a file or on screen.' },
  { id: 'settings', label: 'Settings', icon: Settings, phase: 6, roles: ['SYS_ADMIN', 'AUDITOR'],
    summary: 'Items, stores, people and their roles.' }
]

/**
 * Which tabs this person sees.
 *
 * A visitor — somebody whose own department is not this one — sees only the
 * two screens about asking for something, whatever roles they hold elsewhere.
 * An administrator or an auditor is a permission over the whole system, so
 * they keep everything.
 */
function visibleScreens(me: AssetMe | null, visiting: boolean): ScreenEntry[] {
  if (!me) return []
  const held = new Set<AssetRoleCode>(me.roles.map((role) => role.role))
  if (me.department) held.add('STAFF')
  const systemWide = held.has('SYS_ADMIN') || held.has('AUDITOR')
  return SCREENS.filter((entry) => {
    if (visiting && !systemWide) return (ASSET_VISITOR_SCREENS as readonly string[]).includes(entry.id)
    return entry.roles.some((role) => held.has(role))
  })
}

function Connecting(): React.JSX.Element {
  return (
    <div className="asset-loading" role="status">
      <span className="asset-skeleton asset-skeleton--tabs" />
      <span className="asset-skeleton asset-skeleton--panel" />
      <p>Reaching the stores server…</p>
    </div>
  )
}

/**
 * The server did not answer.
 *
 * Spec §7.4 asks for exactly this: say what happened, offer to try again, and
 * let the operator hand IT something that identifies the failure. The details
 * line carries the error code and the traceId — everything the server's log
 * can be searched by.
 */
function Unreachable({
  message,
  detail,
  address,
  onRetry
}: {
  message?: string
  detail?: string
  address: string
  onRetry: () => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const report = [message ?? 'The stores server did not answer.', detail, `address ${address}`, new Date().toISOString()]
    .filter(Boolean)
    .join('\n')

  return (
    <section className="asset-down">
      <span className="asset-down__icon"><AlertTriangle size={26} strokeWidth={1.7} aria-hidden /></span>
      <h2>The stores server cannot be reached</h2>
      <p>{message ?? 'Nothing answered at the stores address.'}</p>
      <p className="asset-down__address">{address}</p>
      <div className="asset-down__actions">
        <button type="button" className="asset-retry" onClick={onRetry}>
          <RefreshCw size={15} strokeWidth={2} aria-hidden />Try again
        </button>
        <button
          type="button"
          className="asset-copy"
          onClick={() => {
            void navigator.clipboard.writeText(report).then(
              () => setCopied(true),
              () => setCopied(false)
            )
          }}
        >
          <Copy size={15} strokeWidth={2} aria-hidden />{copied ? 'Copied' : 'Copy details for IT'}
        </button>
      </div>
      {detail ? <p className="asset-down__detail">{detail}</p> : null}
    </section>
  )
}

function Placeholder({ screen }: { screen: ScreenEntry }): React.JSX.Element {
  return (
    <section className="asset-panel">
      <span className="asset-panel__icon"><screen.icon size={22} strokeWidth={1.7} aria-hidden /></span>
      <div>
        <h2>{screen.label}</h2>
        <p>{screen.summary}</p>
        <p className="asset-panel__phase">Built in phase {screen.phase}. The design is agreed; nothing here is guesswork.</p>
      </div>
    </section>
  )
}

/**
 * Who the server says you are.
 *
 * It is not decoration. Everything the program will allow follows from these
 * three lines — the department the directory put you in, the roles somebody
 * granted you here, and the store those roles are over — and when a screen
 * later refuses something, this is where the reason is legible.
 */
function SignedInCard({
  me,
  visiting,
  address,
  connection
}: {
  me: AssetMe
  visiting: boolean
  address: string
  connection: { health: { database: string }; version: { apiVersion: string; schemaVersion: number } }
}): React.JSX.Element {
  const roles = me.roles.map((role) => roleLabel(role.role, role.department?.code ?? role.warehouse?.code ?? null))
  if (me.department && !me.roles.some((role) => role.role === 'STAFF')) roles.push('Staff')

  return (
    <section className="asset-me">
      <p className="page__label">Signed in to the stores</p>
      <dl className="asset-me__grid">
        <div>
          <dt>You</dt>
          <dd>{me.user.displayName}{me.user.employeeCode ? ` · ${me.user.employeeCode}` : ''}</dd>
        </div>
        <div>
          <dt>Department</dt>
          <dd>
            {me.department
              ? `${me.department.nameEn}${me.department.ownsStock ? '' : ' · may request only'}`
              : 'None — TCF Workspace does not name one, so requests are not possible yet. Ask an administrator.'}
          </dd>
        </div>
        <div>
          <dt>Roles</dt>
          <dd>{roles.length ? roles.join(', ') : 'None yet'}</dd>
        </div>
        <div>
          <dt>Viewing</dt>
          <dd>{visiting ? 'Another department’s store — you can ask for what it shares' : 'Your own department’s store'}</dd>
        </div>
      </dl>
      <p className="asset-me__server">
        Stores server {connection.version.apiVersion} · schema {connection.version.schemaVersion} · database{' '}
        {connection.health.database} · {address}
      </p>
    </section>
  )
}

function roleLabel(role: AssetRoleCode, scope: string | null): string {
  const names: Record<AssetRoleCode, string> = {
    SYS_ADMIN: 'Administrator',
    DEPT_HEAD: 'Department head',
    STOCK_KEEPER: 'Store keeper',
    STAFF: 'Staff',
    AUDITOR: 'Auditor'
  }
  return scope ? `${names[role]} (${scope})` : names[role]
}

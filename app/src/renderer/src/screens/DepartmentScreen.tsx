import { useChat } from '@renderer/state/chat'
import { EmployeePhoto } from '@renderer/components/EmployeePhoto'
import { departmentPrograms, isProgramEnabled, isProgramVisible } from '@shared/appControl'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  ChevronDown,
  FilePlus2,
  LayoutGrid,
  LockKeyhole,
  Mail,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  TriangleAlert,
  X,
  Zap
} from 'lucide-react'
import type { DepartmentId, ModuleDefinition, ModuleId } from '@shared/departments'
import { DEPARTMENTS, MODULES, assetModuleId, findDepartment, isAnnouncementModule, isAssetModule } from '@shared/departments'
import type { StoredEmployee } from '@shared/organization'
import { PRESENCE_CHANGED_EVENT, PRESENCE_OPTIONS } from '@shared/presence'
import { MEMBER_ATTENDANCE_LABEL, type DepartmentMemberStatus, type DepartmentMemberStatuses } from '@shared/departmentMembers'
import { departmentContacts } from '@shared/departmentContacts'
import { DEPARTMENT_BADGE, PROGRAM_ARTWORK, REQUESTS_ARTWORK, REQUEST_QUEUE_ARTWORK } from '@renderer/assets/departments'
import { IT_CATEGORY_ARTWORK } from '@renderer/assets/it-categories'
import { groupItPrograms, type ItProgramCategoryId } from '@shared/itProgramCategories'
import { useComputerUpdates } from '@renderer/state/computerUpdates'
import { PageFrame } from '@renderer/components/PageFrame'
import { catchBadge } from '@renderer/state/departmentTransition'
import { useNavigation } from '@renderer/state/navigation'
import { useAppControl } from '@renderer/state/appControl'
import { useNetworkAlarm } from '@renderer/state/networkMonitor'
import { useSession } from '@renderer/state/session'
import { useAuth } from '@renderer/state/auth'
import { useAsset } from '@renderer/state/asset'
import * as assetApi from '@renderer/state/assetApi'
import type { AssetRequisitionSummary } from '@renderer/state/assetApi'
import './DepartmentScreen.css'

const DEPARTMENT_WAREHOUSE: Record<DepartmentId, string> = {
  audit: '', accounting: 'WH-ACC', hr: 'WH-HR', it: 'WH-IT', legal: 'WH-LEGAL', ma: 'WH-MA'
}

interface DirectoryState {
  people: StoredEmployee[]
  viewerDepartment: DepartmentId | null
  viewerExternalId: string | null
  positionRanks: Record<string, number>
  itEmail: string | null
  loading: boolean
  error: string | null
}

/** Department members see internal tools and services; visitors see services only. */
export function DepartmentScreen({ department }: { department: DepartmentId }): React.JSX.Element {
  const goHome = useNavigation((state) => state.goHome)
  const openDepartment = useNavigation((state) => state.openDepartment)
  const openModule = useNavigation((state) => state.openModule)
  const openAssetScreen = useAsset((state) => state.openScreen)
  const session = useAuth((state) => state.session)
  const badge = useRef<HTMLImageElement>(null)
  const [arriving, setArriving] = useState(false)
  const [chatPerson, setChatPerson] = useState<StoredEmployee | null>(null)
  const directory = useDepartmentDirectory(department, session?.user.id ?? '', session?.user.employeeId ?? '')
  const controls = useAppControl()
  const ownDepartment = directory.viewerDepartment === department
  const fullProgramAccess = false
  const programs = departmentPrograms(department, controls)
  const internalAccess = programs.some(module => module.audience === 'internal')

  useLayoutEffect(() => {
    const handoff = catchBadge(department)
    const picture = badge.current
    if (!handoff || !picture) return
    const landed = picture.getBoundingClientRect()
    const from = `translate(${handoff.left - landed.left}px, ${handoff.top - landed.top}px) scale(${handoff.size / landed.width})`
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setArriving(true)
    picture.style.transform = from
    const settle = picture.animate([{ transform: from }, { transform: 'none' }], {
      duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards'
    })
    void settle.finished.then(() => { picture.style.transform = '' }).catch(() => undefined).finally(() => settle.cancel())
    return () => settle.cancel()
  }, [department])

  const definition = findDepartment(department)
  const openRequests = (screen: 'requisitions' | 'approvals'): void => {
    openAssetScreen(screen)
    openModule(assetModuleId(department))
  }

  return (
    <div className="department-page">
      <PageFrame
        back={{ label: 'Home', onClick: goHome }}
        badge={{ src: DEPARTMENT_BADGE[department], imageRef: badge }}
        title={definition?.name ?? department}
        lede={definition?.tagline}
        meta={<div className="department-page__access" role="status">
          <span className={`department-page__access-dot${internalAccess ? ' is-own' : ''}`} />
          {directory.loading
            ? 'Checking access…'
            : fullProgramAccess
              ? 'Temporary full access · All programs available'
              : ownDepartment
              ? 'Department workspace · Internal programs and shared services'
              : 'Programs assigned by IT'}
        </div>}
        arriving={arriving}
      >
        <div className="department-workspace">
          <div className="department-workspace__main">
            {definition?.ownsStock !== false && <DepartmentRequests department={department} ownDepartment={ownDepartment} onOpen={openRequests} />}
            <ProgramsPanel
              department={department}
              internal={programs.filter(module => module.audience === 'internal')}
              services={programs.filter(module => module.audience === 'service')}
              internalAccess={internalAccess}
              fullProgramAccess={fullProgramAccess}
              loading={directory.loading}
              onOpen={openModule}
            />
          </div>
          <DepartmentMembers
            people={directory.people}
            positionRanks={directory.positionRanks}
            viewerExternalId={directory.viewerExternalId}
            loading={directory.loading}
            error={directory.error}
            onMessage={setChatPerson}
          />
        </div>

        <QuickAccess
          departmentName={definition?.name ?? department}
          itEmail={directory.itEmail}
          onSubmit={definition?.ownsStock === false ? undefined : () => openRequests('requisitions')}
          onOpenIt={() => openDepartment('it')}
        />
        {chatPerson ? <ChatWindow key={chatPerson.externalId} person={chatPerson} onClose={() => setChatPerson(null)} /> : null}
      </PageFrame>
    </div>
  )
}

function ProgramsPanel({ department, internal, services, internalAccess, fullProgramAccess, loading, onOpen }: {
  department: DepartmentId
  internal: ModuleDefinition[]
  services: ModuleDefinition[]
  internalAccess: boolean
  fullProgramAccess: boolean
  loading: boolean
  onOpen: (module: ModuleId) => void
}): React.JSX.Element {
  const [allAppsOpen, setAllAppsOpen] = useState(false)
  return (
    <section className="department-work-panel programs-panel" aria-labelledby="department-programs">
      <PanelHeading id="department-programs" title="Programs & Services" description={department === 'it' ? 'Select a category to show or hide its programs' : 'Select a program card to open it'}
        action={department === 'it' && internalAccess ? <button type="button" className="programs-panel__all"
          disabled={loading} onClick={() => setAllAppsOpen(true)}>
          <LayoutGrid size={15} aria-hidden />View all apps
        </button> : undefined} />
      <div className="programs-panel__content">
        {loading ? <ProgramSkeleton /> : null}
        {!loading && department === 'it'
          ? <ItPrograms programs={[...(internalAccess ? internal : []), ...services]} onOpen={onOpen} />
          : null}
        {!loading && department !== 'it' && internalAccess && internal.length > 0
          ? <ProgramGroup title="For this department" tone="internal" modules={internal} onOpen={onOpen} />
          : null}
        {!loading && department !== 'it' && services.length > 0
          ? <ProgramGroup title="Assigned public programs" tone="service" modules={services} onOpen={onOpen} />
          : null}
      </div>
      {department === 'it' && internalAccess ? <AllAppsDialog open={allAppsOpen} viewerDepartment={department}
        fullProgramAccess={fullProgramAccess}
        onClose={() => setAllAppsOpen(false)} onOpen={onOpen} /> : null}
    </section>
  )
}

function ItPrograms({ programs, onOpen }: { programs: ModuleDefinition[]; onOpen: (module: ModuleId) => void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ItProgramCategoryId | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const categories = groupItPrograms(programs, query)
  const networkAlarm = useNetworkAlarm() && programs.some(program => program.id === 'network-monitor')
  const total = categories.reduce((count, category) => count + category.modules.length, 0)
  const updateQuery = (value: string): void => {
    setQuery(value)
    setExpanded(null)
  }
  return <div className="it-programs" ref={root}>
    <div className="it-programs__toolbar">
      <label className="it-programs__search">
        <Search size={17} aria-hidden />
        <input ref={search} type="search" aria-label="Search IT programs" value={query} placeholder="Search programs or tasks…" onChange={event => updateQuery(event.target.value)} />
        {query && <button type="button" aria-label="Clear program search" onClick={() => { updateQuery(''); search.current?.focus() }}><X size={15} aria-hidden /></button>}
      </label>
      <span className="it-programs__count" role="status">{total} {total === 1 ? 'program' : 'programs'} · {categories.length} {categories.length === 1 ? 'category' : 'categories'}</span>
    </div>
    <nav className="it-category-entrances" aria-label="IT program categories">
      {categories.map(category => <button key={category.id} id={`it-category-trigger-${category.id}`} type="button" className={`it-category-entrance it-category-entrance--${category.id}`}
        aria-label={category.name} aria-expanded={expanded === category.id} aria-controls={`it-category-panel-${category.id}`}
        onClick={() => setExpanded(current => current === category.id ? null : category.id)}>
        <span className="it-category-entrance__art"><img src={IT_CATEGORY_ARTWORK[category.id]} alt="" /></span>
        <strong>{category.name}</strong>
        <span className="it-category-entrance__meta">{category.modules.length} {category.modules.length === 1 ? 'program' : 'programs'}<ChevronDown size={13} aria-hidden /></span>
        {category.id === 'network' && networkAlarm && <span className="network-program-warning">Device alert</span>}
      </button>)}
    </nav>
    {categories.length === 0 && <div className="it-programs__empty" role="status">
      <Search size={25} aria-hidden /><strong>{query.trim() ? 'No matching programs' : 'No programs available'}</strong>
      <p>{query.trim() ? 'Try a program name or task in English or Thai.' : 'Programs appear here when access is assigned to your department.'}</p>
    </div>}
    <div className="it-category-sections" hidden={!categories.some(category => expanded === category.id)}>
      {categories.map(category => <section key={category.id} id={`it-category-panel-${category.id}`} className="it-category-section"
        hidden={expanded !== category.id} aria-labelledby={`it-category-trigger-${category.id}`}>
        {expanded === category.id && <>
        <header>
          <img src={IT_CATEGORY_ARTWORK[category.id]} alt="" />
          <div><h3 id={`it-category-${category.id}`} tabIndex={-1}>{category.name}<span>{category.modules.length}</span></h3><p>{category.summary}</p></div>
          <button type="button" className="it-category-section__back" onClick={() => {
            setExpanded(null)
            const entrance = root.current?.querySelector<HTMLButtonElement>(`.it-category-entrance--${category.id}`)
            entrance?.focus({ preventScroll: true }); entrance?.scrollIntoView({ block: 'center' })
          }}>Hide programs ↑</button>
        </header>
        <div className="program-grid">
          {category.modules.map(module => <ProgramCard key={module.id} module={module} showAudience={module.audience === 'service'} onOpen={() => onOpen(module.id)} />)}
        </div>
        </>}
      </section>)}
    </div>
  </div>
}

function AllAppsDialog({ open, onClose, onOpen }: {
  open: boolean
  viewerDepartment: DepartmentId
  fullProgramAccess: boolean
  onClose: () => void
  onOpen: (module: ModuleId) => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const controls = useAppControl()
  const canOpen = (module: ModuleDefinition): boolean =>
    isProgramVisible(module, controls)
  const visiblePrograms = MODULES.filter((module) => module.placement !== 'profile' && isProgramVisible(module, controls))
  const accessible = visiblePrograms.filter(canOpen).length
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else dialog.current?.close()
  }, [open])
  return <dialog ref={dialog} className="department-apps-dialog" aria-labelledby="department-apps-title"
    onCancel={onClose} onClose={onClose}>
    <header>
      <div><span>TCF Connect directory</span><h2 id="department-apps-title">All system apps</h2>
        <p>{visiblePrograms.length} apps across all departments · {accessible} available with your access</p></div>
      <button type="button" aria-label="Close all system apps" onClick={onClose}><X size={20} aria-hidden /></button>
    </header>
    <div className="department-apps-dialog__groups">
      {DEPARTMENTS.map((department) => {
        const modules = visiblePrograms.filter((module) => module.department === department.id)
        if (modules.length === 0) return null
        return <section className="department-apps-dialog__group" key={department.id}>
          <h3><span />{department.fullName}<b>{modules.length}</b></h3>
          <div className="department-apps-dialog__grid">
            {modules.map((module) => {
              const permitted = isProgramVisible(module, controls)
              const allowed = permitted && isProgramEnabled(module, controls)
              return <ProgramCard key={module.id} module={module} locked={!allowed} showAudience={false} onOpen={() => {
                if (!allowed) return
                onClose()
                onOpen(module.id)
              }} />
            })}
          </div>
        </section>
      })}
    </div>
  </dialog>
}

function ProgramGroup({ title, tone, modules, onOpen }: {
  title: string
  tone: 'internal' | 'service'
  modules: ModuleDefinition[]
  onOpen: (module: ModuleId) => void
}): React.JSX.Element {
  return <div className={`program-group program-group--${tone}`}>
    <div className="program-group__title"><span />{title}<b>{modules.length}</b></div>
    <div className="program-grid">
      {modules.map((module) => <ProgramCard key={module.id} module={module} showAudience={false} onOpen={() => onOpen(module.id)} />)}
    </div>
  </div>
}

function ProgramCard({ module, onOpen, locked = false, showAudience = true, requestCount }: {
  module: ModuleDefinition
  onOpen: () => void
  locked?: boolean
  showAudience?: boolean
  requestCount?: number | null
}): React.JSX.Element | null {
  const live = useAttendanceRunStatus(module.id)
  const networkAlarm = useNetworkAlarm() && module.id === 'network-monitor'
  const controls = useAppControl()
  const turnedOff = !isProgramEnabled(module, controls)
  const asset = isAssetModule(module.id)
  const disabled = locked || turnedOff
  const picture = PROGRAM_ARTWORK[module.id]
  const showMeta = disabled || showAudience || Boolean(live)
  if (!isProgramVisible(module, controls)) return null
  return (
    <button
      type="button"
      // Which of the two the card is: the department's own work, or its front
      // door for everybody else. `program-card--asset` carries no styling of
      // its own and is left alone — it is what the home screen's transition
      // reaches for, not a third family.
      className={`program-card program-card--${module.audience} program-card--${module.id}${networkAlarm ? ' network-alarm' : ''}${asset ? ' program-card--asset dept-pinned__open' : ''}${disabled ? ' is-locked' : ''}${requestCount !== undefined ? ' has-request-count' : ''}`}
      onClick={onOpen}
      disabled={disabled}
      aria-label={locked ? `${module.name} is restricted to ${findDepartment(module.department)?.name ?? module.department}` : `Open ${module.name}`}
    >
      <span className="program-card__icon" aria-hidden>
        {picture ? <img src={picture} alt="" /> : <ProgramIcon moduleId={module.id} />}
      </span>
      <span className="program-card__body">
        {showMeta ? <span className="program-card__meta">
          {locked
            ? <><LockKeyhole size={10} aria-hidden />Restricted</>
            : showAudience
              ? module.audience === 'service' ? 'Shared service' : 'Internal'
              : null}
          {live ? <span className="program-card__live">{live}</span> : null}
        </span> : null}
        <strong>{module.name}</strong>
        {networkAlarm ? <span className="network-program-warning">Device alert</span> : null}
        <span className="program-card__summary">{module.summary}</span>
      </span>
      {requestCount !== undefined
        ? <span className="program-card__request-count" aria-label={requestCount === null ? 'Loading request count' : `${requestCount} requests`}>{requestCount ?? '…'}</span>
        : <ChevronRight className="program-card__go" size={18} aria-hidden />}
    </button>
  )
}

/**
 * Custom two-colour line art drawn to match the portal theme.
 *
 * The announcement program is matched by shape rather than listed five times,
 * for the same reason the stores program is: there is one per department and
 * they are all the same drawing. A program with no case here falls through to
 * the four-square default, which is what a new entry in `MODULES` looks like
 * until somebody draws it.
 */
function ProgramIcon({ moduleId }: { moduleId: ModuleId }): React.JSX.Element {
  const common = { viewBox: '0 0 64 64', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' }
  if (isAnnouncementModule(moduleId)) {
    return <svg {...common}><path d="M10 27h12l25-11v31L22 36H10v-9Z"/><path d="m20 36 5 15h10l-7-12"/><path className="program-icon__accent" d="M51 24c5 5 5 10 0 15M55 19c9 9 9 20 0 28"/></svg>
  }
  switch (moduleId) {
    case 'reset-email-password':
      return <svg {...common}><rect x="7" y="12" width="43" height="32" rx="6"/><path d="m9 17 19 14 20-14"/><circle className="program-icon__accent" cx="42" cy="41" r="8"/><path className="program-icon__accent" d="m36 47-11 11m4-4 4 4m-8-1 4 4"/></svg>
    case 'employee-directory':
      return <svg {...common}><rect x="10" y="13" width="44" height="38" rx="7"/><circle className="program-icon__accent" cx="24" cy="28" r="7"/><path d="M15 44c1-7 4-10 9-10s8 3 9 10M39 25h9M39 32h9M39 39h7"/></svg>
    case 'attendance-mail-sender':
      return <svg {...common}><rect x="11" y="14" width="42" height="39" rx="7"/><path d="M11 25h42M21 9v10M43 9v10"/><path className="program-icon__accent" d="m21 37 6 6 15-15"/></svg>
    case 'document-mail-sender':
      return <svg {...common}><path d="M9 20h19l5 6h22v25H9V20Z"/><path className="program-icon__accent" d="M22 12h25v14M20 34h24M20 41h17"/></svg>
    case 'email-signature':
      return <svg {...common}><rect x="8" y="15" width="48" height="34" rx="7"/><path d="m10 20 22 16 22-16"/><path className="program-icon__accent" d="M27 46c6-8 10-10 12-7 1 2-3 5-1 7 3 2 7-4 11-3"/></svg>
    case 'it-issue-report':
      return <svg {...common}><rect x="14" y="9" width="36" height="46" rx="7"/><path d="M24 20h16M24 29h16"/><path className="program-icon__accent" d="M32 36v8M32 49h.02"/></svg>
    case 'new-employee-email':
      return <svg {...common}><rect x="8" y="19" width="38" height="28" rx="6"/><path d="m10 23 17 13 17-13"/><path className="program-icon__accent" d="M50 13v14M43 20h14"/></svg>
    default:
      return <svg {...common}><rect x="12" y="12" width="16" height="16" rx="4"/><rect x="36" y="12" width="16" height="16" rx="4"/><rect x="12" y="36" width="16" height="16" rx="4"/><rect className="program-icon__accent" x="36" y="36" width="16" height="16" rx="4"/></svg>
  }
}

function ProgramSkeleton(): React.JSX.Element {
  return <div className="program-skeleton" aria-label="Loading programs">
    <div className="department-skeleton department-skeleton--heading" />
    <div className="department-skeleton department-skeleton--card" />
  </div>
}

function PanelHeading({ id, title, description, action }: {
  id: string
  title: string
  description: string
  action?: React.ReactNode
}): React.JSX.Element {
  return <div className="panel-heading"><div><h2 id={id}>{title}</h2><p>{description}</p></div>{action}</div>
}

function useDepartmentDirectory(department: DepartmentId, userId: string, employeeId: string): DirectoryState {
  const empty: DirectoryState = { people: [], viewerDepartment: null, viewerExternalId: null, positionRanks: {}, itEmail: null, loading: true, error: null }
  const [state, setState] = useState<DirectoryState>(empty)
  useEffect(() => {
    let cancelled = false
    setState((current) => ({ ...current, loading: true, error: null }))
    void Promise.all([window.api.organization.employees(), window.api.organization.catalog()])
      .then(([employees, catalog]) => {
        if (cancelled) return
        if (!employees.ok || !catalog.ok) throw new Error('DIRECTORY_UNAVAILABLE')
        const viewer = employees.value.find((person) => person.id === userId || person.externalId === userId ||
          person.employeeCode === employeeId || person.externalId === employeeId)
        const viewerDepartment = viewer
          ? DEPARTMENTS.find((candidate) => departmentContacts(candidate.id, [viewer], catalog.value.units).length > 0)?.id ?? null
          : null
        const positionRanks = Object.fromEntries(catalog.value.positions.flatMap((position) => [
          [position.code.toLocaleLowerCase(), position.rankOrder],
          [position.name.toLocaleLowerCase(), position.rankOrder]
        ]))
        const itEmail = departmentContacts('it', employees.value, catalog.value.units).find((person) => person.email)?.email ?? null
        setState({
          people: departmentContacts(department, employees.value, catalog.value.units),
          viewerDepartment,
          viewerExternalId: viewer?.externalId ?? null,
          positionRanks,
          itEmail,
          loading: false,
          error: null
        })
      })
      .catch(() => {
        if (!cancelled) setState({ ...empty, loading: false, error: 'Employee Directory cannot be read at the moment.' })
      })
    return () => { cancelled = true }
  }, [department, employeeId, userId])
  return state
}

interface MemberGroup { name: string; people: StoredEmployee[] }

function rankFor(person: StoredEmployee, ranks: Record<string, number>): number {
  if (person.positionCode && ranks[person.positionCode.toLocaleLowerCase()] !== undefined) {
    return ranks[person.positionCode.toLocaleLowerCase()]
  }
  if (person.positionName && ranks[person.positionName.toLocaleLowerCase()] !== undefined) {
    return ranks[person.positionName.toLocaleLowerCase()]
  }
  return -1
}

function sortedMembers(people: StoredEmployee[], ranks: Record<string, number>): StoredEmployee[] {
  return [...people].sort((left, right) =>
    rankFor(right, ranks) - rankFor(left, ranks) ||
    left.fullName.localeCompare(right.fullName, 'en', { sensitivity: 'base' }))
}

function memberGroups(people: StoredEmployee[], ranks: Record<string, number>): MemberGroup[] {
  const teamNames = new Set(people.filter((person) => person.organizationUnitType === 'TEAM' && person.organizationUnitName)
    .map((person) => person.organizationUnitName as string))
  if (teamNames.size <= 1) return [{ name: '', people: sortedMembers(people, ranks) }]

  const grouped = new Map<string, StoredEmployee[]>()
  for (const person of people) {
    const name = person.organizationUnitType === 'TEAM' && person.organizationUnitName
      ? person.organizationUnitName
      : 'Department Leadership'
    grouped.set(name, [...(grouped.get(name) ?? []), person])
  }
  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'en', { sensitivity: 'base' }))
    .map(([name, members]) => ({ name, people: sortedMembers(members, ranks) }))
}

function DepartmentMembers({ people, positionRanks, viewerExternalId, loading, error, onMessage }: {
  people: StoredEmployee[]
  positionRanks: Record<string, number>
  viewerExternalId: string | null
  loading: boolean
  error: string | null
  onMessage: (person: StoredEmployee) => void
}): React.JSX.Element {
  const groups = memberGroups(people, positionRanks)
  const memberState = useMemberStatuses()
  const byId = new Map(memberState.data?.members.map((member) => [member.employeeId, member]))
  return (
    <section className="department-work-panel members-panel" aria-labelledby="department-members">
      <PanelHeading id="department-members" title="Department Members" description={`${people.length} people · Ordered by position and name`} />
      <PresenceLegend />
      {memberState.error ? <p className="member-status-note" role="status">{memberState.error}</p> : null}
      <div className="member-scroll">
        {loading ? <div className="department-panel department-panel--empty">Loading members…</div>
          : error ? <div className="department-panel department-panel--empty" role="alert">{error}</div>
            : people.length === 0 ? <div className="department-panel department-panel--empty">Nobody is linked to this department in Employee Directory yet</div>
              : groups.map((group) => <section className="member-team" key={group.name || 'all'}>
                {group.name ? <h3>{group.name}<span>{group.people.length}</span></h3> : null}
                <div className="member-grid">{group.people.map((person) => <MemberCard key={person.id} person={person}
                  memberStatus={byId.get(person.externalId)} statusLoading={memberState.loading}
                  canMessage={Boolean(person.externalId && person.externalId !== viewerExternalId)} onMessage={() => onMessage(person)} />)}</div>
              </section>)}
      </div>
    </section>
  )
}

function useMemberStatuses(): { data: DepartmentMemberStatuses | null; loading: boolean; error: string | null } {
  const [state, setState] = useState<{ data: DepartmentMemberStatuses | null; loading: boolean; error: string | null }>({
    data: null, loading: true, error: null
  })
  useEffect(() => {
    let cancelled = false
    let running = false
    let refreshAgain = false
    const refresh = async (): Promise<void> => {
      if (running) { refreshAgain = true; return }
      running = true
      try {
        const result = await assetApi.departmentMemberStatuses()
        if (cancelled) return
        setState(result.ok
          ? { data: result.value, loading: false, error: result.value.attendanceAvailable ? null : 'Attendance is temporarily unavailable.' }
          : { data: null, loading: false, error: 'Member statuses could not be loaded.' })
      } catch {
        if (!cancelled) setState({ data: null, loading: false, error: 'Member statuses could not be loaded.' })
      } finally {
        running = false
        if (!cancelled && refreshAgain) { refreshAgain = false; void refresh() }
      }
    }
    const update = (): void => { void refresh() }
    update()
    const timer = window.setInterval(update, 10_000)
    window.addEventListener(PRESENCE_CHANGED_EVENT, update)
    return () => { cancelled = true; window.clearInterval(timer); window.removeEventListener(PRESENCE_CHANGED_EVENT, update) }
  }, [])
  return state
}

function PresenceLegend(): React.JSX.Element {
  return <div className="member-presence-legend" aria-label="Profile status colors">
    {PRESENCE_OPTIONS.map((option) => <span key={option.value}><i className={`member-presence-dot is-${option.value}`} />{option.label}</span>)}
  </div>
}

function MemberCard({ person, memberStatus, statusLoading, canMessage, onMessage }: {
  person: StoredEmployee
  memberStatus: DepartmentMemberStatus | undefined
  statusLoading: boolean
  canMessage: boolean
  onMessage: () => void
}): React.JSX.Element {
  const presence = memberStatus?.presenceStatus ?? 'unknown'
  const presenceLabel = PRESENCE_OPTIONS.find((option) => option.value === presence)?.label ?? 'Status unavailable'
  const attendance = memberStatus?.attendanceStatus
  const attendanceLabel = statusLoading ? 'Loading…' : attendance ? MEMBER_ATTENDANCE_LABEL[attendance] : 'Unavailable'
  const initials = `${person.firstName.charAt(0)}${person.lastName.charAt(0)}`.toLocaleUpperCase() || '•'
  return <article className="member-card">
    <span className="member-card__avatar" role="img" aria-label={`${person.fullName}, profile status: ${presenceLabel}`}>
      <EmployeePhoto id={person.externalId} fallback={<span>{initials}</span>} />
      <i className={`member-card__presence member-presence-dot is-${presence}`} title={presenceLabel} />
    </span>
    <span className="member-card__details"><button type="button" className="member-card__name" onClick={onMessage} disabled={!canMessage}
      aria-label={`Chat with ${person.fullName}`}>{person.fullName}</button><small>{person.positionName ?? 'No position on file'}</small></span>
    <span className="member-card__actions"><button type="button" className="member-card__message" disabled={!canMessage} onClick={onMessage}
      aria-label={`Open private chat with ${person.fullName}`} title={canMessage ? `Chat with ${person.fullName}` : 'Chat is not available for this account'}>
      <MessageCircle size={17} />
    </button><small className={`member-card__attendance-label is-${attendance ?? 'unavailable'}`}
      aria-label={`${person.fullName}, attendance: ${attendanceLabel}`} title={`Today's attendance · ${attendanceLabel}`}>{attendanceLabel}</small></span>
  </article>
}

function ChatWindow({ person, onClose }: { person: StoredEmployee; onClose: () => void }): React.JSX.Element {
  const [messages, setMessages] = useState<assetApi.ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)
  /**
   * The newest message of theirs this window has already told the server it has
   * read. Looking at a conversation is reading it — the same rule the home
   * screen's chat dock follows — and without this the badge on the chat icon
   * went on counting a conversation somebody was sitting in front of.
   *
   * A ref rather than state: it must not re-run the effect it is written from,
   * and nothing on screen depends on it.
   */
  const marked = useRef(0)
  const revision = useChat((state) => state.revision)

  useEffect(() => {
    let cancelled = false
    const refresh = async (): Promise<void> => {
      const result = await assetApi.chatWith(person.externalId)
      if (cancelled) return
      if (result.ok) {
        setMessages(result.value.messages)
        setError(null)
        // Only when something of theirs has arrived since the last mark. The
        // refresh runs every four seconds and this would otherwise be a write
        // per tick, for a high-water mark that had not moved.
        const newest = result.value.messages.filter((message) => !message.mine).at(-1)
        if (newest && newest.id > marked.current && document.visibilityState === 'visible' && document.hasFocus()) {
          const read = await assetApi.markChatRead(person.externalId, newest.id)
          if (!cancelled && read.ok) marked.current = newest.id
        }
      } else {
        setError(result.error.message)
      }
      setLoading(false)
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => { cancelled = true; window.removeEventListener('focus', refresh) }
  }, [person.externalId, revision])

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages])

  const submit = async (): Promise<void> => {
    const body = draft.trim()
    if (!body || sending) return
    setSending(true)
    const result = await assetApi.sendChatMessage(person.externalId, body)
    if (result.ok) {
      setMessages((current) => current.some((message) => message.id === result.value.id) ? current : [...current, result.value])
      setDraft('')
      setError(null)
    } else {
      setError(result.error.message)
    }
    setSending(false)
  }

  const initials = `${person.firstName.charAt(0)}${person.lastName.charAt(0)}`.toLocaleUpperCase() || '•'
  return <aside className="chat-window" aria-label={`Private chat with ${person.fullName}`}>
    <header className="chat-window__head">
      <span className="chat-window__avatar" aria-hidden><EmployeePhoto id={person.externalId} fallback={initials} /></span>
      <div><strong>{person.fullName}</strong><small>{person.positionName ?? person.organizationUnitName ?? 'TCF colleague'}</small></div>
      <button type="button" onClick={onClose} aria-label="Close chat"><X size={18} /></button>
    </header>
    <div className="chat-window__messages" aria-live="polite">
      {loading ? <p className="chat-window__state">Loading conversation…</p> : null}
      {!loading && messages.length === 0 && !error ? <p className="chat-window__state">Start a private conversation with {person.firstName}.</p> : null}
      {messages.map((message) => <div className={`chat-message${message.mine ? ' is-mine' : ''}`} key={message.id}>
        <p>{message.body}</p><time dateTime={message.sentAt}>{new Date(message.sentAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</time>
      </div>)}
      <div ref={end} />
    </div>
    {error ? <p className="chat-window__error" role="alert">{error}</p> : null}
    <div className="chat-window__composer">
      <textarea value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={4000} rows={2}
        placeholder="Write a message…" aria-label="Message"
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit() } }} />
      <button type="button" onClick={() => void submit()} disabled={!draft.trim() || sending} aria-label="Send message"><Send size={18} /></button>
    </div>
  </aside>
}

interface RequestState { mine: AssetRequisitionSummary[]; incoming: AssetRequisitionSummary[]; loading: boolean; error: string | null }

function DepartmentRequests({ department, ownDepartment, onOpen }: {
  department: DepartmentId
  ownDepartment: boolean
  onOpen: (screen: 'requisitions' | 'approvals') => void
}): React.JSX.Element {
  const status = useAsset((state) => state.status)
  const connect = useAsset((state) => state.connect)
  const [requests, setRequests] = useState<RequestState>({ mine: [], incoming: [], loading: true, error: null })
  const [reload, setReload] = useState(0)
  const [incomingOpen, setIncomingOpen] = useState(false)
  const controls = useAppControl()
  const computerCount = useComputerUpdates(state => state.pendingCount)
  const computerModule = MODULES.find(module => module.id === 'new-employee-computers')!
  const hasComputers = department === 'it' && ownDepartment && isProgramVisible(computerModule, controls)

  useEffect(() => { if (status === 'idle') void connect() }, [connect, status])
  useEffect(() => {
    if (status === 'connecting' || status === 'idle') return
    if (status === 'failed') {
      setRequests({ mine: [], incoming: [], loading: false, error: 'The ASSET system is not connected yet' })
      return
    }
    let cancelled = false
    setRequests((current) => ({ ...current, loading: true, error: null }))
    const mine = assetApi.requisitions({ scope: 'mine', pageSize: 50 })
    const incoming = ownDepartment ? Promise.all([
      assetApi.requisitions({ scope: 'to-approve', pageSize: 50 }),
      assetApi.requisitions({ scope: 'to-issue', pageSize: 50 })
    ]) : Promise.resolve([])
    void Promise.all([mine, incoming]).then(([mineResult, incomingResults]) => {
      if (cancelled) return
      if (!mineResult.ok || incomingResults.some((result) => !result.ok)) {
        setRequests({ mine: [], incoming: [], loading: false, error: 'Requests could not be loaded from the ASSET system' })
        return
      }
      const warehouse = DEPARTMENT_WAREHOUSE[department]
      const incomingById = new Map<number, AssetRequisitionSummary>()
      for (const result of incomingResults) {
        if (result.ok) for (const request of result.value) if (request.sourceWarehouse.code === warehouse) incomingById.set(request.id, request)
      }
      setRequests({
        mine: mineResult.value.filter((request) => request.sourceWarehouse.code === warehouse),
        incoming: [...incomingById.values()], loading: false, error: null
      })
    }).catch(() => {
      if (!cancelled) setRequests({ mine: [], incoming: [], loading: false, error: 'Requests could not be loaded from the ASSET system' })
    })
    return () => { cancelled = true }
  }, [department, ownDepartment, reload, status])

  return <section className="requests-strip" aria-labelledby="department-requests">
    <div className="requests-strip__intro">
      <span className="requests-strip__icon"><img src={REQUESTS_ARTWORK} alt="" /></span>
      <div><h2 id="department-requests">Requests</h2><p>Open a queue to see full details</p></div>
      <button type="button" className="department-refresh" aria-label="Refresh request counts" title="Refresh request counts"
        onClick={() => status === 'failed' ? void connect() : setReload((value) => value + 1)}><RefreshCw size={15} /></button>
    </div>
    <div className="request-actions">
      <RequestButton title="From Other department" icon={<img src={REQUEST_QUEUE_ARTWORK.incoming} alt="" />} count={Number(requests.incoming.length > 0) + Number(hasComputers && (computerCount ?? 0) > 0)}
        loading={requests.loading || (hasComputers && computerCount === null)} locked={!ownDepartment} onOpen={() => hasComputers ? setIncomingOpen(true) : onOpen('approvals')} />
      <RequestButton title="My request" icon={<img src={REQUEST_QUEUE_ARTWORK.mine} alt="" />} count={Number(requests.mine.length > 0)}
        loading={requests.loading} locked={false} onOpen={() => onOpen('requisitions')} />
    </div>
    {requests.error ? <div className="request-error" role="alert">{requests.error}</div> : null}
    {hasComputers ? <IncomingRequestsDialog open={incomingOpen} onClose={() => setIncomingOpen(false)}
      computerModule={computerModule} computerCount={computerCount} assetCount={requests.incoming.length}
      onOpenAsset={() => onOpen('approvals')} /> : null}
  </section>
}

function IncomingRequestsDialog({ open, onClose, computerModule, computerCount, assetCount, onOpenAsset }: {
  open: boolean; onClose: () => void; computerModule: ModuleDefinition; computerCount: number | null;
  assetCount: number; onOpenAsset: () => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const openModule = useNavigation(state => state.openModule)
  const assetModule = MODULES.find(module => module.id === assetModuleId('it'))!
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else dialog.current?.close()
  }, [open])
  return <dialog ref={dialog} className="department-apps-dialog incoming-requests-dialog" aria-labelledby="incoming-requests-title"
    onCancel={onClose} onClose={onClose}>
    <header><div><span>IT REQUESTS</span><h2 id="incoming-requests-title">From Other department</h2>
      <p>Choose a request queue to review and pick up work.</p></div>
      <button type="button" aria-label="Close incoming requests" onClick={onClose}><X size={20} aria-hidden /></button></header>
    <div className="incoming-requests-dialog__grid">
      <ProgramCard module={{ ...computerModule, summary: 'Computer handovers for new employees' }} requestCount={computerCount}
        showAudience={false} onOpen={() => { onClose(); openModule(computerModule.id) }} />
      <ProgramCard module={{ ...assetModule, name: 'Asset requests', summary: 'Review approvals and issue shared stock' }} requestCount={assetCount}
        showAudience={false} onOpen={() => { onClose(); onOpenAsset() }} />
    </div>
  </dialog>
}

function RequestButton({ title, icon, count, loading, locked, onOpen }: {
  title: string
  icon: React.ReactNode
  count: number
  loading: boolean
  locked: boolean
  onOpen: () => void
}): React.JSX.Element {
  return <button type="button" className="request-action" onClick={onOpen} disabled={locked}>
    <span className="request-action__icon" aria-hidden>{icon}</span>
    <span className="request-action__text"><strong>{title}</strong><small>{locked ? 'Department members only' : 'View request details'}</small></span>
    <b aria-label={`${count} request types`} title="Request types with requests">{locked ? '—' : loading ? '…' : count}</b>
    <ChevronRight size={17} aria-hidden />
  </button>
}

function QuickAccess({ departmentName, itEmail, onSubmit, onOpenIt }: {
  departmentName: string
  itEmail: string | null
  onSubmit?: () => void
  onOpenIt: () => void
}): React.JSX.Element {
  const issueLink = itEmail ? `mailto:${itEmail}?subject=${encodeURIComponent(`${departmentName} issue report`)}` : null
  const contactLink = itEmail ? `mailto:${itEmail}?subject=${encodeURIComponent(`Contact IT from ${departmentName}`)}` : null
  return <section className="quick-access" aria-labelledby="quick-access-title">
    <div className="quick-access__intro">
      <span className="quick-access__mark"><Zap size={25} /></span>
      <div><h2 id="quick-access-title">Quick Access</h2><p>Common tasks to get things done quickly</p></div>
    </div>
    <div className="quick-access__actions">
      {onSubmit && <button type="button" className="quick-access__button is-primary" onClick={onSubmit}><FilePlus2 size={18} />Submit Request</button>}
      {issueLink
        ? <a className="quick-access__button" href={issueLink} target="_blank" rel="noreferrer"><TriangleAlert size={18} />Report an Issue</a>
        : <button type="button" className="quick-access__button" onClick={onOpenIt}><TriangleAlert size={18} />Report an Issue</button>}
      {contactLink
        ? <a className="quick-access__button" href={contactLink} target="_blank" rel="noreferrer"><Mail size={18} />Contact IT</a>
        : <button type="button" className="quick-access__button" onClick={onOpenIt}><Mail size={18} />Contact IT</button>}
    </div>
  </section>
}

function useAttendanceRunStatus(moduleId: string): string | null {
  const runActive = useSession((state) => state.runActive)
  const runCurrent = useSession((state) => state.runCurrent)
  const runUnsaved = useSession((state) => state.runUnsaved)
  if (moduleId !== 'attendance-mail-sender') return null
  if (runActive && runCurrent) return `Sending ${runCurrent.index + 1}/${runCurrent.total}`
  if (runUnsaved) return 'Report not saved'
  return null
}

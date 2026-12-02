import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Network,
  Pencil,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  UserRound,
  Users
} from 'lucide-react'
import type {
  CrossCompanyAssignment,
  EmployeeSyncSummary,
  OrganizationCatalog,
  OrganizationSummary,
  StoredEmployee
} from '@shared/organization'
import type { AppError } from '@shared/types'
import { BackButton } from '@renderer/components/BackButton'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { PROGRAM_ARTWORK } from '@renderer/assets/departments'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import './EmployeeDirectoryScreen.css'
import { OrganizationSettings } from './OrganizationSettings'

type Tab = 'directory' | 'organization' | 'review' | 'settings'

export function EmployeeDirectoryScreen(): React.JSX.Element {
  const canOperate = useCanOperate('employee-directory')
  const closeModule = useNavigation((state) => state.closeModule)
  const backLabel = useModuleBackLabel()
  const [tab, setTab] = useState<Tab>('directory')
  const [summary, setSummary] = useState<OrganizationSummary | null>(null)
  const [catalog, setCatalog] = useState<OrganizationCatalog>({ units: [], positions: [] })
  const [employees, setEmployees] = useState<StoredEmployee[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<AppError | null>(null)
  const [syncOpen, setSyncOpen] = useState(false)
  const [lastSync, setLastSync] = useState<EmployeeSyncSummary | null>(null)
  const [selected, setSelected] = useState<StoredEmployee | null>(null)

  const reload = async (showLoading = true): Promise<void> => {
    if (showLoading) setLoading(true)
    const [summaryResult, employeeResult, catalogResult] = await Promise.all([
      window.api.organization.summary(true),
      window.api.organization.employees(true),
      window.api.organization.catalog(true)
    ])
    if (!summaryResult.ok) setError(summaryResult.error)
    else setSummary(summaryResult.value)
    if (!employeeResult.ok) setError(employeeResult.error)
    else setEmployees(employeeResult.value)
    if (!catalogResult.ok) setError(catalogResult.error)
    else setCatalog(catalogResult.value)
    setLoading(false)
  }

  useEffect(() => {
    void reload()
  }, [])

  const unresolved = employees.filter(
    (employee) => employee.assignmentResolution !== 'RESOLVED' && employee.isActive
  )

  return (
    <div className="directory-page">
      <header className="directory-head">
        <div className="directory-head__inner">
          <div className="directory-title-row">
            <BackButton className="directory-back portal-back-position" label={backLabel} onClick={closeModule} />
            <img className="directory-title-artwork" src={PROGRAM_ARTWORK['employee-directory']} alt="" draggable={false} />
            <div>
              <h1>Employee Directory</h1>
              <p>Company structure, job positions and access profiles</p>
            </div>
            <Button
              variant="primary"
              icon={<RefreshCw size={15} strokeWidth={1.9} />}
              disabled={!canOperate} onClick={() => setSyncOpen(true)}
            >
              Sync from TCG Workspace
            </Button>
          </div>
        </div>
      </header>

      <main className="directory-main">
        {error ? (
          <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} />
        ) : null}

        <SummaryStrip summary={summary} unresolved={unresolved.length} loading={loading} />

        {lastSync ? <SyncResult result={lastSync} /> : null}

        <nav className="directory-tabs" aria-label="Employee directory sections">
          <TabButton active={tab === 'directory'} onClick={() => setTab('directory')} icon={UserRound}>
            Directory
          </TabButton>
          <TabButton active={tab === 'organization'} onClick={() => setTab('organization')} icon={Network}>
            Organization
          </TabButton>
          <TabButton active={tab === 'review'} onClick={() => setTab('review')} icon={AlertTriangle} count={unresolved.length}>
            Needs review
          </TabButton>
          <TabButton active={tab === 'settings'} onClick={() => setTab('settings')} icon={Settings2}>
            Organization settings
          </TabButton>
        </nav>

        {loading ? (
          <div className="directory-empty"><RefreshCw className="spin" /> Reading employee database…</div>
        ) : tab === 'directory' ? (
          <DirectoryTable employees={employees} onSelect={canOperate ? setSelected : () => {}} />
        ) : tab === 'organization' ? (
          <OrganizationTree catalog={catalog} />
        ) : tab === 'settings' ? (
          <OrganizationSettings employees={employees} onChanged={() => reload(false)} />
        ) : (
          <ReviewList employees={unresolved} onSelect={canOperate ? setSelected : () => {}} />
        )}
      </main>

      {syncOpen ? (
        <SyncDialog
          onClose={() => setSyncOpen(false)}
          onSynced={async (result) => {
            setLastSync(result)
            setSyncOpen(false)
            await reload()
          }}
        />
      ) : null}

      {selected ? (
        <EmployeeEditor
          employee={selected}
          employees={employees}
          catalog={catalog}
          onClose={() => setSelected(null)}
          onSaved={async () => {
            setSelected(null)
            await reload()
          }}
          onError={setError}
        />
      ) : null}
    </div>
  )
}

function SummaryStrip({
  summary,
  unresolved,
  loading
}: {
  summary: OrganizationSummary | null
  unresolved: number
  loading: boolean
}): React.JSX.Element {
  const cards = [
    { label: 'Employees', value: summary?.employees.total ?? 0, icon: Users },
    { label: 'Active', value: summary?.employees.active ?? 0, icon: CheckCircle2 },
    { label: 'With email', value: summary?.employees.withEmail ?? 0, icon: ShieldCheck },
    { label: 'Needs review', value: unresolved, icon: AlertTriangle }
  ]
  return (
    <div className="directory-stats" aria-busy={loading}>
      {cards.map(({ label, value, icon: Icon }) => (
        <div className="directory-stat" key={label}>
          <Icon size={17} strokeWidth={1.8} aria-hidden />
          <div><span>{label}</span><strong className="mono">{value}</strong></div>
        </div>
      ))}
      <div className="directory-stat directory-stat--sync">
        <Database size={17} strokeWidth={1.8} aria-hidden />
        <div>
          <span>Last sync</span>
          <strong>{summary?.lastSync ? formatDate(summary.lastSync.completedAt) : 'Never'}</strong>
        </div>
      </div>
    </div>
  )
}

function SyncResult({ result }: { result: EmployeeSyncSummary }): React.JSX.Element {
  return (
    <div className={`sync-result${result.failed ? ' sync-result--partial' : ''}`} role="status">
      {result.failed ? <AlertTriangle size={17} strokeWidth={2} /> : <CheckCircle2 size={17} strokeWidth={2} />}
      <span>{result.failed ? 'Sync completed with errors' : result.coverage?.missingActive ? 'Synced — roster needs review' : 'Directory synced'}</span>
      <span className="mono">{result.received} received</span>
      <span className="mono">{result.inserted} added</span>
      <span className="mono">{result.updated} updated</span>
      <span className="mono">{result.failed} failed</span>
      {result.coverage ? <span className="sync-result__coverage">
        {result.coverage.roster} roster entries across {result.coverage.departments} departments · {result.coverage.detailed} detailed profiles refreshed · {result.coverage.retained} previous records retained.
        {result.coverage.detailsUnavailable ? ' Detailed profiles are temporarily unavailable; existing details were kept.' : result.coverage.detailed < result.coverage.roster ? ' Other profile details are limited by your TCG access; existing values were kept.' : ''}
        {result.coverage.missingActive ? ` ${result.coverage.missingActive} previously active employees were absent from the roster and kept for review.` : ''}
      </span> : null}
    </div>
  )
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  count,
  children
}: {
  active: boolean
  onClick: () => void
  icon: typeof UserRound
  count?: number
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button type="button" className={active ? 'directory-tab directory-tab--active' : 'directory-tab'} onClick={onClick}>
      <Icon size={15} strokeWidth={1.9} /> {children}
      {count ? <span className="directory-tab__count mono">{count}</span> : null}
    </button>
  )
}

function DirectoryTable({
  employees,
  onSelect
}: {
  employees: StoredEmployee[]
  onSelect: (employee: StoredEmployee) => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'active' | 'all' | 'inactive'>('active')
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return employees.filter((employee) => {
      if (scope === 'active' && !employee.isActive) return false
      if (scope === 'inactive' && employee.isActive) return false
      if (!needle) return true
      return [employee.fullName, employee.employeeCode, employee.email, employee.organizationUnitName]
        .filter(Boolean)
        .some((value) => value?.toLocaleLowerCase().includes(needle))
    })
  }, [employees, query, scope])

  return (
    <section className="directory-card">
      <div className="directory-toolbar">
        <label className="directory-search">
          <Search size={15} strokeWidth={1.8} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, employee ID or email" />
        </label>
        <select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}>
          <option value="active">Active employees</option>
          <option value="inactive">Inactive employees</option>
          <option value="all">All employees</option>
        </select>
        <span className="directory-toolbar__count mono">{shown.length} rows</span>
      </div>
      <div className="directory-table-wrap">
        <table className="directory-table">
          <thead><tr><th>Employee</th><th>ID</th><th>Organization</th><th>Position</th><th>TCG access role</th><th>Reports to</th><th>Mapping</th><th /></tr></thead>
          <tbody>
            {shown.map((employee) => (
              <tr key={employee.id} className={!employee.isActive ? 'directory-row--inactive' : undefined}>
                <td><strong>{employee.fullName}</strong><small>{employee.email ?? 'No email'}</small></td>
                <td className="mono">{employee.employeeCode ?? '—'}</td>
                <td>{employee.organizationUnitName ?? employee.externalDepartment ?? 'Not assigned'}{employee.organizationUnitName && employee.externalDepartment && employee.organizationUnitName !== employee.externalDepartment ? <small>{employee.externalDepartment}</small> : null}</td>
                <td>{employee.positionName ?? employee.externalPosition ?? '—'}</td>
                <td>{employee.externalRole ?? '—'}</td>
                <td>{employee.managerName ?? '—'}</td>
                <td><MappingBadge employee={employee} /></td>
                <td><button type="button" className="directory-edit" onClick={() => onSelect(employee)} aria-label={`Edit ${employee.fullName}`}><Pencil size={14} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 ? <div className="directory-empty">No employees match this view.</div> : null}
    </section>
  )
}

function MappingBadge({ employee }: { employee: StoredEmployee }): React.JSX.Element {
  const status = employee.assignmentResolution ?? 'UNRESOLVED'
  return <span className={`mapping-badge mapping-badge--${status.toLocaleLowerCase()}`}>{status}</span>
}

function OrganizationTree({ catalog }: { catalog: OrganizationCatalog }): React.JSX.Element {
  const ordered: OrganizationCatalog['units'] = []
  const visited = new Set<string>()
  const totals = new Map<string, number>()
  const visit = (unit: OrganizationCatalog['units'][number]): number => {
    if (visited.has(unit.id)) return 0
    visited.add(unit.id); ordered.push(unit)
    const total = unit.employeeCount + catalog.units.filter(child => child.parentId === unit.id).reduce((sum, child) => sum + visit(child), 0)
    totals.set(unit.id, total)
    return total
  }
  for (const unit of catalog.units.filter(unit => !unit.parentId)) visit(unit)
  for (const unit of catalog.units) if (!visited.has(unit.id)) visit(unit)
  return (
    <section className="directory-card organization-tree">
      <div className="organization-tree__head"><Building2 size={17} /><span>Organization structure</span></div>
      {ordered.map((unit) => (
        <div className="organization-node" key={unit.id} style={{ paddingLeft: `${16 + unit.depth * 30}px` }}>
          <span className={`organization-node__type organization-node__type--${unit.type.toLocaleLowerCase()}`}>{unit.type}</span>
          <strong>{unit.name}</strong>
          <span className="organization-node__count mono">{totals.get(unit.id) ?? 0} employees</span>
        </div>
      ))}
    </section>
  )
}

function ReviewList({
  employees,
  onSelect
}: {
  employees: StoredEmployee[]
  onSelect: (employee: StoredEmployee) => void
}): React.JSX.Element {
  if (employees.length === 0) {
    return <div className="directory-empty directory-empty--card"><CheckCircle2 /> Every active employee has a resolved organization assignment.</div>
  }
  return (
    <section className="directory-card review-list">
      <div className="review-list__intro">
        <AlertTriangle size={18} />
        <div><strong>{employees.length} employees need review</strong><p>API values were kept unchanged. Choose the correct unit and position instead of letting the system guess.</p></div>
      </div>
      {employees.map((employee) => (
        <button type="button" className="review-row" key={employee.id} onClick={() => onSelect(employee)}>
          <span><strong>{employee.fullName}</strong><small className="mono">{employee.employeeCode ?? employee.externalId}</small></span>
          <span><small>API entity</small>{employee.externalEntityId ?? '—'}</span>
          <span><small>API department/team</small>{[employee.externalDepartment, employee.externalTeamId].filter(Boolean).join(' / ') || '—'}</span>
          <MappingBadge employee={employee} />
          <Pencil size={15} />
        </button>
      ))}
    </section>
  )
}

function SyncDialog({
  onClose,
  onSynced
}: {
  onClose: () => void
  onSynced: (result: EmployeeSyncSummary) => Promise<void>
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AppError | null>(null)

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await window.api.organization.syncEmployees()
    if (!result.ok) {
      setError(result.error)
      setBusy(false)
      return
    }
    await onSynced(result.value)
  }

  return (
    <div className="directory-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <form className="directory-dialog" onSubmit={submit}>
        <div className="directory-dialog__icon"><RefreshCw size={21} /></div>
        <h2>Sync employee directory</h2>
        <p>IT, HR and system administrators can refresh the company employee roster from TCG Workspace. Additional profile details follow your TCG access. Existing details and employees absent from the response are retained.</p>
        {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} /> : null}
        <div className="directory-dialog__actions">
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy} icon={busy ? <RefreshCw className="spin" size={15} /> : <ShieldCheck size={15} />}>
            {busy ? 'Synchronizing…' : 'Sync now'}
          </Button>
        </div>
      </form>
    </div>
  )
}

function EmployeeEditor({
  employee,
  employees,
  catalog,
  onClose,
  onSaved,
  onError
}: {
  employee: StoredEmployee
  employees: StoredEmployee[]
  catalog: OrganizationCatalog
  onClose: () => void
  onSaved: () => Promise<void>
  onError: (error: AppError) => void
}): React.JSX.Element {
  const [unitId, setUnitId] = useState(employee.organizationUnitId ?? '')
  const [positionId, setPositionId] = useState(catalog.positions.find((position) => position.code === employee.positionCode)?.id ?? '')
  const [managerId, setManagerId] = useState(employee.managerId ?? '')
  const [cross, setCross] = useState<CrossCompanyAssignment[]>([])
  const [targetEntity, setTargetEntity] = useState('')
  const [serviceType, setServiceType] = useState('')
  const [allocation, setAllocation] = useState('')
  const [busy, setBusy] = useState(false)
  const companies = catalog.units.filter((unit) => unit.type === 'COMPANY' && unit.legalEntityId)

  useEffect(() => {
    void window.api.organization.crossCompanyAssignments(employee.id).then((result) => {
      if (result.ok) setCross(result.value)
    })
  }, [employee.id])

  const save = async (): Promise<void> => {
    if (!unitId || !positionId || busy) return
    setBusy(true)
    const assignment = await window.api.organization.setAssignment({ employeeId: employee.id, organizationUnitId: unitId, positionId })
    if (!assignment.ok) { onError(assignment.error); setBusy(false); return }
    const manager = await window.api.organization.setManager({ employeeId: employee.id, managerEmployeeId: managerId || null })
    if (!manager.ok) { onError(manager.error); setBusy(false); return }
    await onSaved()
  }

  const addCross = async (): Promise<void> => {
    if (!targetEntity || !serviceType.trim()) return
    const result = await window.api.organization.addCrossCompanyAssignment({
      employeeId: employee.id,
      targetLegalEntityId: targetEntity,
      serviceType,
      allocationPercent: allocation === '' ? null : Number(allocation)
    })
    if (!result.ok) { onError(result.error); return }
    const refreshed = await window.api.organization.crossCompanyAssignments(employee.id)
    if (refreshed.ok) setCross(refreshed.value)
    setTargetEntity(''); setServiceType(''); setAllocation('')
  }

  return (
    <div className="directory-modal" role="presentation">
      <div className="employee-editor">
        <div className="employee-editor__head"><div><span className="label">EMPLOYEE STRUCTURE</span><h2>{employee.fullName}</h2><p className="mono">{employee.employeeCode ?? employee.externalId}</p></div><button type="button" onClick={onClose}>Close</button></div>
        <div className="employee-editor__section">
          <h3>Primary assignment</h3>
          <div className="employee-editor__grid">
            <label><span>Organization unit</span><select value={unitId} onChange={(event) => setUnitId(event.target.value)}><option value="">Select unit</option>{catalog.units.filter((unit) => unit.type !== 'GROUP').map((unit) => <option key={unit.id} value={unit.id}>{'— '.repeat(Math.max(0, unit.depth - 1))}{unit.name}</option>)}</select></label>
            <label><span>Position</span><select value={positionId} onChange={(event) => setPositionId(event.target.value)}><option value="">Select position</option>{catalog.positions.map((position) => <option key={position.id} value={position.id}>{position.name}</option>)}</select></label>
            <label className="employee-editor__wide"><span>Direct manager</span><select value={managerId} onChange={(event) => setManagerId(event.target.value)}><option value="">No direct manager</option>{employees.filter((item) => item.id !== employee.id && item.isActive).map((item) => <option key={item.id} value={item.id}>{item.fullName} · {item.positionName ?? 'No position'}</option>)}</select></label>
          </div>
          <p className="employee-editor__source">API: {[employee.externalEntityId, employee.externalDepartment, employee.externalTeamId, employee.externalPosition].filter(Boolean).join(' · ') || 'No organization values'}</p>
        </div>
        <div className="employee-editor__section">
          <h3>Cross-company work</h3>
          {cross.map((item) => <div className="cross-row" key={item.id}><span><strong>{item.targetLegalEntityName}</strong><small>{item.serviceType}{item.allocationPercent === null ? '' : ` · ${item.allocationPercent}%`}</small></span><button type="button" onClick={async () => { await window.api.organization.removeCrossCompanyAssignment(item.id); setCross(cross.filter((entry) => entry.id !== item.id)) }}>Remove</button></div>)}
          <div className="cross-add">
            <select value={targetEntity} onChange={(event) => setTargetEntity(event.target.value)}><option value="">Service company</option>{companies.map((company) => <option key={company.id} value={company.legalEntityId ?? ''}>{company.name}</option>)}</select>
            <input value={serviceType} onChange={(event) => setServiceType(event.target.value)} placeholder="Service type, e.g. IT Support" />
            <input type="number" min="0" max="100" value={allocation} onChange={(event) => setAllocation(event.target.value)} placeholder="%" />
            <Button size="sm" onClick={addCross}>Add</Button>
          </div>
        </div>
        <div className="employee-editor__actions">
          {employee.assignmentSource === 'MANUAL' ? <Button onClick={async () => { const result = await window.api.organization.clearAssignment(employee.id); if (!result.ok) onError(result.error); else await onSaved() }}>Use API assignment</Button> : <span />}
          <div><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy || !unitId || !positionId}>{busy ? 'Saving…' : 'Save structure'}</Button></div>
        </div>
      </div>
    </div>
  )
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

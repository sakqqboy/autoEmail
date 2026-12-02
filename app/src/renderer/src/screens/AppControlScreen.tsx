import { useEffect, useState } from 'react'
import { Check, Globe2, Layers3, LockKeyhole, RefreshCw, Search, X } from 'lucide-react'
import { DEPARTMENTS, MODULES, type DepartmentId, type ModuleId, type ModuleDefinition } from '@shared/departments'
import { isProgramEnabled, type ProgramAccessLevel, type ProgramGroup, type ProgramGroupChange } from '@shared/appControl'
import { PROGRAM_ARTWORK } from '@renderer/assets/departments'
import { PageFrame } from '@renderer/components/PageFrame'
import { useAppControl } from '@renderer/state/appControl'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import './AppControlScreen.css'

export function AppControlScreen(): React.JSX.Element {
  const close = useNavigation(state => state.closeModule), back = useModuleBackLabel()
  const controls = useAppControl()
  const [tab, setTab] = useState<'groups' | 'assign'>('groups')
  const [department, setDepartment] = useState<DepartmentId>('it')
  const [scope, setScope] = useState<'all' | 'department' | 'public'>('all')
  const [owner, setOwner] = useState<DepartmentId | 'all'>('all')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<ModuleId | null>(null)
  const [editing, setEditing] = useState<ProgramGroupChange | null>(null)
  const [message, setMessage] = useState(''), [error, setError] = useState('')
  useEffect(() => { void controls.refresh() }, [controls.refresh])
  const groups = controls.catalog
  const publicCount = groups.filter(group => group.scope === 'public').length
  const rows = controls.matrix.filter(row => row.department === department)
  const assigned = rows.filter(row => row.level !== 'none' && groups.some(group => group.moduleId === row.moduleId && group.scope === 'public')).length
  const visible = MODULES.filter(module => {
    const group = groups.find(item => item.moduleId === module.id)
    const matches = (module.name + ' ' + module.summary).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    return matches && (tab === 'assign' ? group?.scope === 'public' :
      (scope === 'all' || group?.scope === scope) && (owner === 'all' || group?.ownerDepartment === owner))
  })
  const perform = async (id: ModuleId, action: () => Promise<string | null>, success: string): Promise<void> => {
    setBusy(id); setError(''); setMessage('')
    try {
      const failure = await action()
      if (failure) { setError(failure); await controls.refresh() }
      else { setMessage(success); setEditing(null) }
    } catch { setError('Changes could not be saved. Refresh and try again.') }
    finally { setBusy(null) }
  }
  const saveAccess = (id: ModuleId, level: ProgramAccessLevel): void => {
    const row = rows.find(item => item.moduleId === id)
    if (row) void perform(id, () => controls.setAccess(department, id, level, row.revision),
      'Assignment saved. This department can find its assigned public programs on its own page.')
  }
  return <PageFrame back={{ label: back, onClick: close }} title="App control"
    lede="Organize programs first, then choose which departments can use them.">
    <div className="app-control">
      <header className="app-control__summary">
        <img src={PROGRAM_ARTWORK['app-control']} alt="" />
        <div><span className="app-control__eyebrow">IT WORKSPACE</span><h2>Programs, clearly assigned</h2>
          <p>Department programs belong to one department. Public programs are available only to departments assigned by IT.</p></div>
        <button className="app-control__button" disabled={busy !== null} onClick={() => void controls.refresh()}><RefreshCw size={16} />Refresh</button>
      </header>
      <nav className="app-control__tabs" aria-label="App control pages">
        <button aria-pressed={tab === 'groups'} disabled={busy !== null} onClick={() => { setTab('groups'); setQuery(''); setEditing(null) }}>
          <Layers3 size={20} /><span><strong>1. Program groups</strong><small>All {MODULES.length} programs · classification and availability</small></span></button>
        <button aria-pressed={tab === 'assign'} disabled={busy !== null} onClick={() => { setTab('assign'); setQuery(''); setEditing(null) }}>
          <Globe2 size={20} /><span><strong>2. Assign public programs</strong><small>Choose a department and its programs</small></span></button>
      </nav>
      {(controls.error || error) && <p role="alert" className="app-control__error">{error || controls.error}</p>}
      {message && <p role="status" className="app-control__message"><Check size={16} />{message}</p>}
      {!controls.loaded && <p role="status">Loading program catalogue…</p>}
      {controls.loaded && !controls.canManage && <p className="app-control__message"><LockKeyhole size={17} />Only IT can organize or assign programs.</p>}
      {controls.loaded && controls.canManage && <>
        {tab === 'groups' ? <div className="app-control__filters">
          <div className="app-control__segments" aria-label="Program classification">
            {(['all','department','public'] as const).map(value => <button key={value} aria-pressed={scope === value} onClick={() => setScope(value)}>
              {value === 'all' ? 'All programs' : value === 'department' ? 'Department only' : 'Public'} <b>{value === 'all' ? MODULES.length : value === 'public' ? publicCount : groups.length - publicCount}</b>
            </button>)}
          </div>
          <label>Department<select aria-label="Filter program department" value={owner} onChange={event => setOwner(event.target.value as typeof owner)}>
            <option value="all">All departments</option>{DEPARTMENTS.map(item => <option key={item.id} value={item.id}>{item.fullName}</option>)}
          </select></label>
        </div> : <section className="app-control__receiving">
          <div><h2>Assign programs to a department</h2><p>Select a department. Checked programs appear on that department's page.</p></div>
          <label>Receiving department<select aria-label="Receiving department" disabled={busy !== null} value={department} onChange={event => {setDepartment(event.target.value as DepartmentId); setMessage(''); setError('')}}>
            {DEPARTMENTS.map(item => <option key={item.id} value={item.id}>{item.fullName}</option>)}
          </select></label>
          <strong className="app-control__assigned-count">{assigned} / {publicCount} assigned</strong>
        </section>}
        <div className="app-control__search-row">
          <label className="app-control__search"><Search size={17} /><input aria-label="Search all programs" placeholder={tab === 'groups' ? 'Search all programs, e.g. Email for New Employee' : 'Search public programs'} value={query} onChange={event => setQuery(event.target.value)} />
            {query && <button aria-label="Clear program filter" onClick={() => setQuery('')}><X size={16} /></button>}</label>
          <span role="status">{visible.length} {visible.length === 1 ? 'program' : 'programs'}</span>
        </div>
        <div className="app-control__list">
          {visible.map(module => {
            const group = groups.find(item => item.moduleId === module.id), fixed = module.id === 'app-control' || module.id === 'pc-setup'
            const row = rows.find(item => item.moduleId === module.id), enabled = isProgramEnabled(module, controls)
            const active = row && row.level !== 'none'
            return <article className="app-control__row" data-program={module.id} key={module.id}>
              <ProgramIdentity module={module} />
              {tab === 'groups' ? <>
                <div className="app-control__classification"><span className={group?.scope === 'public' ? 'is-public' : ''}>
                  {group?.scope === 'public' ? <Globe2 size={14} /> : <LockKeyhole size={14} />}{group?.scope === 'public' ? 'Public' : 'Department only'}</span>
                  <small>{DEPARTMENTS.find(item => item.id === group?.ownerDepartment)?.fullName ?? 'Catalogue not loaded'}</small></div>
                <span className={enabled ? 'app-control__status' : 'app-control__status is-disabled'}>{enabled ? 'Enabled' : 'Disabled'}</span>
                <button className="app-control__button" aria-label={`Edit ${module.name} group`} disabled={fixed || !group || busy !== null} onClick={() => {setEditing({...group!,ownerAccess:controls.matrix.find(item=>item.moduleId===module.id&&item.department===group?.ownerDepartment)?.level ?? 'manage'}); setError(''); setMessage('')}}>{fixed ? 'IT only' : 'Edit group'}</button>
                {!fixed && <button className="app-control__availability" disabled={busy !== null} aria-label={`${enabled ? 'Disable' : 'Enable'} ${module.name}`} onClick={() => void perform(module.id, () => controls.setEnabled(module.id, !enabled), 'Program availability saved.')}>{enabled ? 'Disable' : 'Enable'}</button>}
                {editing?.moduleId === module.id && <div className="app-control__editor">
                  <label>Program group<select aria-label="Program group" disabled={busy !== null} value={editing.scope} onChange={event => setEditing({...editing,scope:event.target.value as ProgramGroup['scope']})}>
                    <option value="department">Department only</option><option value="public">Public · assign to other departments</option></select></label>
                  <label>{editing.scope === 'department' ? 'Department with access' : 'Program owner'}<select aria-label="Program department" disabled={busy !== null} value={editing.ownerDepartment} onChange={event => setEditing({...editing,ownerDepartment:event.target.value as DepartmentId,ownerAccess:'manage'})}>
                    {DEPARTMENTS.map(item => <option key={item.id} value={item.id}>{item.fullName}</option>)}</select></label>
                  {editing.scope === 'department' && <label>Department access<select aria-label="Department program access" disabled={busy !== null} value={editing.ownerAccess ?? 'manage'} onChange={event=>setEditing({...editing,ownerAccess:event.target.value as ProgramAccessLevel})}><option value="manage">Full access</option><option value="view">View only</option><option value="none">No access</option></select></label>}
                  <p>{editing.scope === 'department' ? 'Access applies only to the selected department. Assignments to other departments will be removed.' : 'Existing assignments are kept. Use Assign public programs to choose additional departments.'}</p>
                  <div><button className="app-control__button" disabled={busy !== null} onClick={() => setEditing(null)}>Cancel</button>
                    <button className="app-control__button is-primary" disabled={busy !== null || (editing.scope === group?.scope && editing.ownerDepartment === group?.ownerDepartment && (editing.scope === 'public' || editing.ownerAccess === controls.matrix.find(item=>item.moduleId===module.id&&item.department===group?.ownerDepartment)?.level))} onClick={() => void perform(module.id, () => controls.setGroup(editing), 'Program group saved.')}>{busy === module.id ? 'Saving…' : 'Save group'}</button></div>
                </div>}
              </> : <div className="app-control__assignment">
                <label className="app-control__assign-check"><input type="checkbox" aria-label={`Assign ${module.name} to ${department}`} checked={Boolean(active)} disabled={!row || busy !== null} onChange={event => saveAccess(module.id, event.target.checked ? 'manage' : 'none')} />{active ? 'Assigned' : 'Not assigned'}</label>
                <label>Access level<select aria-label={`${module.name} access for ${department}`} disabled={!active || busy !== null} value={active ? row.level : 'manage'} onChange={event => saveAccess(module.id, event.target.value as ProgramAccessLevel)}>
                  <option value="manage">Full access</option><option value="view">View only</option></select></label>
                {!enabled && <small>Disabled globally. Enable it in Program groups before use.</small>}
              </div>}
            </article>
          })}
          {visible.length === 0 && <div className="app-control__empty"><Search size={24} /><h3>No matching programs</h3><p>{tab === 'assign' ? 'Make a program public in Program groups, or clear your search.' : 'Try another program name or clear the filters.'}</p></div>}
        </div>
        <p className="app-control__footnote">Assignments control program access. Existing record ownership and approval workflows still apply. App control always remains IT only.</p>
      </>}
    </div>
  </PageFrame>
}

function ProgramIdentity({module}: {module: ModuleDefinition}): React.JSX.Element {
  return <div className="app-control__identity"><img src={PROGRAM_ARTWORK[module.id]} alt="" />
    <div><strong>{module.name}</strong><p>{module.summary}</p></div></div>
}


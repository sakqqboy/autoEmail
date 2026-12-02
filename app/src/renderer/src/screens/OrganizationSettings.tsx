import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useState } from 'react'
import type { StoredEmployee } from '@shared/organization'
import { Button } from '@renderer/components/Button'
import './OrganizationSettings.css'

type Section =
  | 'units'
  | 'types'
  | 'positions'
  | 'profiles'
  | 'bindings'
  | 'source'
interface Row {
  id?: string
  code?: string
  name?: string
  type?: string
  parentId?: string | null
  depth?: number
  kind?: string
  rankOrder?: number
  isManagement?: boolean
  active?: boolean
  rowVersion: number
  attendanceScope?: string
  lowerRankOnly?: boolean
  grants?: Record<string, boolean>
  profileId?: string
  targetType?: string
  targetId?: string
}
interface SourcePermission {
  role: string
  resource: string
  [action: string]: string | boolean
}
interface Configuration {
  types: Row[]
  units: Row[]
  positions: Row[]
  profiles: Row[]
  bindings: Row[]
  canEdit: boolean
  canManageAccess: boolean
  sourceRoles: Array<{ key: string; rank: number; hidden: boolean }>
  source: null | {
    capturedAt: string
    roles: Array<{ key: string; rank: number; hidden: boolean }>
    permissions: SourcePermission[]
    resources: Array<{ key: string; label: string }>
    counts: Record<string, number>
  }
}
const sections: Array<[Section, string]> = [
  ['units', 'Organization units'],
  ['types', 'Unit types'],
  ['positions', 'Job positions'],
  ['profiles', 'Access profiles'],
  ['bindings', 'Access assignments'],
  ['source', 'TCG source permissions']
]
const permissionLabels: Record<string, string> = {
  manageDirectory: 'Manage employee assignments',
  syncDirectory: 'Refresh employee details from Workspace',
  manageStructure: 'Manage organization structure and positions',
  readTerminalScans: 'Read raw finger scan records',
  attendanceMail: 'Prepare attendance mail for all employees',
  provisionMail: 'Create employee mailboxes',
  postAnnouncements: 'Post department announcements'
}
const scopeLabels: Record<string, string> = {
  SELF: 'Own attendance',
  REPORTS: 'Reporting chain',
  UNIT: 'Own organization unit',
  SUBTREE: 'Own unit and child units',
  TEAM: 'Own team',
  ALL: 'All employees'
}
const bindingLabels: Record<string, string> = {
  EVERYONE: 'Everyone',
  EMPLOYEE: 'Employee',
  SOURCE_ROLE: 'TCG access role',
  POSITION: 'Job position',
  UNIT: 'Organization unit',
  SUBTREE: 'Unit and child units',
  FUNCTION: 'Functional department'
}

export function OrganizationSettings({
  employees,
  onChanged
}: {
  employees: StoredEmployee[]
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const canOperate = useCanOperate('employee-directory')
  const [config, setConfig] = useState<Configuration | null>(null)
  const [section, setSection] = useState<Section>('units')
  const [editing, setEditing] = useState<Row | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [role, setRole] = useState('')
  const reload = async () => {
    const result = await window.api.asset.request<Configuration>({
      path: '/workspace/organization/config'
    })
    if (result.ok) setConfig(result.value)
    else setError(result.error.message)
  }
  useEffect(() => {
    void reload()
  }, [])
  const begin = (row?: Row) => {
    setError('')
    setEditing(
      row
        ? { ...row, grants: { ...row.grants } }
        : {
            id: crypto.randomUUID(),
            code: '',
            name: '',
            type:
              config?.types.find((type) => type.kind === 'UNIT')?.code ??
              'DEPARTMENT',
            parentId: null,
            kind: 'UNIT',
            rankOrder: 0,
            isManagement: false,
            active: true,
            attendanceScope: 'SELF',
            lowerRankOnly: false,
            grants: {},
            profileId: config?.profiles[0]?.id ?? '',
            targetType: 'EMPLOYEE',
            targetId: '',
            rowVersion: 0
          }
    )
  }
  const field = (key: keyof Row, value: unknown) =>
    setEditing((previous) => (previous ? { ...previous, [key]: value } : null))
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!editing || section === 'source' || busy) return
    const row = editing,
      id = section === 'types' ? row.code : row.id
    const body =
      section === 'types'
        ? { name: row.name, kind: row.kind, rowVersion: row.rowVersion }
        : section === 'units'
          ? {
              code: row.code,
              name: row.name,
              type: row.type,
              parentId: row.parentId ?? null,
              active: row.active,
              rowVersion: row.rowVersion
            }
          : section === 'positions'
            ? {
                code: row.code,
                name: row.name,
                rankOrder: row.rankOrder,
                isManagement: row.isManagement,
                active: row.active,
                rowVersion: row.rowVersion
              }
            : section === 'profiles'
              ? {
                  name: row.name,
                  attendanceScope: row.attendanceScope,
                  lowerRankOnly: row.lowerRankOnly,
                  grants: row.grants,
                  active: row.active,
                  rowVersion: row.rowVersion
                }
              : {
                  profileId: row.profileId,
                  targetType: row.targetType,
                  targetId: row.targetId ?? '',
                  active: row.active,
                  rowVersion: row.rowVersion
                }
    setBusy(true)
    setError('')
    try {
      const result = await window.api.asset.request({
        method: 'PUT',
        path: `/workspace/organization/${section}/${encodeURIComponent(id ?? '')}`,
        body
      })
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      setEditing(null)
      await Promise.all([reload(), onChanged()])
    } catch {
      setError('Organization settings could not be saved. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  const targetOptions = (): Array<{ id: string; name: string }> => {
    if (!config || !editing) return []
    if (editing.targetType === 'EMPLOYEE')
      return employees.map((person) => ({
        id: person.externalId,
        name: `${person.fullName}${person.employeeCode ? ` · ${person.employeeCode}` : ''}`
      }))
    if (editing.targetType === 'SOURCE_ROLE')
      return config.sourceRoles.map((role) => ({
        id: role.key,
        name: role.key
      }))
    if (editing.targetType === 'POSITION')
      return config.positions.map((position) => ({
        id: position.id!,
        name: position.name!
      }))
    if (editing.targetType === 'FUNCTION')
      return ['accounting', 'audit', 'hr', 'it', 'legal', 'ma'].map((id) => ({
        id,
        name: (
          {
            accounting: 'Accounting',
            audit: 'Audit',
            hr: 'Human Resources',
            it: 'Information Technology',
            legal: 'Legal',
            ma: 'Management Advisory'
          } as Record<string, string>
        )[id]
      }))
    return config.units
      .filter((unit) => unit.active)
      .map((unit) => ({
        id: unit.id!,
        name: `${'— '.repeat(Math.min(unit.depth ?? 0, 12))}${unit.name}`
      }))
  }
  const targetName = (row: Row): string => {
    if (row.targetType === 'EVERYONE') return 'Everyone'
    if (row.targetType === 'EMPLOYEE')
      return (
        employees.find((person) => person.externalId === row.targetId)
          ?.fullName ??
        row.targetId ??
        ''
      )
    if (row.targetType === 'POSITION')
      return (
        config?.positions.find((position) => position.id === row.targetId)
          ?.name ??
        row.targetId ??
        ''
      )
    return (
      config?.units.find((unit) => unit.id === row.targetId)?.name ??
      row.targetId ??
      ''
    )
  }
  const allowed =
    canOperate && config &&
    (section === 'profiles' || section === 'bindings'
      ? config.canManageAccess
      : config.canEdit)
  const sourceRows = (config?.source?.permissions ?? []).filter(
    (row) => !role || row.role === role
  )
  return (
    <section className="directory-card org-settings">
      <div className="org-settings__head">
        <div>
          <h2>Organization settings</h2>
          <p>
            Configure hierarchy, job positions and access without changing
            application code.
          </p>
        </div>
      </div>
      <nav className="org-settings__tabs" aria-label="Organization settings">
        {sections
          .filter(
            ([key]) =>
              !['profiles', 'bindings', 'source'].includes(key) ||
              config?.canManageAccess
          )
          .map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={section === key}
              disabled={busy}
              onClick={() => {
                setSection(key)
                setEditing(null)
                setError('')
              }}
            >
              {label}
            </button>
          ))}
      </nav>
      {error && (
        <div className="org-settings__error" role="alert">
          {error}
        </div>
      )}
      {!config ? (
        <p>Reading organization settings…</p>
      ) : section === 'source' ? (
        <>
          <p className="org-settings__note">
            {config.source
              ? `TCG snapshot: ${new Date(config.source.capturedAt).toLocaleString('en-GB')} · ${config.source.roles.length} defined roles · ${config.source.permissions.length} stored permission rows`
              : 'No administrative TCG snapshot has been imported.'}
          </p>
          <p className="org-settings__note">
            TCG source permissions are a reference. Local access profiles
            control this application's organization and attendance workflows.
            TCG also applies code overrides and ownership checks.
          </p>
          <label className="org-settings__filter">
            Role
            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
            >
              <option value="">All stored roles</option>
              {[
                ...new Set(config.source?.permissions.map((row) => row.role))
              ].map((role) => (
                <option key={role}>{role}</option>
              ))}
            </select>
          </label>
          <div className="org-settings__scroll">
            <table className="directory-table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Resource</th>
                  {[
                    'view',
                    'create',
                    'edit',
                    'delete',
                    'approve',
                    'export',
                    'manage'
                  ].map((action) => (
                    <th key={action}>
                      {action[0].toUpperCase() + action.slice(1)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sourceRows.map((row) => (
                  <tr key={`${row.role}:${row.resource}`}>
                    <td>{row.role}</td>
                    <td>
                      {config.source?.resources?.find(
                        (resource) => resource.key === row.resource
                      )?.label ?? row.resource}
                    </td>
                    {[
                      'view',
                      'create',
                      'edit',
                      'delete',
                      'approve',
                      'export',
                      'manage'
                    ].map((action) => (
                      <td key={action}>
                        {row[`can_${action}`] === true ? '✓' : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="org-settings__toolbar">
            <p>
              {section === 'positions'
                ? 'Position order describes the organization. It does not grant access.'
                : section === 'profiles'
                  ? 'Attendance visibility and workflow permissions are separate from job titles.'
                  : section === 'bindings'
                    ? 'Profiles add permissions. Only system administrators can change access assignments.'
                    : 'Unit types and parent links support different structures and any number of branches.'}
            </p>
            {allowed && (
              <Button onClick={() => begin()}>
                Add{' '}
                {section === 'types'
                  ? 'unit type'
                  : section === 'units'
                    ? 'unit'
                    : section === 'positions'
                      ? 'position'
                      : section === 'profiles'
                        ? 'profile'
                        : 'assignment'}
              </Button>
            )}
          </div>
          <div className="org-settings__scroll">
            <table className="directory-table">
              <thead>
                <tr>
                  <th>{section === 'bindings' ? 'Profile' : 'Name'}</th>
                  <th>
                    {section === 'units'
                      ? 'Parent'
                      : section === 'positions'
                        ? 'Order'
                        : section === 'profiles'
                          ? 'Attendance visibility'
                          : section === 'bindings'
                            ? 'Applies to'
                            : 'Kind'}
                  </th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {config[section].map((row) => (
                  <tr key={row.id ?? row.code}>
                    <td>
                      <strong>
                        {section === 'bindings'
                          ? config.profiles.find(
                              (profile) => profile.id === row.profileId
                            )?.name
                          : row.name}
                      </strong>
                      <small>
                        {section === 'bindings'
                          ? bindingLabels[row.targetType ?? '']
                          : row.code}
                      </small>
                    </td>
                    <td>
                      {section === 'units'
                        ? (config.units.find((unit) => unit.id === row.parentId)
                            ?.name ?? 'Root')
                        : section === 'positions'
                          ? row.rankOrder
                          : section === 'profiles'
                            ? scopeLabels[row.attendanceScope ?? '']
                            : section === 'bindings'
                              ? targetName(row)
                              : row.kind}
                    </td>
                    <td>{row.active === false ? 'Archived' : 'Active'}</td>
                    <td>
                      {allowed && (
                        <Button onClick={() => begin(row)}>Edit</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {editing && (
        <div className="directory-modal" role="presentation">
          <form
            className="directory-dialog org-settings__editor"
            onSubmit={save}
            aria-label="Edit organization settings"
          >
            <h2>
              {editing.rowVersion ? 'Edit' : 'Add'}{' '}
              {sections.find(([key]) => key === section)?.[1].toLowerCase()}
            </h2>
            {error && (
              <div className="org-settings__error" role="alert">
                {error}
              </div>
            )}
            {['units', 'types', 'positions', 'profiles'].includes(section) && (
              <label>
                Name
                <input
                  required
                  maxLength={200}
                  value={editing.name ?? ''}
                  onChange={(event) => field('name', event.target.value)}
                />
              </label>
            )}
            {['units', 'types', 'positions'].includes(section) && (
              <label>
                Code
                <input
                  required
                  pattern={
                    section === 'types' ? '[A-Z][A-Z0-9_]{0,49}' : undefined
                  }
                  disabled={section === 'types' && editing.rowVersion > 0}
                  maxLength={section === 'types' ? 50 : 200}
                  value={editing.code ?? ''}
                  onChange={(event) =>
                    field(
                      'code',
                      section === 'types'
                        ? event.target.value.toUpperCase()
                        : event.target.value
                    )
                  }
                />
              </label>
            )}
            {section === 'types' && (
              <label>
                Structural kind
                <select
                  value={editing.kind}
                  onChange={(event) => field('kind', event.target.value)}
                >
                  {[
                    ['ROOT', 'Root'],
                    ['ENTITY', 'Legal entity'],
                    ['UNIT', 'Organization unit'],
                    ['TEAM', 'Team']
                  ].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {section === 'units' && (
              <>
                <label>
                  Unit type
                  <select
                    value={editing.type}
                    onChange={(event) => field('type', event.target.value)}
                  >
                    {config?.types.map((type) => (
                      <option key={type.code} value={type.code}>
                        {type.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Parent unit
                  <select
                    value={editing.parentId ?? ''}
                    onChange={(event) =>
                      field('parentId', event.target.value || null)
                    }
                  >
                    <option value="">Root</option>
                    {config?.units
                      .filter((unit) => unit.active && unit.id !== editing.id)
                      .map((unit) => (
                        <option
                          key={unit.id}
                          value={unit.id}
                        >{`${'— '.repeat(Math.min(unit.depth ?? 0, 12))}${unit.name}`}</option>
                      ))}
                  </select>
                </label>
              </>
            )}
            {section === 'positions' && (
              <>
                <label>
                  Hierarchy order
                  <input
                    type="number"
                    min={-1000000}
                    max={1000000}
                    value={editing.rankOrder}
                    onChange={(event) =>
                      field('rankOrder', Number(event.target.value))
                    }
                  />
                </label>
                <label className="org-settings__check">
                  <input
                    type="checkbox"
                    checked={editing.isManagement}
                    onChange={(event) =>
                      field('isManagement', event.target.checked)
                    }
                  />
                  Management position
                </label>
              </>
            )}
            {section === 'profiles' && (
              <>
                <label>
                  Attendance visibility
                  <select
                    value={editing.attendanceScope}
                    onChange={(event) =>
                      field('attendanceScope', event.target.value)
                    }
                  >
                    {Object.entries(scopeLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {editing.attendanceScope === 'TEAM' && (
                  <label className="org-settings__check">
                    <input
                      type="checkbox"
                      checked={editing.lowerRankOnly}
                      onChange={(event) =>
                        field('lowerRankOnly', event.target.checked)
                      }
                    />
                    Limit team visibility to lower source role levels
                  </label>
                )}
                <fieldset>
                  <legend>Workflow permissions</legend>
                  {Object.entries(permissionLabels).map(([key, label]) => (
                    <label className="org-settings__check" key={key}>
                      <input
                        type="checkbox"
                        checked={editing.grants?.[key] ?? false}
                        onChange={(event) =>
                          field('grants', {
                            ...editing.grants,
                            [key]: event.target.checked
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              </>
            )}
            {section === 'bindings' && (
              <>
                <label>
                  Access profile
                  <select
                    required
                    value={editing.profileId}
                    onChange={(event) => field('profileId', event.target.value)}
                  >
                    {config?.profiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Apply by
                  <select
                    value={editing.targetType}
                    onChange={(event) => {
                      field('targetType', event.target.value)
                      field('targetId', '')
                    }}
                  >
                    {Object.entries(bindingLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {editing.targetType !== 'EVERYONE' && (
                  <label>
                    Target
                    <select
                      required
                      value={editing.targetId}
                      onChange={(event) =>
                        field('targetId', event.target.value)
                      }
                    >
                      <option value="">Choose a target</option>
                      {targetOptions().map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            {section !== 'types' && (
              <label className="org-settings__check">
                <input
                  type="checkbox"
                  checked={editing.active}
                  onChange={(event) => field('active', event.target.checked)}
                />
                Active
              </label>
            )}
            <div className="directory-dialog__actions">
              <Button
                disabled={busy}
                onClick={() => {
                  setEditing(null)
                  setError('')
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}

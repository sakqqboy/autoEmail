import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Check, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import type { AssetMe } from '@shared/asset'
import type { AppError } from '@shared/types'
import * as api from '@renderer/state/assetApi'
import type {
  AssetAlias,
  AssetCategory,
  AssetItem,
  AssetLocation,
  AssetPerson,
  AssetResult,
  AssetSettings as SettingsValues,
  AssetUnit,
  AssetWarehouse
} from '@renderer/state/assetApi'

/**
 * The master data behind the stores: the catalogue, the stores themselves, the
 * people who may work in them, and the handful of switches that change how the
 * system behaves.
 *
 * This is Phase 6, and it is the first screen in the program that writes
 * anything. Two habits it keeps throughout:
 *
 *  - **Nothing is hidden because it is not allowed.** Somebody who may look but
 *    not change sees the lists and no buttons, rather than an empty screen —
 *    an auditor's whole job is to look.
 *  - **The server's refusal is what is shown.** A failed save leaves the form
 *    as it was, with the sentence the API sent under it. The client does not
 *    invent a second opinion about why something was refused, because there is
 *    only one place that decides: the server.
 */
export function AssetSettings({ me }: { me: AssetMe }): React.JSX.Element {
  const [section, setSection] = useState<Section>('catalogue')
  const mayChange = me.can.administer

  return (
    <section className="asset-admin">
      <nav className="asset-subtabs" aria-label="Settings">
        {SECTIONS.map((entry) => (
          <button
            type="button"
            key={entry.id}
            className="asset-subtab"
            aria-current={entry.id === section ? 'page' : undefined}
            onClick={() => setSection(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      {!mayChange ? (
        <p className="asset-note">You can see everything here; changing it needs the administrator role.</p>
      ) : null}

      {section === 'catalogue' ? <Catalogue mayChange={mayChange} /> : null}
      {section === 'stores' ? <Stores mayChange={mayChange} /> : null}
      {section === 'people' ? <People mayChange={mayChange} /> : null}
      {section === 'system' ? <System mayChange={mayChange} /> : null}
    </section>
  )
}

type Section = 'catalogue' | 'stores' | 'people' | 'system'

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'catalogue', label: 'Items' },
  { id: 'stores', label: 'Stores' },
  { id: 'people', label: 'People' },
  { id: 'system', label: 'System' }
]

// ── a small amount of shared machinery ────────────────────────────────────

/**
 * Loads something, keeps what it last had while reloading, and remembers the
 * failure. Reloading rather than clearing matters: the lists here are edited
 * in place, and a table that empties itself after every save is a table that
 * cannot be worked in.
 */
function useLoaded<T>(load: () => Promise<AssetResult<T>>, deps: unknown[] = []): {
  value: T | null
  error: AppError | null
  busy: boolean
  reload: () => Promise<void>
} {
  const [value, setValue] = useState<T | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [busy, setBusy] = useState(true)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps)

  const reload = useCallback(async () => {
    setBusy(true)
    const result = await run()
    if (result.ok) {
      setValue(result.value)
      setError(null)
    } else {
      setError(result.error)
    }
    setBusy(false)
  }, [run])

  useEffect(() => {
    void reload()
  }, [reload])

  return { value, error, busy, reload }
}

function Failure({ error }: { error: AppError | null }): React.JSX.Element | null {
  if (!error) return null
  return (
    <p className="asset-failure" role="alert">
      {error.message}
      {error.detail ? <span className="asset-failure__detail">{error.detail}</span> : null}
    </p>
  )
}

function Loading({ busy }: { busy: boolean }): React.JSX.Element | null {
  if (!busy) return null
  return (
    <p className="asset-note" role="status">
      <Loader2 className="asset-spin" size={15} strokeWidth={2} aria-hidden /> Reading…
    </p>
  )
}

function Table({ head, children }: { head: string[]; children: ReactNode }): React.JSX.Element {
  return (
    <table className="asset-table">
      <thead>
        <tr>
          {head.map((column) => (
            <th key={column}>{column}</th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
}

function Yes({ on }: { on: boolean }): React.JSX.Element {
  return on ? <Check size={15} strokeWidth={2.2} aria-label="yes" /> : <X size={15} strokeWidth={2} aria-label="no" />
}

// ── items, categories and units ───────────────────────────────────────────

function Catalogue({ mayChange }: { mayChange: boolean }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState<AppError | null>(null)
  const categories = useLoaded(() => api.categories())
  const units = useLoaded(() => api.units())
  const items = useLoaded(() => api.items({ q: query || undefined, pageSize: 50, sort: 'code:asc' }), [query])

  const save = async (work: () => Promise<AssetResult<unknown>>, reload: () => Promise<void>): Promise<void> => {
    const result = await work()
    setSaving(result.ok ? null : result.error)
    if (result.ok) await reload()
  }

  return (
    <div className="asset-stack">
      <div className="asset-bar">
        <label className="asset-field asset-field--grow">
          <span>Search</span>
          <input
            type="search"
            value={query}
            placeholder="Code, English or Thai name"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      <Failure error={saving ?? items.error} />
      <Loading busy={items.busy} />

      <Table head={['Code', 'Name', 'Category', 'Counted in', 'Type', 'Shared', 'Active']}>
        {(items.value ?? []).map((item: AssetItem) => (
          <tr key={item.id}>
            <td className="asset-mono">{item.code}</td>
            <td>
              {item.nameEn ?? '—'}
              {item.nameTh ? <span className="asset-second">{item.nameTh}</span> : null}
            </td>
            <td>{item.category.name}</td>
            <td className="asset-mono">
              {item.units.map((listed) => `${listed.unit.code}×${listed.factorToBase}`).join('  ')}
            </td>
            <td>{item.itemType === 'ASSET' ? 'Tracked asset' : 'Consumable'}</td>
            <td>
              {mayChange ? (
                <input
                  type="checkbox"
                  checked={item.isShareable}
                  aria-label={`Share ${item.code} with other departments`}
                  onChange={(event) =>
                    void save(() => api.updateItem(item.id, { isShareable: event.target.checked }), items.reload)
                  }
                />
              ) : (
                <Yes on={item.isShareable} />
              )}
            </td>
            <td>
              {mayChange ? (
                <input
                  type="checkbox"
                  checked={item.isActive}
                  aria-label={`${item.code} is in use`}
                  onChange={(event) => void save(() => api.updateItem(item.id, { isActive: event.target.checked }), items.reload)}
                />
              ) : (
                <Yes on={item.isActive} />
              )}
            </td>
          </tr>
        ))}
        {items.value?.length === 0 ? (
          <tr>
            <td colSpan={7} className="asset-empty">
              {query ? `Nothing matches “${query}”.` : 'The catalogue is empty. Add the first item below.'}
            </td>
          </tr>
        ) : null}
      </Table>

      {mayChange ? (
        <NewItem
          categories={categories.value ?? []}
          units={units.value ?? []}
          onCreated={async () => {
            await items.reload()
          }}
        />
      ) : null}

      <div className="asset-columns">
        <CodeList
          title="Categories"
          rows={(categories.value ?? []).map((category: AssetCategory) => ({
            id: category.id,
            code: category.code,
            name: category.name,
            isActive: category.isActive
          }))}
          mayChange={mayChange}
          onAdd={(code, name) => api.createCategory({ code, name })}
          onToggle={(id, isActive) => api.updateCategory(id, { isActive })}
          onDelete={(id) => api.deleteCategory(id)}
          reload={categories.reload}
          hint="A category with items in it cannot be removed — deactivate it instead."
        />
        <CodeList
          title="Units"
          rows={(units.value ?? []).map((unit: AssetUnit) => ({
            id: unit.id,
            code: unit.code,
            name: unit.name,
            isActive: unit.isActive
          }))}
          mayChange={mayChange}
          onAdd={(code, name) => api.createUnit({ code, name })}
          onToggle={(id, isActive) => api.updateUnit(id, { isActive })}
          onDelete={(id) => api.deleteUnit(id)}
          reload={units.reload}
          hint="A unit any item is counted in cannot be removed — every quantity ever recorded in it would lose its meaning."
        />
      </div>
    </div>
  )
}

function NewItem({
  categories,
  units,
  onCreated
}: {
  categories: AssetCategory[]
  units: AssetUnit[]
  onCreated: () => Promise<void>
}): React.JSX.Element {
  const [form, setForm] = useState({ code: '', nameEn: '', nameTh: '', categoryId: 0, baseUnitId: 0, itemType: 'CONSUMABLE' })
  const [error, setError] = useState<AppError | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    const result = await api.createItem({
      code: form.code.trim().toUpperCase(),
      nameEn: form.nameEn.trim() || undefined,
      nameTh: form.nameTh.trim() || undefined,
      categoryId: Number(form.categoryId),
      baseUnitId: Number(form.baseUnitId),
      itemType: form.itemType as 'CONSUMABLE' | 'ASSET'
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setForm({ code: '', nameEn: '', nameTh: '', categoryId: form.categoryId, baseUnitId: form.baseUnitId, itemType: form.itemType })
    await onCreated()
  }

  return (
    <form className="asset-form" onSubmit={(event) => void submit(event)}>
      <p className="page__label">Add an item</p>
      <div className="asset-form__row">
        <label className="asset-field">
          <span>Code</span>
          <input required value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} placeholder="PEN-BLUE" />
        </label>
        <label className="asset-field">
          <span>English name</span>
          <input value={form.nameEn} onChange={(event) => setForm({ ...form, nameEn: event.target.value })} />
        </label>
        <label className="asset-field">
          <span>Thai name</span>
          <input value={form.nameTh} onChange={(event) => setForm({ ...form, nameTh: event.target.value })} />
        </label>
        <label className="asset-field">
          <span>Category</span>
          <select
            required
            value={form.categoryId || ''}
            onChange={(event) => setForm({ ...form, categoryId: Number(event.target.value) })}
          >
            <option value="" disabled>
              Choose
            </option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </label>
        <label className="asset-field">
          <span>Counted in</span>
          <select
            required
            value={form.baseUnitId || ''}
            onChange={(event) => setForm({ ...form, baseUnitId: Number(event.target.value) })}
          >
            <option value="" disabled>
              Choose
            </option>
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.code} — {unit.name}
              </option>
            ))}
          </select>
        </label>
        <label className="asset-field">
          <span>Type</span>
          <select value={form.itemType} onChange={(event) => setForm({ ...form, itemType: event.target.value })}>
            <option value="CONSUMABLE">Consumable</option>
            <option value="ASSET">Tracked asset</option>
          </select>
        </label>
        <button type="submit" className="asset-save" disabled={busy}>
          <Plus size={15} strokeWidth={2} aria-hidden />
          Add
        </button>
      </div>
      <p className="asset-hint">
        The unit it is counted in is fixed once the item has moved, and a tracked asset is followed piece by piece.
      </p>
      <Failure error={error} />
    </form>
  )
}

/** Categories and units: the same little list of code, name and whether it is in use. */
function CodeList({
  title,
  rows,
  mayChange,
  onAdd,
  onToggle,
  onDelete,
  reload,
  hint
}: {
  title: string
  rows: { id: number; code: string; name: string; isActive: boolean }[]
  mayChange: boolean
  onAdd: (code: string, name: string) => Promise<AssetResult<unknown>>
  onToggle: (id: number, isActive: boolean) => Promise<AssetResult<unknown>>
  onDelete: (id: number) => Promise<AssetResult<unknown>>
  reload: () => Promise<void>
  hint: string
}): React.JSX.Element {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<AppError | null>(null)

  const run = async (work: () => Promise<AssetResult<unknown>>): Promise<void> => {
    const result = await work()
    setError(result.ok ? null : result.error)
    if (result.ok) await reload()
  }

  return (
    <div className="asset-card">
      <p className="page__label">{title}</p>
      <ul className="asset-list">
        {rows.map((row) => (
          <li key={row.id} className={row.isActive ? '' : 'is-off'}>
            <span className="asset-mono">{row.code}</span>
            <span className="asset-list__name">{row.name}</span>
            {mayChange ? (
              <>
                <button type="button" className="asset-mini" onClick={() => void run(() => onToggle(row.id, !row.isActive))}>
                  {row.isActive ? 'Deactivate' : 'Activate'}
                </button>
                <button
                  type="button"
                  className="asset-mini asset-mini--danger"
                  aria-label={`Remove ${row.code}`}
                  onClick={() => void run(() => onDelete(row.id))}
                >
                  <Trash2 size={14} strokeWidth={1.9} aria-hidden />
                </button>
              </>
            ) : (
              <span className="asset-second">{row.isActive ? 'in use' : 'not in use'}</span>
            )}
          </li>
        ))}
      </ul>
      {mayChange ? (
        <form
          className="asset-inline"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              const result = await onAdd(code.trim().toUpperCase(), name.trim())
              if (result.ok) {
                setCode('')
                setName('')
              }
              return result
            })
          }}
        >
          <input required value={code} placeholder="CODE" onChange={(event) => setCode(event.target.value)} aria-label={`${title} code`} />
          <input required value={name} placeholder="Name" onChange={(event) => setName(event.target.value)} aria-label={`${title} name`} />
          <button type="submit" className="asset-mini">
            <Plus size={14} strokeWidth={2} aria-hidden />
            Add
          </button>
        </form>
      ) : null}
      <p className="asset-hint">{hint}</p>
      <Failure error={error} />
    </div>
  )
}

// ── stores and the places inside them ─────────────────────────────────────

function Stores({ mayChange }: { mayChange: boolean }): React.JSX.Element {
  const warehouses = useLoaded(() => api.warehouses())
  const [chosen, setChosen] = useState<number | null>(null)
  const current = chosen ?? warehouses.value?.[0]?.id ?? null
  const places = useLoaded(() => (current ? api.locations(current) : Promise.resolve({ ok: true, value: [] as AssetLocation[] })), [current])
  const [error, setError] = useState<AppError | null>(null)
  const [place, setPlace] = useState({ code: '', name: '' })

  const run = async (work: () => Promise<AssetResult<unknown>>, reload: () => Promise<void>): Promise<void> => {
    const result = await work()
    setError(result.ok ? null : result.error)
    if (result.ok) await reload()
  }

  return (
    <div className="asset-stack">
      <Failure error={error ?? warehouses.error} />
      <Loading busy={warehouses.busy} />
      <Table head={['Store', 'Name', 'Department', 'Active', '']}>
        {(warehouses.value ?? []).map((warehouse: AssetWarehouse) => (
          <tr key={warehouse.id} className={warehouse.id === current ? 'is-chosen' : ''}>
            <td className="asset-mono">{warehouse.code}</td>
            <td>{warehouse.name}</td>
            <td>{warehouse.department.nameEn}</td>
            <td>
              {mayChange ? (
                <input
                  type="checkbox"
                  checked={warehouse.isActive}
                  aria-label={`${warehouse.code} is in use`}
                  onChange={(event) => void run(() => api.updateWarehouse(warehouse.id, { isActive: event.target.checked }), warehouses.reload)}
                />
              ) : (
                <Yes on={warehouse.isActive} />
              )}
            </td>
            <td>
              <button type="button" className="asset-mini" onClick={() => setChosen(warehouse.id)}>
                Places
              </button>
            </td>
          </tr>
        ))}
      </Table>

      {current ? (
        <div className="asset-card">
          <p className="page__label">
            Places inside {(warehouses.value ?? []).find((warehouse) => warehouse.id === current)?.code ?? 'the store'}
          </p>
          <ul className="asset-list">
            {(places.value ?? []).map((location) => (
              <li key={location.id} className={location.isActive ? '' : 'is-off'}>
                <span className="asset-mono">{location.code}</span>
                <span className="asset-list__name">{location.name}</span>
                {mayChange ? (
                  <button
                    type="button"
                    className="asset-mini"
                    onClick={() => void run(() => api.updateLocation(location.id, { isActive: !location.isActive }), places.reload)}
                  >
                    {location.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {mayChange ? (
            <form
              className="asset-inline"
              onSubmit={(event) => {
                event.preventDefault()
                void run(async () => {
                  const result = await api.createLocation(current, { code: place.code.trim().toUpperCase(), name: place.name.trim() })
                  if (result.ok) setPlace({ code: '', name: '' })
                  return result
                }, places.reload)
              }}
            >
              <input required value={place.code} placeholder="CAB-A2" aria-label="Place code" onChange={(event) => setPlace({ ...place, code: event.target.value })} />
              <input required value={place.name} placeholder="Cabinet A, shelf 2" aria-label="Place name" onChange={(event) => setPlace({ ...place, name: event.target.value })} />
              <button type="submit" className="asset-mini">
                <Plus size={14} strokeWidth={2} aria-hidden />
                Add
              </button>
            </form>
          ) : null}
          <p className="asset-hint">Every store keeps its MAIN place. A place that has held stock is deactivated, never removed.</p>
        </div>
      ) : null}
    </div>
  )
}

// ── people, their department and their roles ──────────────────────────────

function People({ mayChange }: { mayChange: boolean }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const people = useLoaded(() => api.people({ q: query || undefined }), [query])
  const departments = useLoaded(() => api.departments())
  const warehouses = useLoaded(() => api.warehouses())
  const unresolved = useLoaded(() => api.unresolvedDepartments())
  const aliases = useLoaded(() => api.aliases())
  const [error, setError] = useState<AppError | null>(null)
  const [refreshed, setRefreshed] = useState<string>('')
  const [alias, setAlias] = useState({ alias: '', departmentId: 0 })

  const run = async (work: () => Promise<AssetResult<unknown>>, reload: () => Promise<void>): Promise<void> => {
    const result = await work()
    setError(result.ok ? null : result.error)
    if (result.ok) await reload()
  }

  const refresh = async (): Promise<void> => {
    const result = await api.refreshDirectory()
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setRefreshed(
      `${result.value.received} from TCF Workspace · ${result.value.inserted} new · ${result.value.updated} updated · ${result.value.deactivated} deactivated`
    )
    await people.reload()
    await unresolved.reload()
  }

  return (
    <div className="asset-stack">
      <div className="asset-bar">
        <label className="asset-field asset-field--grow">
          <span>Search</span>
          <input type="search" value={query} placeholder="Name or employee ID" onChange={(event) => setQuery(event.target.value)} />
        </label>
        {mayChange ? (
          <button type="button" className="asset-save" onClick={() => void refresh()}>
            <RefreshCw size={15} strokeWidth={2} aria-hidden />
            Refresh from TCF Workspace
          </button>
        ) : null}
      </div>
      {refreshed ? <p className="asset-note">{refreshed}</p> : null}
      <Failure error={error ?? people.error} />
      <Loading busy={people.busy} />

      <Table head={['Employee', 'Department', 'From', 'Roles', mayChange ? 'Give a role' : '']}>
        {(people.value ?? []).map((one: AssetPerson) => (
          <tr key={one.id} className={one.isActive ? '' : 'is-off'}>
            <td>
              {one.displayName}
              <span className="asset-second asset-mono">{one.employeeCode ?? '—'}</span>
            </td>
            <td>
              {mayChange ? (
                <select
                  value={one.department?.id ?? ''}
                  aria-label={`Department for ${one.displayName}`}
                  onChange={(event) =>
                    void run(() => api.setPersonDepartment(one.id, event.target.value ? Number(event.target.value) : null), people.reload)
                  }
                >
                  <option value="">Not set</option>
                  {(departments.value ?? []).map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.nameEn}
                    </option>
                  ))}
                </select>
              ) : (
                (one.department?.nameEn ?? 'Not set')
              )}
            </td>
            <td>
              <span className="asset-second">
                {one.departmentSource === 'MANUAL' ? 'set by hand' : one.departmentSource === 'DIRECTORY' ? (one.tcgDepartment ?? 'directory') : '—'}
              </span>
            </td>
            <td>
              {one.roles.length === 0 ? (
                <span className="asset-second">Staff</span>
              ) : (
                one.roles.map((role) => (
                  <span className="asset-chip" key={role.id}>
                    {roleName(role.role)}
                    {role.warehouse ? ` · ${role.warehouse.code}` : role.department ? ` · ${role.department.code}` : ''}
                    {mayChange ? (
                      <button
                        type="button"
                        className="asset-chip__x"
                        aria-label={`Take ${roleName(role.role)} from ${one.displayName}`}
                        onClick={() => void run(() => api.revokeRole(role.id), people.reload)}
                      >
                        <X size={12} strokeWidth={2.4} aria-hidden />
                      </button>
                    ) : null}
                  </span>
                ))
              )}
            </td>
            {mayChange ? (
              <td>
                <GrantRole
                  person={one}
                  departments={(departments.value ?? []).map((department) => ({ id: department.id, name: department.nameEn }))}
                  warehouses={warehouses.value ?? []}
                  onGranted={people.reload}
                  onError={setError}
                />
              </td>
            ) : (
              <td />
            )}
          </tr>
        ))}
      </Table>

      <div className="asset-columns">
        <div className="asset-card">
          <p className="page__label">Department names TCF Workspace sends</p>
          <ul className="asset-list">
            {(aliases.value ?? []).map((one: AssetAlias) => (
              <li key={one.id}>
                <span className="asset-list__name">{one.alias}</span>
                <span className="asset-mono">{one.department.code}</span>
                {mayChange ? (
                  <button
                    type="button"
                    className="asset-mini asset-mini--danger"
                    aria-label={`Stop mapping ${one.alias}`}
                    onClick={() => void run(() => api.deleteAlias(one.id), aliases.reload)}
                  >
                    <Trash2 size={14} strokeWidth={1.9} aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {mayChange ? (
            <form
              className="asset-inline"
              onSubmit={(event) => {
                event.preventDefault()
                void run(async () => {
                  const result = await api.createAlias({ alias: alias.alias.trim(), departmentId: Number(alias.departmentId) })
                  if (result.ok) setAlias({ alias: '', departmentId: alias.departmentId })
                  return result
                }, aliases.reload)
              }}
            >
              <input
                required
                value={alias.alias}
                placeholder="Accounts Department"
                aria-label="The name TCF Workspace sends"
                onChange={(event) => setAlias({ ...alias, alias: event.target.value })}
              />
              <select
                required
                value={alias.departmentId || ''}
                aria-label="Maps to"
                onChange={(event) => setAlias({ ...alias, departmentId: Number(event.target.value) })}
              >
                <option value="" disabled>
                  Maps to
                </option>
                {(departments.value ?? []).map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.nameEn}
                  </option>
                ))}
              </select>
              <button type="submit" className="asset-mini">
                <Plus size={14} strokeWidth={2} aria-hidden />
                Map
              </button>
            </form>
          ) : null}
          <p className="asset-hint">Matching ignores case and extra spaces. A new mapping takes effect at the next refresh.</p>
        </div>

        <div className="asset-card">
          <p className="page__label">Nobody has mapped these yet</p>
          {(unresolved.value ?? []).length === 0 ? (
            <p className="asset-note">Everybody TCF Workspace lists has a department here.</p>
          ) : (
            <ul className="asset-list">
              {(unresolved.value ?? []).map((one) => (
                <li key={one.name ?? 'none'}>
                  <span className="asset-list__name">{one.name ?? 'No department given'}</span>
                  <span className="asset-second">{one.people === 1 ? '1 person' : `${one.people} people`}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="asset-hint">
            Until a name is mapped, those people can look at the catalogue but cannot ask for anything. Map the name, or set
            their department by hand above.
          </p>
        </div>
      </div>
    </div>
  )
}

function GrantRole({
  person,
  departments,
  warehouses,
  onGranted,
  onError
}: {
  person: AssetPerson
  departments: { id: number; name: string }[]
  warehouses: AssetWarehouse[]
  onGranted: () => Promise<void>
  onError: (error: AppError | null) => void
}): React.JSX.Element {
  const [role, setRole] = useState('')
  const [scope, setScope] = useState('')

  const needsDepartment = role === 'DEPT_HEAD'
  const needsWarehouse = role === 'STOCK_KEEPER'
  const options = useMemo(
    () => (needsWarehouse ? warehouses.map((warehouse) => ({ id: warehouse.id, name: `${warehouse.code} — ${warehouse.name}` })) : departments),
    [needsWarehouse, warehouses, departments]
  )

  const grant = async (): Promise<void> => {
    if (!role) return
    const result = await api.grantRole({
      userId: person.id,
      role: role as 'SYS_ADMIN' | 'DEPT_HEAD' | 'STOCK_KEEPER' | 'AUDITOR',
      ...(needsDepartment ? { departmentId: Number(scope) } : {}),
      ...(needsWarehouse ? { warehouseId: Number(scope) } : {})
    })
    if (!result.ok) {
      onError(result.error)
      return
    }
    onError(null)
    setRole('')
    setScope('')
    await onGranted()
  }

  return (
    <span className="asset-grant">
      <select value={role} aria-label={`Role for ${person.displayName}`} onChange={(event) => { setRole(event.target.value); setScope('') }}>
        <option value="">—</option>
        <option value="DEPT_HEAD">Department head</option>
        <option value="STOCK_KEEPER">Store keeper</option>
        <option value="AUDITOR">Auditor</option>
        <option value="SYS_ADMIN">Administrator</option>
      </select>
      {needsDepartment || needsWarehouse ? (
        <select value={scope} aria-label="Over which" onChange={(event) => setScope(event.target.value)}>
          <option value="">Over…</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        className="asset-mini"
        disabled={!role || ((needsDepartment || needsWarehouse) && !scope)}
        onClick={() => void grant()}
      >
        Give
      </button>
    </span>
  )
}

function roleName(role: string): string {
  const names: Record<string, string> = {
    SYS_ADMIN: 'Administrator',
    DEPT_HEAD: 'Department head',
    STOCK_KEEPER: 'Store keeper',
    STAFF: 'Staff',
    AUDITOR: 'Auditor'
  }
  return names[role] ?? role
}

// ── the switches ──────────────────────────────────────────────────────────

function System({ mayChange }: { mayChange: boolean }): React.JSX.Element {
  const settings = useLoaded(() => api.settings())
  const [error, setError] = useState<AppError | null>(null)

  const change = async (patch: Parameters<typeof api.updateSettings>[0]): Promise<void> => {
    const result = await api.updateSettings(patch)
    setError(result.ok ? null : result.error)
    if (result.ok) await settings.reload()
  }

  const value: SettingsValues | null = settings.value
  if (!value) {
    return (
      <div className="asset-stack">
        <Loading busy={settings.busy} />
        <Failure error={settings.error} />
      </div>
    )
  }

  return (
    <div className="asset-stack">
      <Failure error={error} />
      <div className="asset-card">
        <p className="page__label">Requests</p>
        <label className="asset-switch">
          <input
            type="checkbox"
            disabled={!mayChange}
            checked={value.requisition.internalRequiresApproval}
            onChange={(event) => void change({ requisition: { internalRequiresApproval: event.target.checked } })}
          />
          <span>
            A request inside the owning department needs its head&apos;s approval
            <span className="asset-hint">Off means the store keeper hands it over without an approval step.</span>
          </span>
        </label>
        <label className="asset-switch">
          <input
            type="checkbox"
            disabled={!mayChange}
            checked={value.requisition.requesterDepartmentApproval}
            onChange={(event) => void change({ requisition: { requesterDepartmentApproval: event.target.checked } })}
          />
          <span>
            A request to another department is approved by the asker&apos;s own head first
            <span className="asset-hint">The owning department&apos;s approval is always required and cannot be switched off.</span>
          </span>
        </label>
      </div>

      <div className="asset-card">
        <p className="page__label">Monthly count</p>
        <label className="asset-field asset-field--inline">
          <span>How a count runs by default</span>
          <select
            disabled={!mayChange}
            value={value.count.defaultMode}
            onChange={(event) => void change({ count: { defaultMode: event.target.value as 'FREEZE' | 'SNAPSHOT' } })}
          >
            <option value="FREEZE">Freeze the store while counting</option>
            <option value="SNAPSHOT">Count against a snapshot, keep working</option>
          </select>
        </label>
        <label className="asset-switch">
          <input
            type="checkbox"
            disabled={!mayChange}
            checked={value.count.blindByDefault}
            onChange={(event) => void change({ count: { blindByDefault: event.target.checked } })}
          />
          <span>
            Count blind
            <span className="asset-hint">The person counting does not see what the system expects until they have entered what they found.</span>
          </span>
        </label>
      </div>
    </div>
  )
}

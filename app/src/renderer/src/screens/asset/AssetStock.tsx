import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, Loader2, PackageMinus, PackagePlus, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import type { AssetMe } from '@shared/asset'
import type { AppError } from '@shared/types'
import * as api from '@renderer/state/assetApi'
import type {
  AssetBalance,
  AssetDashboard,
  AssetDocType,
  AssetDocument,
  AssetDocumentSummary,
  AssetItem,
  AssetLedgerEntry,
  AssetResult,
  AssetWarehouse
} from '@renderer/state/assetApi'

/**
 * The three screens that show and move stock: the store's shelf, what has been
 * happening in it, and the documents that did it.
 *
 * One rule shapes all three: **a draft moves nothing.** Everything is written,
 * read back, and only then posted — and posting says so before it happens,
 * because the ledger it writes is never edited afterwards. A mistake is undone
 * by reversing the document, which writes the opposite movement rather than
 * erasing the first one.
 */

// ── shared machinery, the same as the master-data screens use ─────────────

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
    } else setError(result.error)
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

const qty = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/0+$/, ''))
const day = (value: string | null): string => (value ? value.slice(0, 10) : '—')

/** Which store this program is about, and whether the person keeps it. */
function useStore(me: AssetMe, department: string): { warehouse: AssetWarehouse | null; mayMove: boolean; busy: boolean } {
  const warehouses = useLoaded(() => api.warehouses({ isActive: true }))
  const mine = (warehouses.value ?? []).find((one) => one.department.code.toLowerCase() === department.toLowerCase())
    ?? (warehouses.value ?? []).find((one) => one.department.id === me.department?.id)
    ?? null
  const mayMove = !!mine && (me.can.administer || me.can.keeperOfWarehouseIds.includes(mine.id))
  return { warehouse: mine, mayMove, busy: warehouses.busy }
}

// ── the dashboard ─────────────────────────────────────────────────────────

export function AssetDashboardScreen({ me, department }: { me: AssetMe; department: string }): React.JSX.Element {
  const store = useStore(me, department)
  const figures = useLoaded(
    () => (store.warehouse ? api.dashboard(store.warehouse.id) : Promise.resolve({ ok: true as const, value: null as unknown as AssetDashboard })),
    [store.warehouse?.id]
  )

  const value = figures.value
  return (
    <div className="asset-stack">
      <Loading busy={store.busy || figures.busy} />
      <Failure error={figures.error} />
      {value?.stock ? (
        <div className="asset-tiles">
          <Tile label="Items on the shelf" value={value.stock.itemCount} />
          <Tile label="At or below their minimum" value={value.stock.lowStockCount} tone={value.stock.lowStockCount ? 'warn' : undefined} />
          <Tile label="Out of stock" value={value.stock.outOfStockCount} tone={value.stock.outOfStockCount ? 'danger' : undefined} />
          <Tile label="Transfers on their way here" value={value.incomingTransfers} />
        </div>
      ) : null}
      {value && !value.stock ? (
        <p className="asset-note">This department keeps no store of its own. Use Request to ask another department for what you need.</p>
      ) : null}
      <p className="asset-hint">
        What is waiting for you — requests to approve, requests to hand over — arrives with the requisition screens in phase 8.
      </p>
    </div>
  )
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'warn' | 'danger' }): React.JSX.Element {
  return (
    <div className={`asset-tile${tone ? ` asset-tile--${tone}` : ''}`}>
      <span className="asset-tile__value">{value}</span>
      <span className="asset-tile__label">{label}</span>
    </div>
  )
}

// ── my store ──────────────────────────────────────────────────────────────

export function AssetStoreScreen({ me, department }: { me: AssetMe; department: string }): React.JSX.Element {
  const store = useStore(me, department)
  const [query, setQuery] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  const [chosen, setChosen] = useState<AssetBalance | null>(null)

  const rows = useLoaded(
    () =>
      store.warehouse
        ? api.balances({
            warehouseId: store.warehouse.id,
            q: query || undefined,
            belowReorderPoint: lowOnly || undefined,
            includeZero: true,
            sort: 'itemCode:asc'
          })
        : Promise.resolve({ ok: true as const, value: [] as AssetBalance[] }),
    [store.warehouse?.id, query, lowOnly]
  )

  if (!store.warehouse && !store.busy) {
    return <p className="asset-note">This department keeps no store of its own.</p>
  }

  return (
    <div className="asset-stack">
      <div className="asset-bar">
        <label className="asset-field asset-field--grow">
          <span>Search</span>
          <input type="search" value={query} placeholder="Code or name" onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="asset-switch">
          <input type="checkbox" checked={lowOnly} onChange={(event) => setLowOnly(event.target.checked)} />
          <span>Only what is at or below its minimum</span>
        </label>
      </div>
      <Failure error={rows.error} />
      <Loading busy={rows.busy} />

      <table className="asset-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Item</th>
            <th>Place</th>
            <th className="asset-right">On hand</th>
            <th className="asset-right">Minimum</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(rows.value ?? []).map((row, index) => (
            <tr key={`${row.item.id}-${row.location?.id ?? 'all'}-${index}`} className={row.belowReorderPoint ? 'is-low' : ''}>
              <td className="asset-mono">{row.item.code}</td>
              <td>
                {row.item.nameEn ?? row.item.nameTh}
                {row.item.itemType === 'ASSET' ? <span className="asset-second">tracked piece by piece</span> : null}
              </td>
              <td>{row.location?.code ?? '—'}</td>
              <td className="asset-right asset-mono">
                {qty(row.qty)} {row.item.baseUnit.code}
              </td>
              <td className="asset-right asset-mono">{row.reorderPoint === null ? '—' : qty(row.reorderPoint)}</td>
              <td>
                <button type="button" className="asset-mini" onClick={() => setChosen(row)}>
                  History
                </button>
              </td>
            </tr>
          ))}
          {rows.value?.length === 0 ? (
            <tr>
              <td colSpan={6} className="asset-empty">
                {query ? `Nothing matches “${query}”.` : 'Nothing has been received into this store yet.'}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {chosen && store.warehouse ? (
        <StockCard item={chosen} warehouseId={store.warehouse.id} onClose={() => setChosen(null)} />
      ) : null}
    </div>
  )
}

/** One item's movements in this store — the stock card of spec 11.4. */
function StockCard({
  item,
  warehouseId,
  onClose
}: {
  item: AssetBalance
  warehouseId: number
  onClose: () => void
}): React.JSX.Element {
  const entries = useLoaded(() => api.itemLedger(item.item.id, warehouseId), [item.item.id, warehouseId])

  return (
    <div className="asset-card">
      <div className="asset-bar">
        <p className="page__label">
          {item.item.code} · {item.item.nameEn ?? item.item.nameTh}
        </p>
        <button type="button" className="asset-mini" onClick={onClose}>
          <X size={14} strokeWidth={2} aria-hidden />
          Close
        </button>
      </div>
      <Failure error={entries.error} />
      <Loading busy={entries.busy} />
      <table className="asset-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Movement</th>
            <th>Document</th>
            <th>Place</th>
            <th className="asset-right">Change</th>
            <th className="asset-right">Balance after</th>
          </tr>
        </thead>
        <tbody>
          {(entries.value ?? []).map((entry: AssetLedgerEntry) => (
            <tr key={entry.id}>
              <td className="asset-mono">{day(entry.postingDate)}</td>
              <td>{entry.movementType.toLowerCase().replace('_', ' ')}</td>
              <td className="asset-mono">{entry.document.docNo}</td>
              <td>{entry.location.code}</td>
              <td className={`asset-right asset-mono${entry.qtyChange < 0 ? ' is-out' : ' is-in'}`}>
                {entry.qtyChange > 0 ? '+' : ''}
                {qty(entry.qtyChange)}
              </td>
              <td className="asset-right asset-mono">{qty(entry.balanceAfter)}</td>
            </tr>
          ))}
          {entries.value?.length === 0 ? (
            <tr>
              <td colSpan={6} className="asset-empty">Nothing has moved yet.</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  )
}

// ── the documents ─────────────────────────────────────────────────────────

const TYPES: { id: AssetDocType; label: string; hint: string }[] = [
  { id: 'RECEIVE', label: 'Receive', hint: 'A delivery arriving into this store.' },
  { id: 'ISSUE', label: 'Issue', hint: 'Handing stock over inside this department.' },
  { id: 'TRANSFER', label: 'Transfer', hint: "Sending stock to another department's store." },
  { id: 'ADJUST', label: 'Adjustment', hint: 'Correcting the count. A head approves it before it posts.' },
  { id: 'SCRAP', label: 'Write off', hint: 'Taking something out for good. A head approves it.' }
]

export function AssetDocumentsScreen({ me, department }: { me: AssetMe; department: string }): React.JSX.Element {
  const store = useStore(me, department)
  const [writing, setWriting] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [error, setError] = useState<AppError | null>(null)

  const list = useLoaded(
    () =>
      store.warehouse
        ? api.documents({ warehouseId: store.warehouse.id })
        : Promise.resolve({ ok: true as const, value: [] as AssetDocumentSummary[] }),
    [store.warehouse?.id]
  )

  if (!store.warehouse && !store.busy) {
    return <p className="asset-note">This department keeps no store, so there is nothing to receive or issue.</p>
  }

  return (
    <div className="asset-stack">
      <div className="asset-bar">
        {store.mayMove ? (
          <button type="button" className="asset-save" onClick={() => setWriting((on) => !on)}>
            <Plus size={15} strokeWidth={2} aria-hidden />
            {writing ? 'Close the form' : 'New document'}
          </button>
        ) : (
          <p className="asset-note">You can see this store&apos;s documents; moving stock is the keeper&apos;s to do.</p>
        )}
      </div>
      <Failure error={error ?? list.error} />
      <Loading busy={list.busy} />

      {writing && store.warehouse ? (
        <NewDocument
          warehouse={store.warehouse}
          onDone={async () => {
            setWriting(false)
            await list.reload()
          }}
        />
      ) : null}

      <table className="asset-table">
        <thead>
          <tr>
            <th>Number</th>
            <th>Kind</th>
            <th>Status</th>
            <th>Posting date</th>
            <th className="asset-right">Lines</th>
            <th>Written by</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(list.value ?? []).map((document) => (
            <tr key={document.id}>
              <td className="asset-mono">{document.docNo}</td>
              <td>{TYPES.find((type) => type.id === document.docType)?.label ?? document.docType}</td>
              <td>
                <span className={`asset-state asset-state--${document.status.toLowerCase()}`}>
                  {document.status.toLowerCase().replace('_', ' ')}
                </span>
              </td>
              <td className="asset-mono">{day(document.postingDate)}</td>
              <td className="asset-right">{document.lineCount}</td>
              <td>{document.createdBy.displayName}</td>
              <td>
                <button type="button" className="asset-mini" onClick={() => setOpen(document.id)}>
                  Open
                </button>
              </td>
            </tr>
          ))}
          {list.value?.length === 0 ? (
            <tr>
              <td colSpan={7} className="asset-empty">Nothing has been written in this store yet.</td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {open ? (
        <OneDocument
          id={open}
          mayMove={store.mayMove}
          mayApprove={me.can.administer || me.can.headOfDepartmentIds.includes(store.warehouse?.department.id ?? -1)}
          onClose={() => setOpen(null)}
          onChanged={async () => {
            await list.reload()
          }}
          onError={setError}
        />
      ) : null}
    </div>
  )
}

/** Writing a draft: the kind, the lines, and nothing that moves stock yet. */
function NewDocument({ warehouse, onDone }: { warehouse: AssetWarehouse; onDone: () => Promise<void> }): React.JSX.Element {
  const items = useLoaded(() => api.items({ pageSize: 200, isActive: true, sort: 'code:asc' }))
  const warehouses = useLoaded(() => api.warehouses({ isActive: true }))
  const [docType, setDocType] = useState<AssetDocType>('RECEIVE')
  const [toWarehouseId, setToWarehouseId] = useState(0)
  const [reasonCode, setReasonCode] = useState('DAMAGED')
  const [remark, setRemark] = useState('')
  const [lines, setLines] = useState<{ itemId: number; unitId: number; qty: string; adjustSign: -1 | 1 }[]>([
    { itemId: 0, unitId: 0, qty: '', adjustSign: -1 }
  ])
  const [error, setError] = useState<AppError | null>(null)
  const [busy, setBusy] = useState(false)

  const chosenItem = (itemId: number): AssetItem | undefined => (items.value ?? []).find((one) => one.id === itemId)

  const save = async (): Promise<void> => {
    setBusy(true)
    const result = await api.createDocument({
      docType,
      warehouseId: warehouse.id,
      ...(docType === 'TRANSFER' ? { toWarehouseId: Number(toWarehouseId) } : {}),
      ...(docType === 'ADJUST' || docType === 'SCRAP' ? { reasonCode } : {}),
      ...(remark.trim() ? { remark: remark.trim() } : {}),
      lines: lines
        .filter((line) => line.itemId && Number(line.qty) > 0)
        .map((line) => ({
          itemId: Number(line.itemId),
          ...(line.unitId ? { unitId: Number(line.unitId) } : {}),
          qty: Number(line.qty),
          ...(docType === 'ADJUST' ? { adjustSign: line.adjustSign } : {})
        }))
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setLines([{ itemId: 0, unitId: 0, qty: '', adjustSign: -1 }])
    setRemark('')
    await onDone()
  }

  return (
    <form
      className="asset-form"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <p className="page__label">New document</p>
      <div className="asset-subtabs">
        {TYPES.map((type) => (
          <button
            type="button"
            key={type.id}
            className="asset-subtab"
            aria-current={type.id === docType ? 'page' : undefined}
            onClick={() => setDocType(type.id)}
          >
            {type.label}
          </button>
        ))}
      </div>
      <p className="asset-hint">{TYPES.find((type) => type.id === docType)?.hint}</p>

      <div className="asset-form__row">
        {docType === 'TRANSFER' ? (
          <label className="asset-field">
            <span>To which store</span>
            <select required value={toWarehouseId || ''} onChange={(event) => setToWarehouseId(Number(event.target.value))}>
              <option value="" disabled>
                Choose
              </option>
              {(warehouses.value ?? [])
                .filter((one) => one.id !== warehouse.id)
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.code} — {one.name}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        {docType === 'ADJUST' || docType === 'SCRAP' ? (
          <label className="asset-field">
            <span>Why</span>
            <select value={reasonCode} onChange={(event) => setReasonCode(event.target.value)}>
              <option value="DAMAGED">Damaged</option>
              <option value="LOST">Lost</option>
              <option value="EXPIRED">Expired</option>
              <option value="DATA_ERROR">Entered wrongly</option>
              <option value="OTHER">Other — say so in the remark</option>
            </select>
          </label>
        ) : null}
        <label className="asset-field asset-field--grow">
          <span>Remark</span>
          <input value={remark} placeholder="Delivery note, or what happened" onChange={(event) => setRemark(event.target.value)} />
        </label>
      </div>

      {lines.map((line, index) => {
        const item = chosenItem(Number(line.itemId))
        return (
          <div className="asset-form__row" key={index}>
            <label className="asset-field asset-field--grow">
              <span>Item</span>
              <select
                required
                value={line.itemId || ''}
                onChange={(event) => {
                  const next = [...lines]
                  next[index] = { ...line, itemId: Number(event.target.value), unitId: 0 }
                  setLines(next)
                }}
              >
                <option value="" disabled>
                  Choose
                </option>
                {(items.value ?? []).map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.code} — {one.nameEn ?? one.nameTh}
                  </option>
                ))}
              </select>
            </label>
            <label className="asset-field">
              <span>Counted in</span>
              <select
                value={line.unitId || ''}
                onChange={(event) => {
                  const next = [...lines]
                  next[index] = { ...line, unitId: Number(event.target.value) }
                  setLines(next)
                }}
              >
                <option value="">{item ? item.baseUnit.code : 'base unit'}</option>
                {(item?.units ?? []).map((listed) => (
                  <option key={listed.unit.id} value={listed.unit.id}>
                    {listed.unit.code} (×{listed.factorToBase})
                  </option>
                ))}
              </select>
            </label>
            <label className="asset-field">
              <span>How many</span>
              <input
                required
                inputMode="decimal"
                value={line.qty}
                onChange={(event) => {
                  const next = [...lines]
                  next[index] = { ...line, qty: event.target.value }
                  setLines(next)
                }}
              />
            </label>
            {docType === 'ADJUST' ? (
              <label className="asset-field">
                <span>Found or missing</span>
                <select
                  value={line.adjustSign}
                  onChange={(event) => {
                    const next = [...lines]
                    next[index] = { ...line, adjustSign: Number(event.target.value) === 1 ? 1 : -1 }
                    setLines(next)
                  }}
                >
                  <option value={-1}>Missing</option>
                  <option value={1}>Found</option>
                </select>
              </label>
            ) : null}
            {lines.length > 1 ? (
              <button
                type="button"
                className="asset-mini asset-mini--danger"
                aria-label={`Remove line ${index + 1}`}
                onClick={() => setLines(lines.filter((_, at) => at !== index))}
              >
                <Trash2 size={14} strokeWidth={1.9} aria-hidden />
              </button>
            ) : null}
          </div>
        )
      })}

      <div className="asset-form__row">
        <button
          type="button"
          className="asset-mini"
          onClick={() => setLines([...lines, { itemId: 0, unitId: 0, qty: '', adjustSign: -1 }])}
        >
          <Plus size={14} strokeWidth={2} aria-hidden />
          Another line
        </button>
        <button type="submit" className="asset-save" disabled={busy}>
          <Check size={15} strokeWidth={2} aria-hidden />
          Save the draft
        </button>
      </div>
      <p className="asset-hint">A draft moves nothing. It is posted from the document itself, after you have read it back.</p>
      <Failure error={error} />
    </form>
  )
}

/** One document, and the steps its state allows. */
function OneDocument({
  id,
  mayMove,
  mayApprove,
  onClose,
  onChanged,
  onError
}: {
  id: number
  mayMove: boolean
  mayApprove: boolean
  onClose: () => void
  onChanged: () => Promise<void>
  onError: (error: AppError | null) => void
}): React.JSX.Element {
  const loaded = useLoaded(() => api.document(id), [id])
  const [busy, setBusy] = useState(false)
  const [tags, setTags] = useState<Record<number, string>>({})
  const document: AssetDocument | null = loaded.value

  const act = async (work: () => Promise<AssetResult<unknown>>): Promise<void> => {
    setBusy(true)
    const result = await work()
    setBusy(false)
    onError(result.ok ? null : result.error)
    if (result.ok) {
      await loaded.reload()
      await onChanged()
    }
  }

  if (!document) {
    return (
      <div className="asset-card">
        <Loading busy={loaded.busy} />
        <Failure error={loaded.error} />
      </div>
    )
  }

  /** Tracked lines that still have to be tagged before this can post. */
  const needTags = document.lines.filter(
    (line) => line.item.itemType === 'ASSET' && line.assetUnits.length < line.qtyBase &&
      (document.docType === 'RECEIVE' || (document.docType === 'ADJUST' && line.adjustSign === 1))
  )

  const newAssetUnits = needTags.map((line) => ({
    lineId: line.id,
    units: (tags[line.id] ?? '')
      .split(/[\n,]/)
      .map((tag) => tag.trim().toUpperCase())
      .filter(Boolean)
      .map((assetTag) => ({ assetTag }))
  }))

  return (
    <div className="asset-card">
      <div className="asset-bar">
        <p className="page__label">
          {document.docNo} · {document.status.toLowerCase().replace('_', ' ')}
        </p>
        <button type="button" className="asset-mini" onClick={onClose}>
          <X size={14} strokeWidth={2} aria-hidden />
          Close
        </button>
      </div>

      <table className="asset-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Item</th>
            <th>Place</th>
            <th className="asset-right">Quantity</th>
            <th>Pieces</th>
          </tr>
        </thead>
        <tbody>
          {document.lines.map((line) => (
            <tr key={line.id}>
              <td>{line.lineNo}</td>
              <td>
                <span className="asset-mono">{line.item.code}</span>
                <span className="asset-second">{line.item.nameEn ?? line.item.nameTh}</span>
              </td>
              <td>{line.location.code}</td>
              <td className="asset-right asset-mono">
                {qty(line.qty)} {line.unit.code}
                {line.unit.id !== line.item.baseUnit.id ? (
                  <span className="asset-second">
                    {qty(line.qtyBase)} {line.item.baseUnit.code}
                  </span>
                ) : null}
              </td>
              <td>
                {line.assetUnits.length === 0 ? (
                  <span className="asset-second">{line.item.itemType === 'ASSET' ? 'not named yet' : '—'}</span>
                ) : (
                  line.assetUnits.map((piece) => (
                    <span className="asset-chip" key={piece.id}>
                      {piece.assetTag}
                    </span>
                  ))
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {document.remark ? <p className="asset-hint">{document.remark}</p> : null}

      {mayMove && needTags.length > 0 && ['DRAFT', 'APPROVED'].includes(document.status) ? (
        <div className="asset-stack">
          {needTags.map((line) => (
            <label className="asset-field" key={line.id}>
              <span>
                Tags for line {line.lineNo} — {qty(line.qtyBase)} needed, one per line or separated by commas
              </span>
              <input
                value={tags[line.id] ?? ''}
                placeholder="IT-NB-0041, IT-NB-0042"
                onChange={(event) => setTags({ ...tags, [line.id]: event.target.value })}
              />
            </label>
          ))}
        </div>
      ) : null}

      <div className="asset-form__row">
        {mayMove && document.status === 'DRAFT' && (document.docType === 'ADJUST' || document.docType === 'SCRAP') ? (
          <button type="button" className="asset-save" disabled={busy} onClick={() => void act(() => api.submitDocument(document.id, document.rowVersion))}>
            <ArrowRight size={15} strokeWidth={2} aria-hidden />
            Send for approval
          </button>
        ) : null}

        {mayApprove && document.status === 'WAITING_APPROVAL' ? (
          <button type="button" className="asset-save" disabled={busy} onClick={() => void act(() => api.approveDocument(document.id, document.rowVersion))}>
            <Check size={15} strokeWidth={2} aria-hidden />
            Approve
          </button>
        ) : null}

        {mayMove && postable(document) ? (
          <button
            type="button"
            className="asset-commit"
            disabled={busy}
            onClick={() =>
              void act(() =>
                api.postDocument(document.id, {
                  rowVersion: document.rowVersion,
                  ...(newAssetUnits.some((group) => group.units.length) ? { newAssetUnits } : {})
                })
              )
            }
          >
            <PackagePlus size={15} strokeWidth={2} aria-hidden />
            {document.docType === 'TRANSFER' ? 'Send it' : 'Post — the stock moves'}
          </button>
        ) : null}

        {mayMove && document.status === 'IN_TRANSIT' ? (
          <button type="button" className="asset-commit" disabled={busy} onClick={() => void act(() => api.confirmReceipt(document.id, { rowVersion: document.rowVersion }))}>
            <PackageMinus size={15} strokeWidth={2} aria-hidden />
            Receive it
          </button>
        ) : null}

        {mayMove && ['DRAFT', 'WAITING_APPROVAL', 'APPROVED'].includes(document.status) ? (
          <button type="button" className="asset-mini asset-mini--danger" disabled={busy} onClick={() => void act(() => api.cancelDocument(document.id, document.rowVersion, 'Cancelled from the document'))}>
            Cancel it
          </button>
        ) : null}

        {mayMove && document.status === 'POSTED' && !document.reversedBy && !document.reversalOf ? (
          <button type="button" className="asset-mini" disabled={busy} onClick={() => void act(() => api.reverseDocument(document.id, 'Reversed from the document'))}>
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
            Draft the opposite
          </button>
        ) : null}
      </div>

      {postable(document) ? (
        <p className="asset-warn">
          <AlertTriangle size={15} strokeWidth={2} aria-hidden />
          Posting writes the movement into the ledger. It is not undone — it is reversed with a second document.
        </p>
      ) : null}
      {document.reversedBy ? <p className="asset-hint">Reversed by {document.reversedBy.docNo}.</p> : null}
      {document.reversalOf ? <p className="asset-hint">This undoes {document.reversalOf.docNo}.</p> : null}
    </div>
  )
}

function postable(document: AssetDocument): boolean {
  if (document.docType === 'ADJUST' || document.docType === 'SCRAP') return document.status === 'APPROVED'
  return document.status === 'DRAFT'
}

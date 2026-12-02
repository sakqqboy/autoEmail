import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, PackageMinus, Plus, Send, Trash2, X } from 'lucide-react'
import type { AssetMe } from '@shared/asset'
import type { AppError } from '@shared/types'
import * as api from '@renderer/state/assetApi'
import type {
  AssetCatalogEntry,
  AssetRequisition,
  AssetRequisitionSummary,
  AssetResult,
  AssetWarehouse
} from '@renderer/state/assetApi'

/**
 * Asking another department for something, and the four screens that follow
 * it: the catalogue, my requests, what is waiting on my decision, and what is
 * waiting to be handed over.
 *
 * The thing a person most needs to know is **whose move it is**, so every list
 * says it in the same words the server uses (`waitingFor`), and the one screen
 * that can act on a request shows only the buttons that belong to that step.
 *
 * What is on the shelf is shown while asking and while approving — and it is a
 * balance, not a reservation. Approving holds nothing back; the request that
 * is handed over second is the one refused, and saying so here is honest about
 * a rule that would otherwise surprise somebody at the worst moment.
 */

// ── the same small machinery the other stores screens use ─────────────────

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

const WAITING: Record<string, string> = {
  REQUESTER: 'the person who asked',
  REQUESTER_DEPARTMENT_HEAD: "the asking department's head",
  OWNER_DEPARTMENT_HEAD: "the owning department's head",
  STOCK_KEEPER: 'the store keeper'
}

function Status({ requisition }: { requisition: AssetRequisitionSummary }): React.JSX.Element {
  return (
    <span className={`asset-state asset-state--${requisition.status.toLowerCase()}`}>
      {requisition.status.toLowerCase().replaceAll('_', ' ')}
    </span>
  )
}

// ── Request: the catalogue of another store, and the basket ───────────────

export function AssetCatalogueScreen({ me, department }: { me: AssetMe; department: string }): React.JSX.Element {
  const warehouses = useLoaded(() => api.warehouses({ isActive: true }))
  const [storeId, setStoreId] = useState(0)
  const [query, setQuery] = useState('')
  const [basket, setBasket] = useState<{ itemId: number; code: string; unitId: number; unitCode: string; qty: string }[]>([])
  const [purpose, setPurpose] = useState('')
  const [needBy, setNeedBy] = useState('')
  const [error, setError] = useState<AppError | null>(null)
  const [saved, setSaved] = useState('')

  const stores = warehouses.value ?? []
  // The program's own store is where a person most often asks from; anything
  // else is a deliberate choice.
  const current = storeId || stores.find((one) => one.department.code.toLowerCase() === department.toLowerCase())?.id || stores[0]?.id || 0

  const entries = useLoaded(
    () => (current ? api.catalog({ warehouseId: current, q: query || undefined }) : Promise.resolve({ ok: true as const, value: [] as AssetCatalogEntry[] })),
    [current, query]
  )

  const add = (entry: AssetCatalogEntry): void => {
    if (basket.some((line) => line.itemId === entry.item.id)) return
    setBasket([
      ...basket,
      { itemId: entry.item.id, code: entry.item.code, unitId: entry.item.baseUnit.id, unitCode: entry.item.baseUnit.code, qty: '1' }
    ])
  }

  const send = async (): Promise<void> => {
    const result = await api.createRequisition({
      sourceWarehouseId: current,
      purpose: purpose.trim(),
      ...(needBy ? { needByDate: needBy } : {}),
      lines: basket
        .filter((line) => Number(line.qty) > 0)
        .map((line) => ({ itemId: line.itemId, unitId: line.unitId, qtyRequested: Number(line.qty) }))
    })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setSaved(`${result.value.docNo} saved as a draft. Send it from My requests when it is ready.`)
    setBasket([])
    setPurpose('')
  }

  return (
    <div className="asset-stack">
      <div className="asset-bar">
        <label className="asset-field">
          <span>Which store</span>
          <select value={current || ''} onChange={(event) => setStoreId(Number(event.target.value))}>
            {stores.map((store: AssetWarehouse) => (
              <option key={store.id} value={store.id}>
                {store.department.nameEn} — {store.name}
              </option>
            ))}
          </select>
        </label>
        <label className="asset-field asset-field--grow">
          <span>Search</span>
          <input type="search" value={query} placeholder="Code or name" onChange={(event) => setQuery(event.target.value)} />
        </label>
      </div>
      {saved ? <p className="asset-note">{saved}</p> : null}
      <Failure error={error ?? entries.error} />
      <Loading busy={entries.busy} />

      <table className="asset-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Item</th>
            <th>Category</th>
            <th className="asset-right">On hand</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(entries.value ?? []).map((entry) => (
            <tr key={entry.item.id}>
              <td className="asset-mono">{entry.item.code}</td>
              <td>{entry.item.nameEn ?? entry.item.nameTh}</td>
              <td>{entry.category.name}</td>
              <td className="asset-right asset-mono">
                {qty(entry.available)} {entry.item.baseUnit.code}
              </td>
              <td>
                <button type="button" className="asset-mini" onClick={() => add(entry)}>
                  <Plus size={14} strokeWidth={2} aria-hidden />
                  Ask for this
                </button>
              </td>
            </tr>
          ))}
          {entries.value?.length === 0 ? (
            <tr>
              <td colSpan={5} className="asset-empty">
                {query ? `Nothing matches “${query}”.` : 'That store shares nothing yet.'}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {basket.length ? (
        <form
          className="asset-form"
          onSubmit={(event) => {
            event.preventDefault()
            void send()
          }}
        >
          <p className="page__label">Your request</p>
          {basket.map((line, index) => (
            <div className="asset-form__row" key={line.itemId}>
              <span className="asset-mono asset-basket__code">{line.code}</span>
              <label className="asset-field">
                <span>How many ({line.unitCode})</span>
                <input
                  required
                  inputMode="decimal"
                  value={line.qty}
                  onChange={(event) => {
                    const next = [...basket]
                    next[index] = { ...line, qty: event.target.value }
                    setBasket(next)
                  }}
                />
              </label>
              <button
                type="button"
                className="asset-mini asset-mini--danger"
                aria-label={`Remove ${line.code}`}
                onClick={() => setBasket(basket.filter((one) => one.itemId !== line.itemId))}
              >
                <Trash2 size={14} strokeWidth={1.9} aria-hidden />
              </button>
            </div>
          ))}
          <div className="asset-form__row">
            <label className="asset-field asset-field--grow">
              <span>What it is for</span>
              <input required value={purpose} placeholder="Printing for the October audit" onChange={(event) => setPurpose(event.target.value)} />
            </label>
            <label className="asset-field">
              <span>Needed by</span>
              <input type="date" value={needBy} onChange={(event) => setNeedBy(event.target.value)} />
            </label>
            <button type="submit" className="asset-save">
              <Check size={15} strokeWidth={2} aria-hidden />
              Save the request
            </button>
          </div>
          <p className="asset-hint">
            Saving writes a draft. Nothing is held back for you — what is on the shelf can still go to somebody else
            until it is handed over.
          </p>
        </form>
      ) : null}
      {me.department ? null : <p className="asset-note">Your department is not set, so a request cannot be raised yet.</p>}
    </div>
  )
}

// ── My requests, Approvals, To issue: one list, three scopes ──────────────

export function AssetRequestsScreen({
  me,
  scope
}: {
  me: AssetMe
  scope: 'mine' | 'to-approve' | 'to-issue'
}): React.JSX.Element {
  const list = useLoaded(() => api.requisitions({ scope }), [scope])
  const [open, setOpen] = useState<number | null>(null)
  const [error, setError] = useState<AppError | null>(null)

  const empty = {
    mine: 'You have not asked for anything yet. Use Request to ask a store for what you need.',
    'to-approve': 'Nothing is waiting on your decision.',
    'to-issue': 'Nothing is waiting to be handed over.'
  }[scope]

  return (
    <div className="asset-stack">
      <Failure error={error ?? list.error} />
      <Loading busy={list.busy} />

      <table className="asset-table">
        <thead>
          <tr>
            <th>Number</th>
            <th>Asked by</th>
            <th>From</th>
            <th>What for</th>
            <th>Status</th>
            <th className="asset-right">Lines</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(list.value ?? []).map((one) => (
            <tr key={one.id}>
              <td className="asset-mono">{one.docNo}</td>
              <td>
                {one.requester.displayName}
                <span className="asset-second">{one.requesterDepartment.code}</span>
              </td>
              <td>{one.sourceWarehouse.code}</td>
              <td>{one.purpose}</td>
              <td>
                <Status requisition={one} />
              </td>
              <td className="asset-right">{one.lineCount}</td>
              <td>
                <button type="button" className="asset-mini" onClick={() => setOpen(one.id)}>
                  Open
                </button>
              </td>
            </tr>
          ))}
          {list.value?.length === 0 ? (
            <tr>
              <td colSpan={7} className="asset-empty">
                {empty}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>

      {open ? (
        <OneRequest
          id={open}
          me={me}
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

/** One request, with only the step that is actually somebody's to take. */
function OneRequest({
  id,
  me,
  onClose,
  onChanged,
  onError
}: {
  id: number
  me: AssetMe
  onClose: () => void
  onChanged: () => Promise<void>
  onError: (error: AppError | null) => void
}): React.JSX.Element {
  const loaded = useLoaded(() => api.requisition(id), [id])
  const [busy, setBusy] = useState(false)
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [reason, setReason] = useState('')
  const requisition: AssetRequisition | null = loaded.value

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

  if (!requisition) {
    return (
      <div className="asset-card">
        <Loading busy={loaded.busy} />
        <Failure error={loaded.error} />
      </div>
    )
  }

  const mine = requisition.requester.id === me.user.id
  const iDecide =
    requisition.waitingFor === 'OWNER_DEPARTMENT_HEAD' || requisition.waitingFor === 'REQUESTER_DEPARTMENT_HEAD'
  const iKeep = me.can.administer || me.can.keeperOfWarehouseIds.includes(requisition.sourceWarehouse.id)
  const numberFor = (lineId: number, fallback: number): number =>
    quantities[lineId] === undefined ? fallback : Number(quantities[lineId])

  return (
    <div className="asset-card">
      <div className="asset-bar">
        <p className="page__label">
          {requisition.docNo} · {requisition.status.toLowerCase().replaceAll('_', ' ')}
          {requisition.waitingFor ? ` · waiting for ${WAITING[requisition.waitingFor]}` : ''}
        </p>
        <button type="button" className="asset-mini" onClick={onClose}>
          <X size={14} strokeWidth={2} aria-hidden />
          Close
        </button>
      </div>

      <p className="asset-hint">
        {requisition.purpose}
        {requisition.needByDate ? ` · needed by ${requisition.needByDate}` : ''}
      </p>

      <table className="asset-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Item</th>
            <th className="asset-right">Asked</th>
            <th className="asset-right">Approved</th>
            <th className="asset-right">Handed over</th>
            <th className="asset-right">On the shelf</th>
          </tr>
        </thead>
        <tbody>
          {requisition.lines.map((line) => (
            <tr key={line.id}>
              <td>{line.lineNo}</td>
              <td>
                <span className="asset-mono">{line.item.code}</span>
                <span className="asset-second">{line.item.nameEn ?? line.item.nameTh}</span>
              </td>
              <td className="asset-right asset-mono">
                {qty(line.qtyRequested)} {line.unit.code}
              </td>
              <td className="asset-right asset-mono">
                {requisition.waitingFor === 'OWNER_DEPARTMENT_HEAD' && iDecide ? (
                  <input
                    className="asset-qty"
                    inputMode="decimal"
                    aria-label={`Approve for line ${line.lineNo}`}
                    value={quantities[line.id] ?? String(line.qtyApproved ?? line.qtyRequested)}
                    onChange={(event) => setQuantities({ ...quantities, [line.id]: event.target.value })}
                  />
                ) : line.qtyApproved === null ? (
                  '—'
                ) : (
                  qty(line.qtyApproved)
                )}
              </td>
              <td className="asset-right asset-mono">
                {requisition.waitingFor === 'STOCK_KEEPER' && iKeep ? (
                  <input
                    className="asset-qty"
                    inputMode="decimal"
                    aria-label={`Hand over for line ${line.lineNo}`}
                    value={quantities[line.id] ?? String(line.qtyOutstanding)}
                    onChange={(event) => setQuantities({ ...quantities, [line.id]: event.target.value })}
                  />
                ) : (
                  qty(line.qtyIssued)
                )}
              </td>
              <td className="asset-right asset-mono">
                {qty(line.available)} {line.unit.code}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {requisition.approvals.length ? (
        <p className="asset-hint">
          {requisition.approvals.map((one) => (
            <span className="asset-chip" key={one.id}>
              {one.step === 'REQUESTER_DEPARTMENT' ? 'Asking department' : 'Owning department'}:{' '}
              {one.action === 'APPROVE' ? 'approved' : 'refused'} by {one.approver.displayName}
            </span>
          ))}
        </p>
      ) : null}
      {requisition.rejectionReason ? <p className="asset-warn"><AlertTriangle size={15} strokeWidth={2} aria-hidden />{requisition.rejectionReason}</p> : null}
      {requisition.issues.length ? (
        <p className="asset-hint">Handed over on {requisition.issues.map((one) => one.docNo).join(', ')}.</p>
      ) : null}

      <div className="asset-form__row">
        {mine && requisition.status === 'DRAFT' ? (
          <button type="button" className="asset-save" disabled={busy} onClick={() => void act(() => api.submitRequisition(requisition.id, requisition.rowVersion))}>
            <Send size={15} strokeWidth={2} aria-hidden />
            Send it
          </button>
        ) : null}

        {iDecide ? (
          <>
            <button
              type="button"
              className="asset-save"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  api.approveRequisition(requisition.id, {
                    rowVersion: requisition.rowVersion,
                    lines: requisition.lines.map((line) => ({
                      lineId: line.id,
                      qtyApproved: numberFor(line.id, line.qtyApproved ?? line.qtyRequested)
                    }))
                  })
                )
              }
            >
              <Check size={15} strokeWidth={2} aria-hidden />
              Approve
            </button>
            <button
              type="button"
              className="asset-mini asset-mini--danger"
              disabled={busy || !reason.trim()}
              onClick={() => void act(() => api.rejectRequisition(requisition.id, requisition.rowVersion, reason.trim()))}
            >
              Refuse
            </button>
          </>
        ) : null}

        {iKeep && ['APPROVED', 'PARTIALLY_ISSUED'].includes(requisition.status) ? (
          <>
            <button
              type="button"
              className="asset-commit"
              disabled={busy}
              onClick={() =>
                void act(() =>
                  api.issueRequisition(requisition.id, {
                    rowVersion: requisition.rowVersion,
                    lines: requisition.lines
                      .map((line) => ({ lineId: line.id, qtyIssued: numberFor(line.id, line.qtyOutstanding) }))
                      .filter((line) => line.qtyIssued > 0)
                  })
                )
              }
            >
              <PackageMinus size={15} strokeWidth={2} aria-hidden />
              Hand it over — the stock moves
            </button>
            <button
              type="button"
              className="asset-mini asset-mini--danger"
              disabled={busy || !reason.trim()}
              onClick={() => void act(() => api.rejectRequisition(requisition.id, requisition.rowVersion, reason.trim()))}
            >
              Nothing to give
            </button>
          </>
        ) : null}

        {mine && requisition.status === 'ISSUED' ? (
          <button type="button" className="asset-save" disabled={busy} onClick={() => void act(() => api.confirmRequisitionReceipt(requisition.id, requisition.rowVersion))}>
            <Check size={15} strokeWidth={2} aria-hidden />
            I have it
          </button>
        ) : null}

        {mine && ['DRAFT', 'SUBMITTED', 'APPROVED_BY_REQUESTER_DEPT', 'APPROVED'].includes(requisition.status) ? (
          <button
            type="button"
            className="asset-mini"
            disabled={busy}
            onClick={() => void act(() => api.cancelRequisition(requisition.id, requisition.rowVersion, reason.trim() || 'No longer needed'))}
          >
            Cancel it
          </button>
        ) : null}
      </div>

      {iDecide || (iKeep && ['APPROVED', 'PARTIALLY_ISSUED'].includes(requisition.status)) ? (
        <label className="asset-field">
          <span>Reason — needed to refuse</span>
          <input value={reason} placeholder="Say why, in the requester's terms" onChange={(event) => setReason(event.target.value)} />
        </label>
      ) : null}
    </div>
  )
}

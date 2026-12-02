import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, ClipboardList, LockKeyhole, Play, RefreshCw, Save } from 'lucide-react'
import type { AssetMe } from '@shared/asset'
import * as api from '@renderer/state/assetApi'
import type {
  AssetCount,
  AssetCountLine,
  AssetCountMode,
  AssetCountReason,
  AssetWarehouse
} from '@renderer/state/assetApi'

const LIVE = new Set(['OPEN', 'COUNTING', 'REVIEW', 'ADJUSTED'])
const REASONS: { value: AssetCountReason; label: string }[] = [
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'LOST', label: 'Lost' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'DATA_ERROR', label: 'Data error' },
  { value: 'COUNT_VARIANCE', label: 'Count variance' },
  { value: 'OTHER', label: 'Other' }
]

type Drafts = Record<number, { qty: string; reason: AssetCountReason | ''; note: string; tags: string; missing: number[] }>

export function AssetCountsScreen({ me, department }: { me: AssetMe; department: string }): React.JSX.Element {
  const [warehouse, setWarehouse] = useState<AssetWarehouse | null>(null)
  const [sessions, setSessions] = useState<AssetCount[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [lines, setLines] = useState<AssetCountLine[]>([])
  const [drafts, setDrafts] = useState<Drafts>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<AssetCountMode>('FREEZE')
  const [blind, setBlind] = useState(true)
  const [cancelReason, setCancelReason] = useState('')
  const [closeConfirmed, setCloseConfirmed] = useState(false)
  const [recountIds, setRecountIds] = useState<number[]>([])

  const session = useMemo(
    () => sessions.find((one) => one.id === selectedId) ?? sessions.find((one) => LIVE.has(one.status)) ?? sessions[0] ?? null,
    [sessions, selectedId]
  )

  const canCount = Boolean(
    warehouse && (me.can.administer || me.can.keeperOfWarehouseIds.includes(warehouse.id) || me.can.headOfDepartmentIds.includes(warehouse.department.id))
  )
  const canApprove = Boolean(warehouse && (me.can.administer || me.can.headOfDepartmentIds.includes(warehouse.department.id)))

  const loadLines = useCallback(async (countId: number) => {
    const answer = await api.countLines(countId, { withEntries: true })
    if (!answer.ok) { setError(answer.error.message); return }
    setLines(answer.value)
    setDrafts(Object.fromEntries(answer.value.map((line) => [line.id, {
      qty: line.countedQty === null ? '' : String(line.countedQty),
      reason: line.reasonCode ?? '',
      note: line.note ?? '',
      tags: '',
      missing: []
    }])))
  }, [])

  const load = useCallback(async (keepId?: number) => {
    setLoading(true)
    setError(null)
    const stores = await api.warehouses()
    if (!stores.ok) { setError(stores.error.message); setLoading(false); return }
    const store = stores.value.find((one) => one.department.code === department) ?? null
    setWarehouse(store)
    if (!store) { setSessions([]); setLines([]); setLoading(false); return }
    const answer = await api.counts({ warehouseId: store.id })
    if (!answer.ok) { setError(answer.error.message); setLoading(false); return }
    setSessions(answer.value)
    const chosen = keepId ?? answer.value.find((one) => LIVE.has(one.status))?.id ?? answer.value[0]?.id ?? null
    setSelectedId(chosen)
    if (chosen) await loadLines(chosen)
    else setLines([])
    setLoading(false)
  }, [department, loadLines])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (session && session.id !== selectedId) setSelectedId(session.id)
  }, [session, selectedId])

  const refreshSession = async (next: AssetCount): Promise<void> => {
    setSessions((all) => [next, ...all.filter((one) => one.id !== next.id)])
    setSelectedId(next.id)
    await loadLines(next.id)
  }

  const act = async (work: () => Promise<api.AssetResult<AssetCount>>): Promise<void> => {
    setBusy(true)
    setError(null)
    const answer = await work()
    if (answer.ok) await refreshSession(answer.value)
    else setError(answer.error.message)
    setBusy(false)
  }

  const openThisMonth = async (): Promise<void> => {
    if (!warehouse) return
    const now = new Date()
    await act(() => api.openCount({
      warehouseId: warehouse.id,
      periodYear: now.getFullYear(),
      periodMonth: now.getMonth() + 1,
      mode,
      isBlind: blind,
      includeZeroBalances: true
    }))
  }

  const saveFigure = async (line: AssetCountLine): Promise<void> => {
    if (!session) return
    const value = Number(drafts[line.id]?.qty)
    if (!Number.isFinite(value) || value < 0) { setError('Enter a quantity of zero or more.'); return }
    await act(() => api.recordCountLines(session.id, [{ lineId: line.id, countedQty: value }]))
  }

  const saveReason = async (line: AssetCountLine): Promise<void> => {
    if (!session) return
    const draft = drafts[line.id]
    if (!draft?.reason) { setError('Choose a reason for this difference.'); return }
    if (draft.reason === 'OTHER' && !draft.note.trim()) { setError('Other needs a note.'); return }
    const reason = draft.reason
    await act(() => api.recordCountLines(session.id, [{ lineId: line.id, reasonCode: reason, note: draft.note.trim() || null }]))
  }

  const approvalAssets = (): {
    lineId: number
    newAssetUnits?: { assetTag: string; serialNo?: string }[]
    missingAssetUnitIds?: number[]
  }[] => lines.filter((line) => line.item.itemType === 'ASSET' && line.varianceQty).map((line) => {
    const draft = drafts[line.id]
    if ((line.varianceQty ?? 0) > 0) {
      return {
        lineId: line.id,
        newAssetUnits: (draft?.tags ?? '').split(',').map((tag) => tag.trim()).filter(Boolean).map((part) => {
          const [assetTag, serialNo] = part.split('|').map((value) => value.trim())
          return { assetTag: assetTag!.toUpperCase(), ...(serialNo ? { serialNo } : {}) }
        })
      }
    }
    return { lineId: line.id, missingAssetUnitIds: draft?.missing ?? [] }
  })

  const assetsReady = lines.filter((line) => line.item.itemType === 'ASSET' && line.varianceQty).every((line) => {
    const expected = Math.abs(line.varianceQty ?? 0)
    const named = approvalAssets().find((one) => one.lineId === line.id)
    return (line.varianceQty ?? 0) > 0
      ? named?.newAssetUnits?.length === expected
      : named?.missingAssetUnitIds?.length === expected
  })

  if (loading) return <section className="asset-card asset-counts"><p className="asset-note"><RefreshCw className="asset-spin" size={15} />Loading counts…</p></section>
  if (!warehouse) return <section className="asset-card asset-counts"><h2>No store for this department</h2><p className="asset-note">Create its store in Settings before opening a count.</p></section>

  const activeExists = sessions.some((one) => LIVE.has(one.status))
  const variance = lines.filter((line) => (line.varianceQty ?? 0) !== 0)
  const unexplained = variance.filter((line) => !line.reasonCode).length

  return (
    <div className="asset-stack asset-counts">
      <header className="asset-bar asset-counts__head">
        <div className="asset-counts__title"><h2>Monthly counts</h2><p>Count each line, explain every difference, approve the adjustment, then lock the month.</p></div>
        <button className="asset-mini" type="button" disabled={busy} onClick={() => void load(session?.id)}><RefreshCw size={14} />Refresh</button>
      </header>

      {error ? <p className="asset-failure" role="alert"><AlertTriangle size={14} /> {error}</p> : null}

      {!activeExists && canCount ? (
        <section className="asset-form">
          <div className="asset-form__row">
            <label className="asset-field">Mode<select value={mode} onChange={(event) => setMode(event.target.value as AssetCountMode)}><option value="FREEZE">Freeze stock movements</option><option value="SNAPSHOT">Snapshot while work continues</option></select></label>
            <label className="asset-switch"><input type="checkbox" checked={blind} onChange={(event) => setBlind(event.target.checked)} />Blind count (hide expected figures while counting)</label>
            <button className="asset-save" type="button" disabled={busy} onClick={() => void openThisMonth()}><ClipboardList size={14} />Open this month</button>
          </div>
        </section>
      ) : null}

      {sessions.length ? (
        <nav className="asset-subtabs" aria-label="Counts">
          {sessions.map((one) => <button key={one.id} className="asset-subtab" aria-current={session?.id === one.id ? 'page' : undefined} onClick={() => { setSelectedId(one.id); void loadLines(one.id) }}>{period(one)} · {one.status.toLowerCase()}</button>)}
        </nav>
      ) : <section className="asset-card"><p className="asset-empty">No count has been opened for this store yet.</p></section>}

      {session ? <>
        <section className="asset-card asset-count-summary">
          <div><span className="asset-second">{session.docNo}</span><strong>{period(session)} count</strong><span className={`asset-state asset-state--${session.status.toLowerCase()}`}>{session.status.replace('_', ' ').toLowerCase()}</span></div>
          <div><span className="asset-second">Progress</span><strong>{session.progress.counted} / {session.progress.lines}</strong><span className="asset-second">lines counted</span></div>
          <div><span className="asset-second">Method</span><strong>{session.mode}</strong><span className="asset-second">{session.isBlind ? 'Blind count' : 'Expected figures shown'}</span></div>
          <div><span className="asset-second">Opened by</span><strong>{session.openedBy.displayName}</strong><span className="asset-second">{new Date(session.snapshotAt).toLocaleString()}</span></div>
        </section>

        {session.status === 'OPEN' && canCount ? <button className="asset-save asset-counts__action" disabled={busy} onClick={() => void act(() => api.startCount(session.id, session.rowVersion))}><Play size={15} />Start counting</button> : null}

        {session.status === 'COUNTING' ? <section className="asset-card">
          <div className="asset-bar"><div><h3>Count sheet</h3><p className="asset-note">Each saved correction remains in history; an earlier figure is never overwritten.</p></div>{canCount ? <button className="asset-commit" disabled={busy || session.progress.counted !== session.progress.lines} onClick={() => void act(() => api.submitCount(session.id, session.rowVersion))}><Check size={15} />Finish counting</button> : null}</div>
          <div className="asset-table-wrap"><table className="asset-table"><thead><tr><th>Location</th><th>Item</th>{!session.isBlind || canApprove ? <th className="asset-right">Expected</th> : null}<th className="asset-right">Counted</th><th>History</th><th></th></tr></thead><tbody>{lines.map((line) => <tr key={line.id} className={line.needsRecount ? 'is-low' : ''}><td>{line.location.name}<span className="asset-second asset-mono">{line.location.code}</span></td><td>{line.item.nameEn ?? line.item.nameTh}<span className="asset-second asset-mono">{line.item.code} · {line.item.baseUnit.code}</span></td>{!session.isBlind || canApprove ? <td className="asset-right asset-mono">{line.expectedQty ?? '—'}</td> : null}<td className="asset-right"><input className="asset-qty" type="number" min="0" value={drafts[line.id]?.qty ?? ''} disabled={!canCount || busy} onChange={(event) => setDrafts((all) => ({ ...all, [line.id]: { ...all[line.id]!, qty: event.target.value } }))} /></td><td>{line.entries?.length ?? (line.countedQty === null ? 0 : 1)} entr{(line.entries?.length ?? 0) === 1 ? 'y' : 'ies'}{line.needsRecount ? <span className="asset-second">Recount requested</span> : null}</td><td>{canCount ? <button className="asset-mini" disabled={busy || drafts[line.id]?.qty === ''} onClick={() => void saveFigure(line)}><Save size={13} />Save</button> : null}</td></tr>)}</tbody></table></div>
        </section> : null}

        {session.status === 'REVIEW' ? <section className="asset-card">
          <div className="asset-bar"><div><h3>Review differences</h3><p className="asset-note">{variance.length} differences; {unexplained} still need a reason.</p></div>{canCount && recountIds.length ? <button className="asset-save" disabled={busy} onClick={() => void act(() => api.recountCount(session.id, session.rowVersion, recountIds))}>Recount {recountIds.length}</button> : null}{canApprove ? <button className="asset-commit" disabled={busy || unexplained > 0 || !assetsReady || session.openedBy.id === me.user.id} onClick={() => void act(() => api.approveCount(session.id, { rowVersion: session.rowVersion, assets: approvalAssets() }))}><Check size={15} />Approve and adjust</button> : null}</div>
          {!assetsReady ? <p className="asset-warn"><AlertTriangle size={14} />Name every tracked piece found or missing before approval.</p> : null}
          <div className="asset-table-wrap"><table className="asset-table"><thead><tr><th></th><th>Item</th><th className="asset-right">Expected</th><th className="asset-right">Counted</th><th className="asset-right">Difference</th><th>Reason and tracked pieces</th><th></th></tr></thead><tbody>{variance.map((line) => <tr key={line.id}><td><input type="checkbox" aria-label={`Recount ${line.item.code}`} checked={recountIds.includes(line.id)} disabled={!canCount} onChange={(event) => setRecountIds((ids) => event.target.checked ? [...ids, line.id] : ids.filter((id) => id !== line.id))} /></td><td>{line.item.nameEn ?? line.item.nameTh}<span className="asset-second asset-mono">{line.item.code} · {line.location.code}</span></td><td className="asset-right asset-mono">{line.expectedQty}</td><td className="asset-right asset-mono">{line.countedQty}</td><td className={`asset-right asset-mono ${(line.varianceQty ?? 0) < 0 ? 'is-out' : 'is-in'}`}>{signed(line.varianceQty ?? 0)}</td><td><div className="asset-count-reason"><select value={drafts[line.id]?.reason ?? ''} disabled={!canCount || busy} onChange={(event) => setDrafts((all) => ({ ...all, [line.id]: { ...all[line.id]!, reason: event.target.value as AssetCountReason | '' } }))}><option value="">Choose reason…</option>{REASONS.map((reason) => <option key={reason.value} value={reason.value}>{reason.label}</option>)}</select><input placeholder="Note" value={drafts[line.id]?.note ?? ''} disabled={!canCount || busy} onChange={(event) => setDrafts((all) => ({ ...all, [line.id]: { ...all[line.id]!, note: event.target.value } }))} />{line.item.itemType === 'ASSET' && (line.varianceQty ?? 0) > 0 ? <input placeholder="New tags: TAG-1|serial, TAG-2" value={drafts[line.id]?.tags ?? ''} onChange={(event) => setDrafts((all) => ({ ...all, [line.id]: { ...all[line.id]!, tags: event.target.value } }))} /> : null}{line.item.itemType === 'ASSET' && (line.varianceQty ?? 0) < 0 ? <div className="asset-count-pieces">{line.assetUnits.map((unit) => <label key={unit.id}><input type="checkbox" checked={drafts[line.id]?.missing.includes(unit.id) ?? false} onChange={(event) => setDrafts((all) => { const before = all[line.id]!.missing; return { ...all, [line.id]: { ...all[line.id]!, missing: event.target.checked ? [...before, unit.id] : before.filter((id) => id !== unit.id) } } })} />{unit.assetTag}{unit.serialNo ? ` · ${unit.serialNo}` : ''}</label>)}</div> : null}</div></td><td>{canCount ? <button className="asset-mini" disabled={busy || !drafts[line.id]?.reason} onClick={() => void saveReason(line)}><Save size={13} />Save</button> : null}</td></tr>)}</tbody></table></div>
        </section> : null}

        {session.status === 'ADJUSTED' ? <section className="asset-card"><h3>Adjustment posted</h3><p className="asset-note">{session.adjustmentDocument?.docNo ?? 'The adjustment'} now agrees with what was counted. Closing locks this month and every earlier month permanently.</p>{canApprove ? <><label className="asset-switch"><input type="checkbox" checked={closeConfirmed} onChange={(event) => setCloseConfirmed(event.target.checked)} />I understand that this period cannot be reopened from TCF Connect.</label><button className="asset-commit" disabled={busy || !closeConfirmed} onClick={() => void act(() => api.closeCount(session.id, session.rowVersion))}><LockKeyhole size={15} />Close and lock {period(session)}</button></> : null}</section> : null}

        {session.status === 'CLOSED' ? <section className="asset-card"><h3>Count closed</h3><p className="asset-note">Accuracy: <strong>{session.accuracyRate?.toFixed(2)}%</strong> · closed {session.closedAt ? new Date(session.closedAt).toLocaleString() : ''}.</p></section> : null}
        {session.status === 'CANCELLED' ? <section className="asset-card"><h3>Count cancelled</h3><p className="asset-note">{session.cancelReason}</p></section> : null}

        {canApprove && ['OPEN', 'COUNTING', 'REVIEW'].includes(session.status) ? <section className="asset-form"><div className="asset-form__row"><label className="asset-field asset-field--grow">Cancel reason<input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Why this count must be abandoned" /></label><button className="asset-mini asset-mini--danger" disabled={busy || !cancelReason.trim()} onClick={() => void act(() => api.cancelCount(session.id, session.rowVersion, cancelReason.trim()))}>Cancel count</button></div></section> : null}
      </> : null}
    </div>
  )
}

function period(count: Pick<AssetCount, 'periodYear' | 'periodMonth'>): string {
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(count.periodYear, count.periodMonth - 1, 1))
}

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`
}

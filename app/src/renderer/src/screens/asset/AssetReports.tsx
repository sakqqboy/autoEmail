import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeftRight, ArrowRight, Boxes, Building2, Download, FileSpreadsheet,
  Gauge, LoaderCircle, Printer, RefreshCw, ScrollText, TrendingDown, type LucideIcon
} from 'lucide-react'
import type { AssetMe } from '@shared/asset'
import { BackButton } from '@renderer/components/BackButton'
import * as api from '@renderer/state/assetApi'

type Name = api.AssetReportName

interface Definition {
  id: Name
  title: string
  summary: string
  icon: LucideIcon
  columns: { label: string; value: (row: Record<string, any>) => React.ReactNode; numeric?: boolean }[]
}

const item = (row: Record<string, any>): React.ReactNode => (
  <span className="asset-report__item"><strong>{row.item?.nameEn || row.item?.code || '—'}</strong><small>{row.item?.nameTh || row.item?.code}</small></span>
)
const number = (value: unknown): string => typeof value === 'number' ? value.toLocaleString(undefined, { maximumFractionDigits: 3 }) : '—'
const dateLabel = (value: unknown): string => typeof value === 'string' && value ? new Date(value).toLocaleString() : '—'

const REPORTS: Definition[] = [
  { id: 'stock-card', title: 'Stock card', summary: 'Every movement of one item in one store, with the opening balance.', icon: ScrollText,
    columns: [
      { label: 'Date', value: (r) => r.postingDate }, { label: 'Document', value: (r) => r.document?.docNo },
      { label: 'Movement', value: (r) => r.movementType }, { label: 'Location', value: (r) => r.location?.code },
      { label: 'Change', value: (r) => number(r.qtyChange), numeric: true }, { label: 'Balance', value: (r) => number(r.balanceAfter), numeric: true }
    ] },
  { id: 'movement', title: 'Movements', summary: 'Everything received, issued, moved and adjusted in a period.', icon: ArrowLeftRight,
    columns: [
      { label: 'Date', value: (r) => r.postingDate }, { label: 'Item', value: item },
      { label: 'Document', value: (r) => r.document?.docNo }, { label: 'Movement', value: (r) => r.movementType },
      { label: 'Location', value: (r) => r.location?.code }, { label: 'Change', value: (r) => number(r.qtyChange), numeric: true },
      { label: 'Balance', value: (r) => number(r.balanceAfter), numeric: true }
    ] },
  { id: 'balance', title: 'Balance as of a date', summary: 'What each store held at the end of any day — worked out from the ledger.', icon: Boxes,
    columns: [
      { label: 'Item', value: item }, { label: 'Category', value: (r) => r.category?.name },
      { label: 'Location', value: (r) => r.location?.name || r.location?.code },
      { label: 'Balance', value: (r) => `${number(r.qty)} ${r.item?.baseUnit?.code ?? ''}`, numeric: true },
      { label: 'Reorder at', value: (r) => number(r.reorderPoint), numeric: true }
    ] },
  { id: 'low-stock', title: 'Low stock', summary: 'Items at or below their reorder point, lowest cover first.', icon: TrendingDown,
    columns: [
      { label: 'Item', value: item }, { label: 'Store', value: (r) => r.warehouse?.name },
      { label: 'On hand', value: (r) => number(r.qty), numeric: true },
      { label: 'Reorder at', value: (r) => number(r.reorderPoint), numeric: true },
      { label: 'Cover', value: (r) => r.reorderPoint ? `${Math.round(r.qty / r.reorderPoint * 100)}%` : '—', numeric: true },
      { label: 'Status', value: (r) => <span className={`asset-report__status ${r.qty === 0 ? 'asset-report__status--out' : ''}`}>{r.qty === 0 ? 'Out of stock' : 'Low'}</span> }
    ] },
  { id: 'count-accuracy', title: 'Count accuracy', summary: 'Each closed count, how many lines matched, against the 98% target.', icon: Gauge,
    columns: [
      { label: 'Count', value: (r) => r.session?.docNo }, { label: 'Store', value: (r) => r.warehouse?.name },
      { label: 'Period', value: (r) => r.period }, { label: 'Matched', value: (r) => `${r.linesMatched} / ${r.linesTotal}`, numeric: true },
      { label: 'Accuracy', value: (r) => <strong className={r.accuracyRate >= 98 ? 'asset-report__good' : 'asset-report__warn'}>{number(r.accuracyRate)}%</strong>, numeric: true },
      { label: 'Closed', value: (r) => dateLabel(r.closedAt) }
    ] },
  { id: 'cross-department', title: 'Cross-department', summary: 'Requests between departments and who approved them.', icon: Building2,
    columns: [
      { label: 'Request', value: (r) => r.requisition?.docNo }, { label: 'From', value: (r) => r.requesterDepartment?.code },
      { label: 'Store owner', value: (r) => r.ownerDepartment?.code }, { label: 'Item', value: item },
      { label: 'Requested', value: (r) => number(r.qtyRequested), numeric: true }, { label: 'Approved', value: (r) => number(r.qtyApproved), numeric: true },
      { label: 'Issued', value: (r) => number(r.qtyIssued), numeric: true }, { label: 'Approved by', value: (r) => r.approvedBy?.displayName || '—' }
    ] }
]

export function AssetReportsScreen({ me, department }: { me: AssetMe; department: string }): React.JSX.Element {
  const [selected, setSelected] = useState<Name | null>(null)
  const [warehouses, setWarehouses] = useState<api.AssetWarehouse[]>([])
  const [warehouseId, setWarehouseId] = useState<number | null>(null)
  const [items, setItems] = useState<api.AssetItem[]>([])
  const [itemId, setItemId] = useState<number | null>(null)
  const today = useMemo(() => new Date().toISOString().slice(0, 10), [])
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`)
  const [to, setTo] = useState(today)
  const [rows, setRows] = useState<Record<string, any>[]>([])
  const [card, setCard] = useState<api.AssetStockCard | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState<api.AssetReportFormat | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const global = me.roles.some((role) => role.role === 'SYS_ADMIN' || role.role === 'AUDITOR')
  const crossAllowed = global || me.can.headOfDepartmentIds.length > 0
  const visibleWarehouses = useMemo(() => warehouses.filter((warehouse) => global ||
    me.can.keeperOfWarehouseIds.includes(warehouse.id) || me.can.headOfDepartmentIds.includes(warehouse.department.id)),
  [warehouses, global, me.can])

  useEffect(() => {
    void api.warehouses({ isActive: true }).then((result) => {
      if (!result.ok) { setError(result.error.message); return }
      setWarehouses(result.value)
      const own = result.value.find((warehouse) => warehouse.department.code === department)
      const allowed = result.value.find((warehouse) => global || me.can.keeperOfWarehouseIds.includes(warehouse.id) || me.can.headOfDepartmentIds.includes(warehouse.department.id))
      setWarehouseId((own && (global || me.can.keeperOfWarehouseIds.includes(own.id) || me.can.headOfDepartmentIds.includes(own.department.id)) ? own : allowed)?.id ?? null)
    })
  }, [department, global, me.can])

  useEffect(() => {
    if (selected !== 'stock-card' || !warehouseId) return
    void api.items({ warehouseId, isActive: true, pageSize: 500 }).then((result) => {
      if (!result.ok) { setError(result.error.message); return }
      setItems(result.value)
      setItemId((current) => result.value.some((entry) => entry.id === current) ? current : result.value[0]?.id ?? null)
    })
  }, [selected, warehouseId])

  const definition = REPORTS.find((entry) => entry.id === selected) ?? null
  const EmptyIcon = definition?.icon ?? ScrollText
  const query = (): api.AssetReportQuery => {
    if (!selected) return {}
    if (selected === 'stock-card') return { warehouseId: warehouseId ?? undefined, itemId: itemId ?? undefined, from, to }
    if (selected === 'movement') return { warehouseId: warehouseId ?? undefined, from, to }
    if (selected === 'balance') return { warehouseId: warehouseId ?? undefined, asOf: to }
    if (selected === 'low-stock') return { warehouseId: warehouseId ?? undefined }
    if (selected === 'count-accuracy') return { warehouseId: warehouseId ?? undefined, year: Number(to.slice(0, 4)) }
    return { from, to }
  }

  const load = async (): Promise<void> => {
    if (!selected || (selected !== 'cross-department' && !warehouseId) || (selected === 'stock-card' && !itemId)) return
    setLoading(true); setError(null); setSaved(null)
    const result = selected === 'stock-card'
      ? await api.report<api.AssetStockCard>(selected, query())
      : await api.report<Record<string, any>[]>(selected, query())
    setLoading(false)
    if (!result.ok) { setError(result.error.message); return }
    if (selected === 'stock-card') {
      const value = result.value as api.AssetStockCard
      setCard(value); setRows(value.entries as Record<string, any>[])
    } else { setCard(null); setRows(result.value as Record<string, any>[]) }
  }

  useEffect(() => { if (selected && (selected === 'cross-department' || warehouseId) && (selected !== 'stock-card' || itemId)) void load() }, [selected, warehouseId, itemId])

  const save = async (format: api.AssetReportFormat): Promise<void> => {
    if (!selected) return
    setExporting(format); setError(null); setSaved(null)
    const result = await api.exportReport(selected, format, query())
    setExporting(null)
    if (!result.ok) { setError(result.error.message); return }
    if (!result.value.canceled) setSaved(result.value.path)
  }

  if (!selected) return (
    <section className="asset-work asset-reports" aria-labelledby="asset-reports-title">
      <header className="asset-work__header"><div><p className="asset-eyebrow">LEDGER REPORTS</p><h2 id="asset-reports-title">Reports</h2>
        <p>Every report opens on screen first and exports to Excel, CSV or PDF. Figures come straight from the ledger.</p></div></header>
      {error ? <p className="asset-error" role="alert">{error}</p> : null}
      <div className="asset-report-cards">
        {REPORTS.map((report) => {
          const blocked = report.id === 'cross-department' && !crossAllowed
          return <button type="button" key={report.id} disabled={blocked} className="asset-report-card" onClick={() => setSelected(report.id)}>
            <span className="asset-report-card__icon"><report.icon size={25} aria-hidden /></span>
            <span><strong>{report.title}</strong><small>{report.summary}</small><em>{blocked ? 'Department heads and auditors' : 'Excel · CSV · PDF'}</em></span>
            <ArrowRight size={19} aria-hidden />
          </button>
        })}
      </div>
    </section>
  )

  return (
    <section className="asset-work asset-reports" aria-labelledby="asset-report-title">
      <header className="asset-work__header asset-report__header"><BackButton priority={10} className="asset-report__back portal-back-position" label="Reports" onClick={() => { setSelected(null); setRows([]); setError(null) }} /><div><p className="asset-eyebrow">REPORT</p><h2 id="asset-report-title">{definition?.title}</h2><p>{definition?.summary}</p></div>
        <div className="asset-report__exports">
          <button type="button" disabled={!!exporting || loading} onClick={() => void save('xlsx')}><FileSpreadsheet size={16} />Excel</button>
          <button type="button" disabled={!!exporting || loading} onClick={() => void save('csv')}><Download size={16} />CSV</button>
          <button type="button" disabled={!!exporting || loading} onClick={() => void save('pdf')}><Printer size={16} />PDF</button>
        </div>
      </header>

      <div className="asset-report__filters">
        {selected !== 'cross-department' ? <label>Store<select value={warehouseId ?? ''} onChange={(event) => setWarehouseId(Number(event.target.value))}>
          {visibleWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></label> : null}
        {selected === 'stock-card' ? <label>Item<select value={itemId ?? ''} onChange={(event) => setItemId(Number(event.target.value))}>
          {items.map((entry) => <option key={entry.id} value={entry.id}>{entry.code} · {entry.nameEn || entry.nameTh}</option>)}</select></label> : null}
        {selected === 'balance' ? null : selected === 'count-accuracy' ? <label>Year<input type="number" min="2000" max="2999" value={to.slice(0, 4)} onChange={(event) => setTo(`${event.target.value}-12-31`)} /></label> :
          selected !== 'low-stock' ? <><label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label></> : null}
        {selected === 'balance' ? <label>As of<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label> : null}
        <button type="button" className="asset-primary" onClick={() => void load()} disabled={loading}>{loading ? <LoaderCircle className="asset-spin" size={16} /> : <RefreshCw size={16} />}Run report</button>
      </div>

      {card ? <div className="asset-report__summary"><span>Opening balance <strong>{number(card.openingBalance)}</strong></span><span>Closing balance <strong>{number(card.closingBalance)}</strong></span></div> : null}
      {error ? <p className="asset-error" role="alert">{error}</p> : null}
      {saved ? <p className="asset-success" role="status">Report saved to {saved}</p> : null}
      {exporting ? <p className="asset-report__working"><LoaderCircle className="asset-spin" size={16} /> Preparing {exporting.toUpperCase()}…</p> : null}

      <div className="asset-table-wrap asset-report__table">
        <table><thead><tr>{definition?.columns.map((column) => <th key={column.label} className={column.numeric ? 'is-number' : ''}>{column.label}</th>)}</tr></thead>
          <tbody>{loading ? <tr><td colSpan={definition?.columns.length}><span className="asset-report__working"><LoaderCircle className="asset-spin" size={18} /> Reading the ledger…</span></td></tr> :
            rows.length ? rows.map((row, index) => <tr key={row.id ?? `${selected}-${index}`}>{definition?.columns.map((column) => <td key={column.label} className={column.numeric ? 'is-number' : ''}>{column.value(row)}</td>)}</tr>) :
              <tr><td colSpan={definition?.columns.length}><div className="asset-report__empty"><EmptyIcon size={28} /><strong>No rows match these filters</strong><span>Change the store or date range, then run the report again.</span></div></td></tr>}</tbody>
        </table>
      </div>
      <p className="asset-report__foot">{rows.length.toLocaleString()} rows · Export files contain the complete result.</p>
    </section>
  )
}

import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Calendar, Info, RefreshCw } from 'lucide-react'
import type { MatchedRow, MatchResult, RowStatus } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, StatusBadge } from '@renderer/components/primitives'
import { useSession } from '@renderer/state/session'
import { reportingMonth, subjectFor } from '@shared/thai'
import './MatchingScreen.css'

/**
 * Step 3 — what the folder held, and who it belongs to.
 *
 * Every employee appears here whatever happened to them. A person who quietly
 * fell out of the run is a person who does not get their report, so nothing is
 * hidden behind a filter by default.
 */

type Filter = 'ALL' | RowStatus

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'READY', label: 'Ready' },
  { id: 'MISSING_PDF', label: 'Missing PDF' },
  { id: 'DUPLICATE_PDF', label: 'Duplicate' },
  { id: 'NAME_MISMATCH', label: 'Name mismatch' },
  { id: 'INVALID_PDF_FILENAME', label: 'Bad file name' }
]

export function MatchingScreen(): React.JSX.Element {
  const result = useSession((s) => s.matchResult)
  const folder = useSession((s) => s.pdfFolder)
  const busy = useSession((s) => s.busy)
  const error = useSession((s) => s.error)
  const runMatch = useSession((s) => s.runMatch)
  const goTo = useSession((s) => s.goTo)
  const dismissError = useSession((s) => s.dismissError)

  const [filter, setFilter] = useState<Filter>('ALL')

  const rows = useMemo(
    () =>
      result ? result.rows.filter((r) => filter === 'ALL' || r.status === filter) : [],
    [result, filter]
  )

  // Step 3 is reachable from the rail as soon as both sources exist, so this
  // screen has to stand on its own before the scan has run.
  if (!result) {
    return (
      <AppShell title="Matching Results">
        {error ? (
          <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
        ) : null}
        <div className="mt__empty">
          <span className="mt__empty-mark">
            <RefreshCw size={26} strokeWidth={1.4} aria-hidden />
          </span>
          <h2 className="mt__empty-title">Nothing has been matched yet</h2>
          <p className="mt__empty-body">
            Scanning reads the file names in the attendance folder and pairs each one with an
            employee. No file is opened, renamed or changed.
          </p>
          <Button
            variant="primary"
            icon={<RefreshCw size={15} strokeWidth={1.9} aria-hidden />}
            onClick={runMatch}
            disabled={busy !== null}
          >
            {busy === 'match' ? 'Scanning…' : 'Validate & Match'}
          </Button>
        </div>
      </AppShell>
    )
  }

  const ready = result.counts.READY
  const excluded = result.rows.length - ready

  return (
    <AppShell
      title="Matching Results"
      subtitle={`${result.rows.length} employees · ${result.totalPdfs} PDF files · matched by employee ID`}
      actions={
        <Button
          size="sm"
          icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden />}
          onClick={runMatch}
          disabled={busy !== null}
        >
          {busy === 'match' ? 'Scanning…' : 'Re-scan folder'}
        </Button>
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <PeriodBanner result={result} />

      <div className="mt__filters">
        {FILTERS.map(({ id, label }) => {
          const count = id === 'ALL' ? result.rows.length : result.counts[id]
          if (id !== 'ALL' && count === 0) return null
          return (
            <button
              key={id}
              type="button"
              className={`mt__filter ${filter === id ? 'mt__filter--on' : ''}`}
              onClick={() => setFilter(id)}
            >
              {label} <span className="mono mt__filter-count">{count}</span>
            </button>
          )
        })}
      </div>

      <div className="mt__card">
        <div className="mt__scroll">
          <table className="mt__table">
            <thead>
              <tr>
                <th className="mt__c-emp">Employee</th>
                <th className="mt__c-mail">Email</th>
                <th className="mt__c-pdf">Attendance PDF</th>
                <th className="mt__c-status">Status</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Row key={row.employee.sourceRow} row={row} />
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt__foot">
          <span className="hint">
            Showing {rows.length} of {result.rows.length}
          </span>
          <span className="hint">
            Only <strong className="mt__ok">READY</strong> employees can be sent.
          </span>
        </div>
      </div>

      {result.orphans.length > 0 || result.unparsed.length > 0 ? (
        <Leftovers result={result} folder={folder?.path ?? ''} />
      ) : null}

      <div className="mt__footer">
        <span className="hint">
          {excluded === 0
            ? 'Every employee has a verified PDF.'
            : `${excluded} ${excluded === 1 ? 'employee is' : 'employees are'} excluded and will not receive an email.`}
        </span>
        <Button
          variant="primary"
          iconTrailing
          icon={<ArrowRight size={15} strokeWidth={2.2} aria-hidden />}
          disabled={ready === 0}
          onClick={() => goTo('review')}
        >
          Continue to Review
        </Button>
      </div>
    </AppShell>
  )
}

function Row({ row }: { row: MatchedRow }): React.JSX.Element {
  const tone =
    row.status === 'READY' ? '' : row.status === 'FAILED' ? 'mt__r--bad' : 'mt__r--warn'

  return (
    <tr className={tone}>
      <td>
        <div className="mt__name">{row.employee.fullName}</div>
        <div className="mono mt__sub">{row.employee.employeeId}</div>
      </td>
      <td className="mono mt__sub selectable">{row.employee.email}</td>
      <td className="mono mt__file">
        {row.pdf ? (
          row.pdf.fileName
        ) : row.candidates.length > 0 ? (
          row.candidates.map((c) => (
            <div key={c.fileName} className="truncate">
              {c.fileName}
            </div>
          ))
        ) : (
          <span className="mt__none">no file matched</span>
        )}
      </td>
      <td>
        <StatusBadge status={row.status} />
      </td>
      <td className="mt__reason">{row.reason || <span className="mt__none">—</span>}</td>
    </tr>
  )
}

function PeriodBanner({ result }: { result: MatchResult }): React.JSX.Element | null {
  if (result.mixedPeriods.length > 1) {
    return (
      <div className="mt__banner mt__banner--warn">
        <AlertTriangle size={17} strokeWidth={1.9} aria-hidden />
        <div>
          <div className="mt__banner-title">
            This folder holds {result.mixedPeriods.length} different attendance periods
          </div>
          <div className="mono mt__banner-body">
            {result.mixedPeriods.map((p) => `${p.start} → ${p.end}`).join('   ·   ')}
          </div>
          <div className="mt__banner-body">
            Each email names the month it covers, so a mixed folder would send some people the
            wrong month. Separate them into one folder per period before sending.
          </div>
        </div>
      </div>
    )
  }

  if (!result.period) return null

  const reporting = reportingMonth(result.period)

  return (
    <div className="mt__period">
      <span className="mt__period-mark">
        <Calendar size={19} strokeWidth={1.8} aria-hidden />
      </span>
      <div className="mt__period-block">
        <span className="label">Attendance period</span>
        <span className="mono mt__period-range">
          {result.period.start} → {result.period.end}
        </span>
      </div>
      <div className="mt__period-rule" />
      <div className="mt__period-block mt__period-block--grow">
        <span className="label">Subject that will be sent</span>
        <span className="thai mt__period-subject">{subjectFor(result.period)}</span>
        <span className="hint">
          The month comes from the period in the file name — never typed in by hand.
        </span>
      </div>
      <div className="mt__period-block">
        <span className="label">Reported as</span>
        <span className="thai mt__period-month">{reporting.label}</span>
      </div>
    </div>
  )
}

function Leftovers({
  result,
  folder
}: {
  result: MatchResult
  folder: string
}): React.JSX.Element {
  const orphanCount = result.orphans.length
  const unparsedCount = result.unparsed.length

  return (
    <div className="mt__banner mt__banner--info">
      <Info size={16} strokeWidth={1.8} aria-hidden />
      <div>
        <div className="mt__banner-title">
          {orphanCount > 0
            ? `${orphanCount} PDF ${orphanCount === 1 ? 'file belongs' : 'files belong'} to nobody on this list`
            : ''}
          {orphanCount > 0 && unparsedCount > 0 ? ' · ' : ''}
          {unparsedCount > 0
            ? `${unparsedCount} file ${unparsedCount === 1 ? 'name' : 'names'} could not be read`
            : ''}
        </div>
        <div className="mono mt__banner-body">
          {[...result.orphans.map((o) => o.fileName), ...result.unparsed.map((u) => u.fileName)]
            .slice(0, 4)
            .join('   ·   ')}
          {orphanCount + unparsedCount > 4 ? `   · …and ${orphanCount + unparsedCount - 4} more` : ''}
        </div>
        {folder ? <div className="hint mono">{folder}</div> : null}
      </div>
    </div>
  )
}

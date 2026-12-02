import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, Copy, FileMinus, Info, RefreshCw, UserX } from 'lucide-react'
import { employeeKey } from '@shared/types'
import type { DocumentRow, DocumentRowStatus, MatchConfidence } from '@shared/documents'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, StatCard } from '@renderer/components/primitives'
import { useDocuments } from '@renderer/state/documents'
import './documents.css'

/**
 * Step 3 — what the matcher concluded, and why.
 *
 * The reason column is the point of this screen. Every row that is not READY
 * carries a sentence saying what to do about it, and for the ambiguous ones
 * that sentence names the other person the file could have belonged to.
 */

const STATUS: Record<
  DocumentRowStatus,
  { text: string; tone: 'ok' | 'warn' | 'danger' | 'info'; Icon: typeof CheckCircle2 }
> = {
  READY: { text: 'READY', tone: 'ok', Icon: CheckCircle2 },
  MISSING_FILE: { text: 'NO FILE', tone: 'warn', Icon: FileMinus },
  DUPLICATE_FILE: { text: 'TWO FILES', tone: 'danger', Icon: Copy },
  AMBIGUOUS_FILE: { text: 'TWO PEOPLE', tone: 'danger', Icon: UserX },
  SENT: { text: 'SENT', tone: 'ok', Icon: CheckCircle2 },
  FAILED: { text: 'FAILED', tone: 'danger', Icon: AlertTriangle }
}

/** What the operator is told about how a match was reached. */
const CONFIDENCE: Record<MatchConfidence, string> = {
  full: 'full name',
  id: 'ID + name',
  partial: 'one name only'
}

type Filter = 'all' | DocumentRowStatus

export function DocMatchingScreen(): React.JSX.Element {
  const matchResult = useDocuments((s) => s.matchResult)
  const folder = useDocuments((s) => s.folder)
  const busy = useDocuments((s) => s.busy)
  const error = useDocuments((s) => s.error)
  const runMatch = useDocuments((s) => s.runMatch)
  const goTo = useDocuments((s) => s.goTo)
  const dismissError = useDocuments((s) => s.dismissError)

  const [filter, setFilter] = useState<Filter>('all')

  const rows = useMemo(() => {
    if (!matchResult) return []
    return filter === 'all'
      ? matchResult.rows
      : matchResult.rows.filter((row) => row.status === filter)
  }, [matchResult, filter])

  if (!matchResult) {
    return (
      <AppShell title="Matching">
        <p className="hint">Nothing has been matched yet.</p>
      </AppShell>
    )
  }

  const ready = matchResult.counts.READY
  const weak = matchResult.rows.filter(
    (row) => row.status === 'READY' && row.confidence === 'partial'
  ).length

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: matchResult.rows.length },
    { id: 'READY', label: 'Ready', count: ready },
    { id: 'MISSING_FILE', label: 'No file', count: matchResult.counts.MISSING_FILE },
    { id: 'AMBIGUOUS_FILE', label: 'Two people', count: matchResult.counts.AMBIGUOUS_FILE },
    { id: 'DUPLICATE_FILE', label: 'Two files', count: matchResult.counts.DUPLICATE_FILE }
  ]

  return (
    <AppShell
      title="Matching Results"
      subtitle={`${matchResult.rows.length} people · ${matchResult.totalFiles} files · matched by name`}
      actions={
        <Button
          variant="secondary"
          size="sm"
          icon={<RefreshCw size={14} strokeWidth={1.9} aria-hidden />}
          disabled={busy !== null}
          onClick={runMatch}
        >
          Re-scan folder
        </Button>
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="dm__stats">
        <StatCard label="Will be sent" value={ready} tone={ready > 0 ? 'accent' : 'neutral'} />
        <StatCard
          label="No file matched"
          value={matchResult.counts.MISSING_FILE}
          tone={matchResult.counts.MISSING_FILE > 0 ? 'warn' : 'neutral'}
        />
        <StatCard
          label="Refused as unclear"
          value={matchResult.counts.AMBIGUOUS_FILE + matchResult.counts.DUPLICATE_FILE}
          tone={
            matchResult.counts.AMBIGUOUS_FILE + matchResult.counts.DUPLICATE_FILE > 0
              ? 'danger'
              : 'neutral'
          }
        />
        <StatCard label="Files left over" value={matchResult.unmatched.length} />
      </div>

      {weak > 0 ? (
        <p className="dm__weak">
          <Info size={14} strokeWidth={2} aria-hidden />
          {weak === 1 ? '1 match rests' : `${weak} matches rest`} on a single name — marked{' '}
          <span className="dm__conf dm__conf--partial">one name only</span> below. Nobody else
          fits those files, but they are worth a look.
        </p>
      ) : null}

      <div className="dm__filters">
        {filters.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={['chip', filter === entry.id ? 'chip--on' : ''].filter(Boolean).join(' ')}
            onClick={() => setFilter(entry.id)}
            disabled={entry.count === 0 && entry.id !== 'all'}
          >
            {entry.label} <span className="mono">{entry.count}</span>
          </button>
        ))}
      </div>

      <div className="dm__table-wrap">
        <table className="dm__table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Email</th>
              <th>Document</th>
              <th>Status</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Row key={employeeKey(row.employee)} row={row} />
            ))}
          </tbody>
        </table>
      </div>

      {matchResult.unmatched.length > 0 ? (
        <div className="dm__leftover">
          <Info size={15} strokeWidth={1.9} aria-hidden />
          <div>
            <p className="dm__leftover-title">
              {matchResult.unmatched.length}{' '}
              {matchResult.unmatched.length === 1 ? 'file is' : 'files are'} not going to anybody
            </p>
            <p className="mono dm__leftover-names">
              {matchResult.unmatched
                .slice(0, 4)
                .map((f) => f.fileName)
                .join(' · ')}
              {matchResult.unmatched.length > 4
                ? ` · …and ${matchResult.unmatched.length - 4} more`
                : ''}
            </p>
            <p className="mono dm__leftover-path">{folder?.path}</p>
          </div>
        </div>
      ) : null}

      <div className="grow" />

      <div className="sources__footer">
        <p className="hint sources__note">
          {matchResult.rows.length - ready === 0
            ? 'Everybody has exactly one file.'
            : `${matchResult.rows.length - ready} ${
                matchResult.rows.length - ready === 1 ? 'person is' : 'people are'
              } excluded and will not receive an email.`}
        </p>
        <Button
          variant="primary"
          attention
          attentionMessage="Check the information, then click here"
          disabled={ready === 0}
          icon={<ArrowRight size={15} strokeWidth={1.9} aria-hidden />}
          iconTrailing
          onClick={() => goTo('review')}
        >
          Continue to Message
        </Button>
      </div>
    </AppShell>
  )
}

function Row({ row }: { row: DocumentRow }): React.JSX.Element {
  const { text, tone, Icon } = STATUS[row.status]

  return (
    <tr>
      <td>
        <span className="dm__name">{row.employee.fullName}</span>
        {/* A list without an ID column leaves this empty; showing the row
            number keeps the line from collapsing and is what the operator
            would look for in the spreadsheet anyway. */}
        <span className="mono dm__id">
          {row.employee.employeeId || `Row ${row.employee.sourceRow}`}
        </span>
      </td>
      <td className="mono truncate">{row.employee.email}</td>
      <td className="mono truncate">
        {row.file ? (
          <>
            {row.file.fileName}
            {row.confidence ? (
              <span className={`dm__conf dm__conf--${row.confidence}`}>
                {CONFIDENCE[row.confidence]}
              </span>
            ) : null}
          </>
        ) : (
          <span className="dm__none">no file matched</span>
        )}
      </td>
      <td>
        <span className={`badge badge--${tone}`}>
          <Icon size={12} strokeWidth={2.2} aria-hidden />
          {text}
        </span>
      </td>
      <td className="dm__reason">{row.reason || '—'}</td>
    </tr>
  )
}

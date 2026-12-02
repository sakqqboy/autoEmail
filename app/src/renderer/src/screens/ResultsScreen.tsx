import { useCanOperate } from '@renderer/state/programAccess'
import { useState } from 'react'
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Lock,
  Send,
  XCircle
} from 'lucide-react'
import { employeeKey } from '@shared/types'
import type { MatchedRow, RunRowState } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, StatusBadge } from '@renderer/components/primitives'
import { useSession } from '@renderer/state/session'
import './ResultsScreen.css'

/**
 * Step 6 — what happened, and what to do about what did not.
 *
 * Failed emails are sent one at a time, on an explicit click, and only after
 * the operator has had a chance to fix whatever caused the failure. There is
 * deliberately no "retry all": a run of failures usually has one cause, and
 * hammering the server again rarely fixes it.
 */
export function ResultsScreen(): React.JSX.Element {
  const match = useSession((s) => s.matchResult)
  const runRows = useSession((s) => s.runRows)
  const summary = useSession((s) => s.runSummary)
  const runUnsaved = useSession((s) => s.runUnsaved)
  const error = useSession((s) => s.error)
  const sendOneAgain = useSession((s) => s.sendOneAgain)
  const saveReport = useSession((s) => s.saveReport)
  const dismissError = useSession((s) => s.dismissError)

  const [showAll, setShowAll] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedTo, setSavedTo] = useState<string | null>(null)

  // Reachable only after a run, but a fresh session with a stale screen id
  // should still render something rather than throwing.
  if (!match) {
    return (
      <AppShell title="Results">
        <div className="rs__none">There are no results to show yet.</div>
      </AppShell>
    )
  }

  const states = Object.entries(runRows)
  const sent = states.filter(([, s]) => s.status === 'sent').length
  const failedIds = states.filter(([, s]) => s.status === 'failed').map(([id]) => id)
  const neverEligible = match.rows.length - Object.keys(runRows).length

  const byId = new Map(match.rows.map((row) => [employeeKey(row.employee), row]))

  const onSave = async (): Promise<void> => {
    setSaving(true)
    const path = await saveReport()
    setSaving(false)
    if (path) setSavedTo(path)
  }

  return (
    <AppShell
      title="Results"
      subtitle={
        summary ? (
          <span className="mono">
            {new Date(summary.startedAt).toLocaleString()}
            {summary.stopped ? ' · stopped early' : ''}
          </span>
        ) : undefined
      }
      actions={
        <Button
          size="sm"
          variant={runUnsaved ? 'primary' : 'secondary'}
          icon={<Download size={14} strokeWidth={1.9} aria-hidden />}
          onClick={onSave}
          disabled={saving}
        >
          {saving ? 'Saving…' : 'Save Report'}
        </Button>
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="rs__headline">
        <span className={`rs__mark ${failedIds.length > 0 ? 'rs__mark--warn' : ''}`}>
          {failedIds.length > 0 ? (
            <XCircle size={24} strokeWidth={2} aria-hidden />
          ) : (
            <CheckCircle2 size={24} strokeWidth={2.1} aria-hidden />
          )}
        </span>
        <div className="rs__headline-text">
          <span className="rs__title">
            {summary?.stopped ? 'Sending stopped' : 'Sending completed'}
          </span>
          <span className="rs__sub">
            {sent} {sent === 1 ? 'email was' : 'emails were'} sent successfully
            {failedIds.length > 0
              ? `. ${failedIds.length} failed and ${failedIds.length === 1 ? 'is' : 'are'} listed below`
              : ''}
            {neverEligible > 0
              ? `. ${neverEligible} ${neverEligible === 1 ? 'employee was' : 'employees were'} never eligible to be sent`
              : ''}
            .
          </span>
        </div>
      </div>

      <div className="rs__stats">
        <Stat label="Total Employees" value={match.rows.length} />
        <Stat label="Matched PDFs" value={match.rows.filter((r) => r.pdf).length} />
        <Stat label="Successfully Sent" value={sent} tone="ok" />
        <Stat label="Failed" value={failedIds.length} tone="bad" />
        <Stat label="Never Sent" value={neverEligible} tone="warn" />
      </div>

      {savedTo ? (
        <div className="rs__saved">
          <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
          <div className="rs__saved-text">
            <span className="rs__saved-title">Report saved</span>
            <span className="mono rs__saved-path">{savedTo}</span>
          </div>
          <button
            type="button"
            className="rs__reveal"
            onClick={() => void window.api.revealInFolder(savedTo)}
          >
            <FolderOpen size={13} strokeWidth={1.9} aria-hidden />
            Show in folder
          </button>
        </div>
      ) : null}

      <div className="rs__card">
        <div className="rs__card-head">
          <span className="rs__card-title">
            {showAll ? 'All employees' : 'Failed emails'}
          </span>
          <span className="hint rs__card-note">
            {showAll
              ? 'Everyone on the list, whatever happened to them.'
              : 'Fix the cause, then send each one individually. There is no bulk retry.'}
          </span>
          <button type="button" className="rs__toggle" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show failed only' : `View all ${match.rows.length} results`}
          </button>
        </div>

        <div className="rs__scroll">
          <table className="rs__table">
            <thead>
              <tr>
                <th className="rs__c-emp">Employee</th>
                <th className="rs__c-mail">Email</th>
                <th>{showAll ? 'Outcome' : 'Why it failed'}</th>
                <th className="rs__c-act">Action</th>
              </tr>
            </thead>
            <tbody>
              {(showAll
                ? match.rows.map((r) => employeeKey(r.employee))
                : failedIds
              ).map((employeeId) => (
                <ResultRow
                  key={employeeId}
                  row={byId.get(employeeId)}
                  employeeId={employeeId}
                  state={runRows[employeeId]}
                  showAll={showAll}
                  onSend={() => void sendOneAgain(employeeId)}
                />
              ))}
              {!showAll && failedIds.length === 0 ? (
                <tr>
                  <td colSpan={4} className="rs__none">
                    Nothing failed. Every eligible employee received their report.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rs__footer">
        <span className="hint">
          {runUnsaved
            ? 'Nothing is saved automatically. Save the report if you need a record of this run — it is the only one there will be.'
            : 'A report of this run has been saved.'}
        </span>
        <Button
          variant="gold"
          attention={runUnsaved}
          attentionMessage="Check the information, then click here"
          icon={<Download size={15} strokeWidth={1.9} aria-hidden />}
          onClick={onSave}
          disabled={saving}
        >
          {saving ? 'Saving…' : 'Save Report'}
        </Button>
      </div>
    </AppShell>
  )
}

function Stat({
  label,
  value,
  tone = 'plain'
}: {
  label: string
  value: number
  tone?: 'plain' | 'ok' | 'bad' | 'warn'
}): React.JSX.Element {
  return (
    <div className={`rs__stat rs__stat--${tone}`}>
      <span className="label">{label}</span>
      <span className="mono rs__stat-value">{value}</span>
    </div>
  )
}

function ResultRow({
  row,
  employeeId,
  state,
  showAll,
  onSend
}: {
  row: MatchedRow | undefined
  employeeId: string
  state: RunRowState | undefined
  showAll: boolean
  onSend: () => void
}): React.JSX.Element {
  const canOperate = useCanOperate('attendance-mail-sender')
  const status = state?.status
  const sent = status === 'sent'
  const sending = status === 'sending'
  const failed = status === 'failed'

  return (
    <tr className={failed ? 'rs__r--bad' : sent ? '' : 'rs__r--muted'}>
      <td>
        <div className="rs__name">{row?.employee.fullName ?? employeeId}</div>
        <div className="mono rs__id">{employeeId}</div>
      </td>
      <td className="mono rs__mail selectable">{row?.employee.email ?? ''}</td>
      <td className="rs__why">
        {failed ? (
          <>
            <div>{state?.message}</div>
            {state?.detail ? (
              <details className="rs__details">
                <summary>Technical details</summary>
                <code className="mono selectable">{state.detail}</code>
              </details>
            ) : null}
          </>
        ) : sent ? (
          <span className="rs__ok">
            <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden />
            Sent{state?.at ? ` at ${new Date(state.at).toLocaleTimeString([], { hour12: false })}` : ''}
          </span>
        ) : showAll && row ? (
          <span className="rs__reason">
            <StatusBadge status={row.status} />
            {row.reason ? <span className="rs__reason-text">{row.reason}</span> : null}
          </span>
        ) : (
          <span className="rs__reason-text">Not attempted.</span>
        )}
      </td>
      <td className="rs__act">
        {sent ? (
          // Disabled rather than hidden: the operator can see that it was sent
          // and that sending it again is deliberately not possible.
          <button type="button" className="rs__btn rs__btn--done" disabled>
            <Lock size={13} strokeWidth={1.9} aria-hidden />
            Sent
          </button>
        ) : failed || sending ? (
          <button type="button" className="rs__btn" onClick={onSend} disabled={!canOperate || sending}>
            {sending ? (
              <Loader2 size={13} strokeWidth={1.9} className="spin" aria-hidden />
            ) : (
              <Send size={13} strokeWidth={1.9} aria-hidden />
            )}
            {sending ? 'Sending' : 'Send'}
          </button>
        ) : (
          <span className="rs__dash">—</span>
        )}
      </td>
    </tr>
  )
}

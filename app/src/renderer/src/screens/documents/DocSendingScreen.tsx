import { employeeKey } from '@shared/types'
import { CheckCircle2, Loader2, Square, XCircle } from 'lucide-react'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, ProgressBar, StatCard } from '@renderer/components/primitives'
import { useDocuments } from '@renderer/state/documents'
import './documents.css'

/**
 * Step 5 — the run, as it happens.
 *
 * The loop is in the main process; this only shows what it reports. Stopping
 * asks it to stop after the message in flight, which is why the button says
 * so rather than "Cancel".
 */
export function DocSendingScreen(): React.JSX.Element {
  const matchResult = useDocuments((s) => s.matchResult)
  const runRows = useDocuments((s) => s.runRows)
  const runCurrent = useDocuments((s) => s.runCurrent)
  const runActive = useDocuments((s) => s.runActive)
  const runStopping = useDocuments((s) => s.runStopping)
  const stopRun = useDocuments((s) => s.stopRun)
  const error = useDocuments((s) => s.error)
  const dismissError = useDocuments((s) => s.dismissError)

  const states = Object.values(runRows)
  const total = states.length
  const sent = states.filter((s) => s.status === 'sent').length
  const failed = states.filter((s) => s.status === 'failed').length
  const remaining = total - sent - failed

  const current = runCurrent
    ? matchResult?.rows.find((row) => employeeKey(row.employee) === runCurrent.employeeKey)
    : undefined

  // Most recent first: a run of seventy scrolls, and the newest line is the
  // one being looked for.
  const log = Object.entries(runRows)
    .filter(([, state]) => state.status === 'sent' || state.status === 'failed')
    .sort(([, a], [, b]) => (b.at ?? '').localeCompare(a.at ?? ''))

  return (
    <AppShell
      title="Sending documents"
      subtitle="One email at a time"
      actions={
        runActive ? (
          <Button
            variant="danger"
            size="sm"
            icon={<Square size={13} strokeWidth={2.2} aria-hidden />}
            disabled={runStopping}
            onClick={stopRun}
          >
            {runStopping ? 'Stopping after this one…' : 'Stop after this email'}
          </Button>
        ) : undefined
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="card sd__now">
        <span className="sd__now-mark">
          <Loader2 size={20} strokeWidth={2} className={runActive ? 'spin' : ''} aria-hidden />
        </span>
        <div className="sd__now-text">
          <span className="label sd__now-label">
            {runActive ? 'Now sending' : 'Run finished'}
          </span>
          <span className="sd__name">{current?.employee.fullName ?? '—'}</span>
          <span className="mono sd__now-detail">
            {current
              ? [current.employee.employeeId, current.employee.email]
                  .filter(Boolean)
                  .join(' · ')
              : ''}
          </span>
          <span className="mono sd__now-file">{current?.file?.fileName ?? ''}</span>
        </div>
        <div className="sd__count-block">
          <span className="mono sd__count">
            {sent + failed} <span className="sd__count-of">/ {total}</span>
          </span>
          <span className="hint">{remaining} remaining</span>
        </div>
      </div>

      <ProgressBar value={sent + failed} max={total} tone="navy" />

      <div className="dm__stats">
        <StatCard label="Sent" value={sent} tone="ok" icon={<CheckCircle2 size={18} />} />
        <StatCard
          label="Failed"
          value={failed}
          tone={failed > 0 ? 'danger' : 'neutral'}
          icon={<XCircle size={18} />}
        />
        <StatCard label="Remaining" value={remaining} />
      </div>

      <div className="card sd__log">
        <div className="dr__list-head">
          <span className="dr__list-title">Activity</span>
          <span className="hint">Most recent first</span>
        </div>
        <div className="sd__log-body">
          {log.map(([key, state]) => {
            const row = matchResult?.rows.find((r) => employeeKey(r.employee) === key)
            return (
              <div key={key} className="sd__line">
                <span className="mono sd__line-at">
                  {state.at ? new Date(state.at).toLocaleTimeString() : ''}
                </span>
                <span className="sd__line-name truncate">{row?.employee.fullName}</span>
                <span className="mono truncate sd__line-email">{row?.employee.email}</span>
                <span
                  className={`sd__line-outcome sd__line-outcome--${
                    state.status === 'sent' ? 'ok' : 'bad'
                  }`}
                >
                  {state.status === 'sent' ? (
                    <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden />
                  ) : (
                    <XCircle size={13} strokeWidth={2.2} aria-hidden />
                  )}
                  {state.status === 'sent' ? 'Sent' : 'Failed'}
                </span>
              </div>
            )
          })}
        </div>
        <p className="hint sd__log-note">
          A failed email does not stop the run — it is collected for you to send by hand
          afterwards.
        </p>
      </div>
    </AppShell>
  )
}

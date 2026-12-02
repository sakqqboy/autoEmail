import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useMemo } from 'react'
import { Check, Loader2, MailCheck, Send, ShieldCheck, Square, XCircle } from 'lucide-react'
import { employeeKey } from '@shared/types'
import type { MatchedRow, RunRowState } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, ProgressBar } from '@renderer/components/primitives'
import { useSession } from '@renderer/state/session'
import './SendingScreen.css'

/**
 * Step 5 — the run, while it is happening.
 *
 * The interface here is a spectator. It shows what the main process reports
 * and asks it to stop; it never paces the sending, so nothing on this screen
 * can put two messages in flight.
 */
export function SendingScreen(): React.JSX.Element {
  const canOperate = useCanOperate('attendance-mail-sender')
  const matchResult = useSession((s) => s.matchResult)
  const runRows = useSession((s) => s.runRows)
  const runActive = useSession((s) => s.runActive)
  const runStopping = useSession((s) => s.runStopping)
  const runCurrent = useSession((s) => s.runCurrent)
  const error = useSession((s) => s.error)
  const stopRun = useSession((s) => s.stopRun)
  const startRun = useSession((s) => s.startRun)
  const loadSenderProfiles = useSession((s) => s.loadSenderProfiles)
  const senderProfileId = useSession((s) => s.senderProfileId)
  const dismissError = useSession((s) => s.dismissError)

  useEffect(() => { void loadSenderProfiles() }, [loadSenderProfiles])

  const rows = useMemo(
    () => (matchResult ? matchResult.rows.filter((r) => r.status === 'READY') : []),
    [matchResult]
  )

  const byId = useMemo(() => {
    const map = new Map<string, MatchedRow>()
    for (const row of rows) map.set(employeeKey(row.employee), row)
    return map
  }, [rows])

  const states = Object.entries(runRows)
  const sent = states.filter(([, s]) => s.status === 'sent').length
  const failed = states.filter(([, s]) => s.status === 'failed').length
  const total = states.length || rows.length
  const done = sent + failed
  const remaining = Math.max(0, total - done)

  const current = runCurrent ? byId.get(runCurrent.employeeKey) : null

  /** Most recent first, so the newest line is always at the top. */
  const activity = useMemo(
    () =>
      states
        .filter(([, s]) => s.status !== 'waiting')
        .sort((a, b) => (b[1].at ?? '').localeCompare(a[1].at ?? ''))
        .slice(0, 12),
    [states]
  )

  if (!runActive && states.length === 0) {
    return (
      <AppShell title="Send All Emails" subtitle="Step 5 · Final confirmation">
        {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} /> : null}
        <section className="sd__launch">
          <span className="sd__launch-icon"><MailCheck size={40} strokeWidth={1.35} /></span>
          <span className="label">READY FOR DELIVERY</span>
          <h2>{rows.length} personalised emails are ready</h2>
          <p>Each employee will receive one email with only their own generated attendance PDF attached.</p>
          <div className="sd__launch-rule"><ShieldCheck size={16} /><span>Duplicate detection remains active for this session</span></div>
          <Button variant="gold" attention attentionMessage="Check the information, then click here" icon={<Send size={17} />} disabled={!canOperate || !rows.length || !senderProfileId}
            onClick={() => void startRun()}>
            Send All {rows.length} Emails
          </Button>
          <small>Emails are sent one at a time. You can stop after the current message.</small>
        </section>
      </AppShell>
    )
  }

  return (
    <AppShell
      title="Sending attendance reports"
      subtitle="One email at a time"
      actions={
        runActive ? (
          <Button
            size="sm"
            variant="danger"
            icon={<Square size={13} strokeWidth={2} aria-hidden />}
            onClick={stopRun}
            disabled={runStopping}
          >
            {runStopping ? 'Stopping after this email…' : 'Stop after this email'}
          </Button>
        ) : null
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="sd__current">
        <div className="sd__current-left">
          <span className="sd__mark">
            {runActive ? (
              <Loader2 size={22} strokeWidth={1.9} className="spin" aria-hidden />
            ) : (
              <Send size={22} strokeWidth={1.9} aria-hidden />
            )}
          </span>
          <div className="sd__current-text">
            <span className="label sd__now">{runActive ? 'Now sending' : 'Run finished'}</span>
            <span className="sd__name">
              {current ? current.employee.fullName : runActive ? 'Preparing…' : '—'}
            </span>
            <span className="mono sd__meta">
              {current
                ? `${current.employee.employeeId} · ${current.employee.email}`
                : 'nothing on the wire'}
            </span>
            {current?.pdf ? (
              <span className="mono sd__file truncate">{current.pdf.fileName}</span>
            ) : null}
          </div>
        </div>

        <div className="sd__counter">
          <span className="mono sd__count">
            {done}
            <span className="sd__count-of"> / {total}</span>
          </span>
          <span className="sd__remaining">
            {remaining} remaining
            {runStopping ? ' · stopping after this one' : ''}
          </span>
        </div>
      </div>

      <div className="sd__bar">
        <ProgressBar value={done} max={total} tone="navy" />
      </div>

      <div className="sd__tallies">
        <Tally label="Sent" value={sent} tone="ok" icon={<Check size={19} strokeWidth={2} />} />
        <Tally
          label="Failed"
          value={failed}
          tone="bad"
          icon={<XCircle size={19} strokeWidth={1.8} />}
        />
        <Tally label="Remaining" value={remaining} tone="plain" />
      </div>

      <div className="sd__card">
        <div className="sd__card-head">
          <span className="sd__card-title">Activity</span>
          <span className="hint">Most recent first</span>
        </div>
        <div className="sd__log">
          {activity.length === 0 ? (
            <div className="sd__empty">Nothing has been sent yet.</div>
          ) : (
            activity.map(([employeeId, state]) => (
              <LogLine
                key={employeeId}
                row={byId.get(employeeId)}
                employeeId={employeeId}
                state={state}
              />
            ))
          )}
        </div>
        <div className="sd__card-foot">
          <span className="hint">
            A failed email does not stop the run — it is collected for you to send by hand
            afterwards.
          </span>
        </div>
      </div>
    </AppShell>
  )
}

function Tally({
  label,
  value,
  tone,
  icon
}: {
  label: string
  value: number
  tone: 'ok' | 'bad' | 'plain'
  icon?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={`sd__tally sd__tally--${tone}`}>
      <div className="sd__tally-text">
        <span className="label">{label}</span>
        <span className="mono sd__tally-value">{value}</span>
      </div>
      {icon ? <span className="sd__tally-icon">{icon}</span> : null}
    </div>
  )
}

function LogLine({
  row,
  employeeId,
  state
}: {
  row: MatchedRow | undefined
  employeeId: string
  state: RunRowState
}): React.JSX.Element {
  const time = state.at ? new Date(state.at).toLocaleTimeString([], { hour12: false }) : '—'

  return (
    <div className={`sd__line sd__line--${state.status}`}>
      <span className="mono sd__time">{time}</span>
      <span className="sd__line-name">{row?.employee.fullName ?? employeeId}</span>
      <span className={state.status === 'failed' ? 'sd__line-why' : 'mono sd__line-mail'}>
        {state.status === 'failed' ? state.message : (row?.employee.email ?? '')}
      </span>
      <span className={`sd__line-status sd__line-status--${state.status}`}>
        {state.status === 'sending' ? (
          <>
            <Loader2 size={13} strokeWidth={2} className="spin" aria-hidden />
            Sending
          </>
        ) : state.status === 'sent' ? (
          <>
            <Check size={13} strokeWidth={2.4} aria-hidden />
            Sent
          </>
        ) : (
          <>
            <XCircle size={13} strokeWidth={2} aria-hidden />
            Failed
          </>
        )}
      </span>
    </div>
  )
}

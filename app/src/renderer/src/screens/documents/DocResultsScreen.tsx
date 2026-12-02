import { useCanOperate } from '@renderer/state/programAccess'
import { employeeKey } from '@shared/types'
import { useState } from 'react'
import { CheckCircle2, Download, FolderOpen, Send, XCircle } from 'lucide-react'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, StatCard } from '@renderer/components/primitives'
import { useDocuments } from '@renderer/state/documents'
import './documents.css'

/**
 * Steps 6 and 7 — what happened, and the only record of it.
 *
 * Resending is one deliberate click per person. There is no "retry all", and a
 * row that has been sent cannot be sent again from here: the button says Sent
 * and does nothing, because the main process would refuse it anyway.
 */
export function DocResultsScreen(): React.JSX.Element {
  const canOperate = useCanOperate('document-mail-sender')
  const matchResult = useDocuments((s) => s.matchResult)
  const runRows = useDocuments((s) => s.runRows)
  const runSummary = useDocuments((s) => s.runSummary)
  const runUnsaved = useDocuments((s) => s.runUnsaved)
  const sendOneAgain = useDocuments((s) => s.sendOneAgain)
  const saveReport = useDocuments((s) => s.saveReport)
  const subject = useDocuments((s) => s.subject)
  const error = useDocuments((s) => s.error)
  const dismissError = useDocuments((s) => s.dismissError)

  const [savedTo, setSavedTo] = useState<string | null>(null)

  const states = Object.values(runRows)
  const sent = states.filter((s) => s.status === 'sent').length
  const failed = states.filter((s) => s.status === 'failed').length
  const neverEligible = (matchResult?.rows.length ?? 0) - states.length

  const failedRows =
    matchResult?.rows.filter((row) => runRows[employeeKey(row.employee)]?.status === 'failed') ?? []

  const save = async (): Promise<void> => {
    const path = await saveReport()
    if (path) setSavedTo(path)
  }

  return (
    <AppShell
      title="Results"
      subtitle={runSummary ? new Date(runSummary.finishedAt).toLocaleString() : undefined}
      actions={
        <Button
          variant="gold"
          size="sm"
          icon={<Download size={14} strokeWidth={1.9} aria-hidden />}
          onClick={() => void save()}
        >
          Save Report
        </Button>
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="card rs__summary">
        <span className={`rs__mark rs__mark--${failed > 0 ? 'warn' : 'ok'}`}>
          {failed > 0 ? (
            <XCircle size={22} strokeWidth={1.9} aria-hidden />
          ) : (
            <CheckCircle2 size={22} strokeWidth={1.9} aria-hidden />
          )}
        </span>
        <div>
          <h2 className="rs__title">
            {runSummary?.stopped ? 'Sending stopped' : 'Sending completed'}
          </h2>
          <p className="rs__body">
            {sent} {sent === 1 ? 'email was' : 'emails were'} sent successfully
            {failed > 0 ? `, ${failed} failed` : ''}
            {neverEligible > 0
              ? `. ${neverEligible} ${neverEligible === 1 ? 'person was' : 'people were'} never eligible to be sent`
              : ''}
            .
          </p>
          {subject.trim() ? <p className="rs__what thai">{subject}</p> : null}
        </div>
      </div>

      <div className="dm__stats">
        <StatCard label="Total people" value={matchResult?.rows.length ?? 0} />
        <StatCard label="Successfully sent" value={sent} tone="ok" />
        <StatCard label="Failed" value={failed} tone={failed > 0 ? 'danger' : 'neutral'} />
        <StatCard label="Never sent" value={neverEligible} tone="warn" />
      </div>

      <div className="card dr__list">
        <div className="dr__list-head">
          <span className="dr__list-title">Failed emails</span>
          <span className="hint">
            Fix the cause, then send each one individually. There is no bulk retry.
          </span>
        </div>
        <div className="dr__list-body">
          {failedRows.length === 0 ? (
            <p className="rs__none">Nothing failed. Every eligible person received their file.</p>
          ) : (
            failedRows.map((row) => {
              const state = runRows[employeeKey(row.employee)]
              return (
                <div key={employeeKey(row.employee)} className="rs__failed">
                  <span className="dr__row-name truncate">{row.employee.fullName}</span>
                  <span className="mono truncate dr__row-email">{row.employee.email}</span>
                  <span className="rs__why">{state?.message}</span>
                  <Button
                    variant="gold"
                    size="sm"
                    icon={<Send size={13} strokeWidth={2} aria-hidden />}
                    disabled={!canOperate} onClick={() => void sendOneAgain(employeeKey(row.employee))}
                  >
                    Send
                  </Button>
                </div>
              )
            })
          )}
        </div>
      </div>

      <div className="grow" />

      <div className="sources__footer">
        <p className="hint sources__note">
          {savedTo
            ? 'The report has been saved.'
            : runUnsaved
              ? 'Nothing is saved automatically. Save the report if you need a record of this run — it is the only one there will be.'
              : 'Nothing is saved automatically.'}
        </p>
        <div className="rs__save">
          {savedTo ? (
            <button
              type="button"
              className="linkish"
              onClick={() => void window.api.revealInFolder(savedTo)}
            >
              <FolderOpen size={12} strokeWidth={1.9} aria-hidden />
              Show in folder
            </button>
          ) : null}
          <Button
            variant="gold"
            attention
            attentionMessage="Check the information, then click here"
            icon={<Download size={15} strokeWidth={1.9} aria-hidden />}
            onClick={() => void save()}
          >
            Save Report
          </Button>
        </div>
      </div>
    </AppShell>
  )
}

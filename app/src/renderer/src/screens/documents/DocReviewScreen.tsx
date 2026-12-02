import { useCanOperate } from '@renderer/state/programAccess'
import { employeeKey } from '@shared/types'
import { useEffect } from 'react'
import { AlertTriangle, Loader2, Paperclip, Send, User } from 'lucide-react'
import { draftProblem, MAX_BODY_LENGTH, MAX_SUBJECT_LENGTH } from '@shared/documents'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner, StatCard } from '@renderer/components/primitives'
import { useDocuments } from '@renderer/state/documents'
import './documents.css'

/**
 * Step 4 — write the one sentence, then look at the real message.
 *
 * The sentence is the only thing typed in this tool, and it goes out
 * identically to everybody: it is both the subject line and the body's second
 * line. The greeting above it is the only part that differs per recipient,
 * which is why the preview is built for a real person — the first in the
 * sending order — and says whose copy it is.
 */
/**
 * The example in the empty message box.
 *
 * Two paragraphs, because the blank line between them is the one piece of
 * formatting this field has and it is worth demonstrating rather than only
 * describing underneath.
 */
const BODY_PLACEHOLDER = `ฝ่าย HR ขอนำส่งสลิปเงินเดือน ประจำเดือนสิงหาคม 2569

หากมีข้อสงสัย กรุณาติดต่อฝ่ายบุคคล`

export function DocReviewScreen(): React.JSX.Element {
  const canOperate = useCanOperate('document-mail-sender')
  const matchResult = useDocuments((s) => s.matchResult)
  const subject = useDocuments((s) => s.subject)
  const body = useDocuments((s) => s.body)
  const setSubject = useDocuments((s) => s.setSubject)
  const setBody = useDocuments((s) => s.setBody)
  const preview = useDocuments((s) => s.preview)
  const previewing = useDocuments((s) => s.previewing)
  const loadPreview = useDocuments((s) => s.loadPreview)
  const profiles = useDocuments((s) => s.senderProfiles)
  const profileId = useDocuments((s) => s.senderProfileId)
  const chooseSender = useDocuments((s) => s.chooseSender)
  const loadSenderProfiles = useDocuments((s) => s.loadSenderProfiles)
  const startRun = useDocuments((s) => s.startRun)
  const goTo = useDocuments((s) => s.goTo)
  const error = useDocuments((s) => s.error)
  const dismissError = useDocuments((s) => s.dismissError)

  useEffect(() => {
    void loadSenderProfiles()
  }, [loadSenderProfiles])

  // Rebuilt once the typing settles, so the preview is never of older words.
  useEffect(() => {
    if (draftProblem({ subject, body }) !== null) return
    const timer = setTimeout(() => void loadPreview(), 350)
    return () => clearTimeout(timer)
  }, [subject, body, profileId, loadPreview])

  const ready = matchResult?.rows.filter((row) => row.status === 'READY') ?? []
  const problem = draftProblem({ subject, body })
  const started = subject.length > 0 || body.length > 0

  return (
    <AppShell
      title="Message & Review"
      stepBack={{label:'matching',onClick:()=>goTo('match')}}
      subtitle="Nothing has been sent yet"
      actions={
        <div className="rv__sender">
          <User size={14} strokeWidth={1.8} aria-hidden />
          <span className="rv__sender-label">Sending as</span>
          <select
            className="rv__sender-select"
            value={profileId ?? ''}
            onChange={(event) => chooseSender(event.target.value)}
          >
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.displayName}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="dr__grid">
        <div className="dr__left">
          <div className="card dr__compose">
            <label className="label dr__label" htmlFor="doc-subject">
              Subject
            </label>
            <div className="dr__field">
              <input
                id="doc-subject"
                className="dr__input thai"
                value={subject}
                maxLength={MAX_SUBJECT_LENGTH}
                placeholder="สลิปเงินเดือน ประจำเดือนสิงหาคม 2569"
                onChange={(event) => setSubject(event.target.value)}
              />
            </div>

            <label className="label dr__label dr__label--second" htmlFor="doc-body">
              Message
            </label>
            <div className="dr__field">
              <textarea
                id="doc-body"
                className="dr__input dr__input--area thai"
                value={body}
                rows={5}
                maxLength={MAX_BODY_LENGTH}
                placeholder={BODY_PLACEHOLDER}
                onChange={(event) => setBody(event.target.value)}
              />
            </div>

            <p className="hint dr__hint">
              Both are sent exactly as written, to everybody. A blank line starts a new
              paragraph. Only the greeting above the message changes from one recipient to the
              next.
            </p>
            {problem && started ? (
              <p className="dr__problem">
                <AlertTriangle size={13} strokeWidth={2} aria-hidden />
                {problem}
              </p>
            ) : null}
          </div>

          <div className="dm__stats dr__stats">
            <StatCard label="Will be sent" value={ready.length} tone="accent" />
            <StatCard label="Attachments" value={ready.length} />
          </div>

          <div className="card dr__list">
            <div className="dr__list-head">
              <span className="dr__list-title">Recipients, in sending order</span>
              <span className="hint">One email at a time · never in parallel</span>
            </div>
            <div className="dr__list-body">
              {ready.map((row, index) => (
                <div key={employeeKey(row.employee)} className="dr__row">
                  <span className="mono dr__row-n">{index + 1}</span>
                  <span className="dr__row-name truncate">{row.employee.fullName}</span>
                  <span className="mono truncate dr__row-email">{row.employee.email}</span>
                  <span className="mono truncate dr__row-file">
                    <Paperclip size={11} strokeWidth={2} aria-hidden />
                    {row.file?.fileName}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card dr__preview">
          <div className="dr__preview-head">
            <span className="label">Email preview</span>
            <span className="hint truncate">
              {preview
                ? `${ready[0]?.employee.fullName ?? ''}'s copy · each greets its own recipient`
                : ''}
            </span>
          </div>

          {preview ? (
            <>
              <div className="rv__headers">
                <div className="rv__header-line">
                  <span className="label rv__header-key">From</span>
                  <span className="rv__header-val truncate">
                    {preview.senderName} · {preview.senderEmail}
                  </span>
                </div>
                <div className="rv__header-line">
                  <span className="label rv__header-key">Subject</span>
                  <span className="rv__header-subject thai">{preview.subject}</span>
                </div>
              </div>
              <div className="rv__frame-wrap">
                <iframe
                  className="rv__frame"
                  title="Email preview"
                  sandbox=""
                  srcDoc={preview.html}
                />
              </div>
            </>
          ) : (
            <div className="dr__preview-empty">
              {previewing ? (
                <>
                  <Loader2 size={18} strokeWidth={1.9} className="spin" aria-hidden />
                  Building the message…
                </>
              ) : (
                'Write the subject and the message, and the real email appears here.'
              )}
            </div>
          )}
        </div>
      </div>

      <div className="rv__bar">
        <span className="rv__bar-text">
          <AlertTriangle size={16} strokeWidth={2} aria-hidden />
          <span>
            <strong>Sending cannot be undone</strong>
            <br />
            Emails leave one at a time. You can stop the run at any point.
          </span>
        </span>
        <div className="rv__bar-actions">
          <Button
            variant="gold"
            attention
            attentionMessage="Check the information, then click here"
            icon={<Send size={15} strokeWidth={1.9} aria-hidden />}
            disabled={!canOperate || problem !== null || ready.length === 0 || !preview}
            onClick={startRun}
          >
            Start Sending · {ready.length} {ready.length === 1 ? 'email' : 'emails'}
          </Button>
        </div>
      </div>
    </AppShell>
  )
}

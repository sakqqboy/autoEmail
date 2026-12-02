import { useEffect } from 'react'
import { AlertTriangle, Loader2, Paperclip, Send, User } from 'lucide-react'
import type { MatchedRow, MessagePreview, SenderProfile } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { useSession } from '@renderer/state/session'
import './ReviewScreen.css'

/**
 * Step 4 — the last screen before anything leaves the machine.
 *
 * It shows the real rendered email, not a description of one: the same HTML
 * that will be sent, built from the same template, with the same subject. If
 * something is wrong with the wording, this is where it is caught.
 */
export function ReviewScreen(): React.JSX.Element {
  const result = useSession((s) => s.matchResult)
  const profiles = useSession((s) => s.senderProfiles)
  const profileId = useSession((s) => s.senderProfileId)
  const preview = useSession((s) => s.preview)
  const previewing = useSession((s) => s.previewing)
  const error = useSession((s) => s.error)
  const chooseSender = useSession((s) => s.chooseSender)
  const loadPreview = useSession((s) => s.loadPreview)
  const goTo = useSession((s) => s.goTo)
  const dismissError = useSession((s) => s.dismissError)

  useEffect(() => {
    void loadPreview()
  }, [loadPreview, profileId])

  const ready = result ? result.rows.filter((r) => r.status === 'READY') : []
  const excluded = result ? result.rows.length - ready.length : 0
  /** The preview is built for the first person in the queue. */
  const firstRecipient = ready[0]?.employee.fullName ?? ''

  return (
    <AppShell
      title="Email & Attachment Summary"
      stepBack={{label:'PDFs',onClick:()=>goTo('match')}}
      subtitle="Confirm who receives each generated PDF"
      actions={
        <SenderPicker
          profiles={profiles}
          selected={profileId}
          onChoose={chooseSender}
          disabled={previewing}
        />
      }
    >
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="rv">
        <div className="rv__left">
          <div className="rv__stats">
            <Stat label="Will be sent" value={ready.length} tone="accent" />
            <Stat label="Excluded" value={excluded} tone={excluded > 0 ? 'warn' : 'muted'} />
            <Stat label="Attachments" value={ready.length} tone="muted" />
          </div>

          <div className="rv__card">
            <div className="rv__card-head">
              <span className="rv__card-title">Recipient and attachment plan</span>
              <span className="hint">One email at a time · never in parallel</span>
            </div>
            <div className="rv__list">
              {ready.map((row, index) => (
                <Recipient key={row.employee.sourceRow} row={row} index={index + 1} />
              ))}
              {ready.length === 0 ? (
                <div className="rv__none">No employee is ready to be sent.</div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="rv__right">
          <div className="rv__preview-head">
            <span className="label">Email preview</span>
            {/*
              Since the body greets the recipient, this is one person's copy
              rather than a template — saying so stops it being read as what
              everybody receives.
            */}
            <span className="hint">
              {firstRecipient
                ? `${firstRecipient}'s copy · each greets its own recipient`
                : 'Each recipient is greeted by name'}
            </span>
          </div>
          <MessageCard preview={preview} loading={previewing} />
        </div>
      </div>

      <div className="rv__bar">
        <div className="rv__bar-warn">
          <AlertTriangle size={18} strokeWidth={1.8} aria-hidden />
          <div>
            <div className="rv__bar-title">Sending cannot be undone</div>
            <div className="rv__bar-body">
              Emails leave one at a time. You can stop the run at any point.
            </div>
          </div>
        </div>
        <div className="rv__bar-actions">
          <Button
            variant="primary"
            attention
            attentionMessage="Check the information, then click here"
            icon={<Send size={16} strokeWidth={1.9} aria-hidden />}
            disabled={ready.length === 0 || !preview}
            onClick={() => goTo('send')}
          >
            Continue to Send All
          </Button>
        </div>
      </div>
    </AppShell>
  )
}

function Stat({
  label,
  value,
  tone
}: {
  label: string
  value: number
  tone: 'accent' | 'warn' | 'muted'
}): React.JSX.Element {
  return (
    <div className={`rv__stat rv__stat--${tone}`}>
      <span className="label">{label}</span>
      <span className="mono rv__stat-value">{value}</span>
    </div>
  )
}

function Recipient({ row, index }: { row: MatchedRow; index: number }): React.JSX.Element {
  return (
    <div className="rv__row">
      <span className="mono rv__row-n">{index}</span>
      <span className="rv__row-name">{row.employee.fullName}</span>
      <span className="mono rv__row-id">{row.employee.employeeId}</span>
      <span className="mono rv__row-mail truncate">{row.employee.email}</span>
      <span className="rv__row-pdf" title={row.pdf?.fileName}>
        <Paperclip size={13} strokeWidth={1.9} aria-hidden />
        <span className="truncate">{row.pdf?.fileName ?? 'No attachment'}</span>
      </span>
    </div>
  )
}

function SenderPicker({
  profiles,
  selected,
  onChoose,
  disabled
}: {
  profiles: SenderProfile[]
  selected: string | null
  onChoose: (id: string) => void
  disabled: boolean
}): React.JSX.Element | null {
  if (profiles.length === 0) return null

  return (
    <div className="rv__sender">
      <User size={13} strokeWidth={1.9} aria-hidden />
      <span className="rv__sender-label">Sending as</span>
      <select
        className="rv__sender-select"
        value={selected ?? ''}
        disabled={disabled}
        onChange={(event) => onChoose(event.target.value)}
      >
        {profiles.map((profile) => (
          <option key={profile.id} value={profile.id}>
            {profile.displayName}
          </option>
        ))}
      </select>
    </div>
  )
}

function MessageCard({
  preview,
  loading
}: {
  preview: MessagePreview | null
  loading: boolean
}): React.JSX.Element {
  if (loading) {
    return (
      <div className="rv__card rv__preview rv__preview--loading">
        <Loader2 size={22} strokeWidth={1.8} className="spin" aria-hidden />
        <span className="hint">Preparing the email…</span>
      </div>
    )
  }

  // Not loading and still nothing: preparing the message failed. The banner at
  // the top of the screen says why — spinning forever here would hide that.
  if (!preview) {
    return (
      <div className="rv__card rv__preview rv__preview--loading">
        <AlertTriangle size={22} strokeWidth={1.8} className="rv__preview-warn" aria-hidden />
        <span className="hint">The email could not be prepared.</span>
      </div>
    )
  }

  return (
    <div className="rv__card rv__preview">
      <div className="rv__headers">
        <div className="rv__header-line">
          <span className="label rv__header-key">From</span>
          <span className="rv__header-val">
            {preview.profile.displayName}
            <span className="mono rv__header-sub"> · {preview.profile.email}</span>
          </span>
        </div>
        <div className="rv__header-line">
          <span className="label rv__header-key">Subject</span>
          <span className="thai rv__header-subject">{preview.subject}</span>
        </div>
      </div>

      {/*
        The template's own HTML, rendered. A sandboxed iframe with no allowances
        keeps it inert: it is somebody else's markup, and it never needs script,
        forms or network access to show what the email looks like.
      */}
      {/*
        The signature is a fixed 640px table, wider than this panel, so the
        frame is rendered at full width and scaled down rather than cropped —
        a preview that cuts the email in half is not a preview.
      */}
      <div className="rv__frame-wrap">
        <iframe
          className="rv__frame"
          title="Email preview"
          sandbox=""
          /* `preview.html` is already a complete document — the same one that
             is sent — so it goes in as it is rather than being wrapped again. */
          srcDoc={preview.html}
        />
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, Lock, Wifi, XCircle } from 'lucide-react'
import type { AppSettings, SenderProfile, SettingsStatus, SmtpEncryption } from '@shared/types'
import { AppShell } from '@renderer/components/AppShell'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { useSession } from '@renderer/state/session'
import { SUBJECT_FORMAT, HEADING_FORMAT, applyFormat, reportingMonth } from '@shared/thai'
import './SettingsScreen.css'

/**
 * Where the mail server and the sender are configured. Set once.
 *
 * The password is the one value that never comes back out: it goes to the main
 * process, is encrypted with the Windows account, and the screen only ever
 * learns whether one is stored — never what it is.
 */

type Check =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; at: string }
  | { state: 'failed'; message: string; detail?: string }

const ENCRYPTIONS: { id: SmtpEncryption; label: string; hint: string }[] = [
  { id: 'starttls', label: 'STARTTLS', hint: 'usual for port 587' },
  { id: 'tls', label: 'SSL / TLS', hint: 'usual for port 465' },
  { id: 'none', label: 'None', hint: 'not encrypted' }
]

/** A period only used to show what the wording produces. */
const EXAMPLE_PERIOD = { start: '2026-07-21', end: '2026-08-20' }

export function SettingsScreen(): React.JSX.Element {
  const profiles = useSession((s) => s.senderProfiles)
  const sessionProfileId = useSession((s) => s.senderProfileId)
  const chooseSender = useSession((s) => s.chooseSender)
  const loadSenderProfiles = useSession((s) => s.loadSenderProfiles)
  const error = useSession((s) => s.error)
  const dismissError = useSession((s) => s.dismissError)

  const [status, setStatus] = useState<SettingsStatus | null>(null)
  const [draft, setDraft] = useState<AppSettings | null>(null)
  const [password, setPassword] = useState<string | null>(null)
  const [check, setCheck] = useState<Check>({ state: 'idle' })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [settingsError, setSettingsError] = useState('')

  useEffect(() => {
    void loadSenderProfiles()
    void (async () => {
      const result = await window.api.settingsStatus()
      if (result.ok) {
        setStatus(result.value)
        setDraft(result.value.settings)
        if ((result.value.delivery !== 'central' || result.value.canManageMail) &&
            (result.value.mailConfigured || result.value.hasPassword && result.value.settings.smtp.username)) {
          setCheck({ state: 'checking' })
          const checked = await window.api.verifyMailServer(null)
          setCheck(checked.ok ? { state: 'ok', at: checked.value.verifiedAt }
            : { state: 'failed', message: checked.error.message, detail: checked.error.detail })
        }
      } else setSettingsError(result.error.message)
    })()
  }, [loadSenderProfiles])

  if (!draft || !status) {
    return (
      <AppShell title="Settings">
        {settingsError ? <ErrorBanner message={settingsError} onDismiss={() => setSettingsError('')} /> : null}
        <div className="st__loading">
          <Loader2 size={22} strokeWidth={1.8} className="spin" aria-hidden />
          <span className="hint">Reading your settings…</span>
        </div>
      </AppShell>
    )
  }

  // Nothing has been saved yet on a first run, so fall back to the default
  // the profile catalogue names rather than showing no sender chosen at all.
  const selectedProfileId = draft.senderProfileId ?? sessionProfileId
  const central = status.delivery === 'central'
  const managedByIt = central && !status.canManageMail

  const patch = (change: Partial<AppSettings>): void => {
    setDraft({ ...draft, ...change })
    setSaved(false)
  }
  const patchSmtp = (change: Partial<AppSettings['smtp']>): void => {
    patch({ smtp: { ...draft.smtp, ...change } })
    setCheck({ state: 'idle' })
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    setSettingsError('')
    const result = await window.api.saveSettings(
      { ...draft, senderProfileId: selectedProfileId },
      password
    )
    setSaving(false)
    if (result.ok) {
      setStatus(result.value)
      setDraft(result.value.settings)
      setPassword(null)
      setSaved(true)
      if (result.value.delivery !== 'central' || result.value.canManageMail) {
        setCheck({ state: 'checking' })
        const checked = await window.api.verifyMailServer(null)
        setCheck(checked.ok ? { state: 'ok', at: checked.value.verifiedAt }
          : { state: 'failed', message: checked.error.message, detail: checked.error.detail })
      }
    } else setSettingsError(result.error.message)
  }

  const verify = async (): Promise<void> => {
    setCheck({ state: 'checking' })
    // Save first, so the check tests what is actually configured rather than
    // what was configured last time.
    const saved = await window.api.saveSettings(draft, password)
    if (!saved.ok) {
      setCheck({ state: 'failed', message: saved.error.message })
      return
    }
    setPassword(null)
    const result = await window.api.verifyMailServer(null)
    setCheck(
      result.ok
        ? { state: 'ok', at: result.value.verifiedAt }
        : { state: 'failed', message: result.error.message, detail: result.error.detail }
    )
    const refreshed = await window.api.settingsStatus()
    if (refreshed.ok) setStatus(refreshed.value)
  }

  return (
    <AppShell
      title="Settings"
      subtitle={central ? 'Shared mail delivery. IT configures it once for every workstation.' : 'Set once. Kept on this computer only.'}
      actions={
        <>
          {saved ? <span className="st__saved">Saved</span> : null}
          <Button variant="primary" size="sm" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save settings'}
          </Button>
        </>
      }
    >
      {settingsError ? <ErrorBanner message={settingsError} onDismiss={() => setSettingsError('')} /> : null}
      {error ? (
        <ErrorBanner message={error.message} detail={error.detail} onDismiss={dismissError} />
      ) : null}

      <div className="st">
        <div className="st__col">
          <section className="st__card">
            <div className="st__head">
              <h2 className="st__title">{central ? 'Shared mail server' : 'Mail server'}</h2>
              <CheckIndicator check={check} />
            </div>
            {central ? <p className="hint" role="status">{status.mailConfigured
              ? 'Shared settings loaded automatically. Email is sent from the central server.'
              : 'IT must enter the shared mail account and password once before email can be sent.'}</p> : null}
            <fieldset className="st__managed" disabled={managedByIt}>
            <div className="st__grid st__grid--2to1">
              <Field label="Server address">
                <input
                  className="st__input mono"
                  value={draft.smtp.host}
                  onChange={(e) => patchSmtp({ host: e.target.value })}
                  spellCheck={false}
                />
              </Field>
              <Field label="Port">
                <input
                  className="st__input mono"
                  inputMode="numeric"
                  value={draft.smtp.port}
                  onChange={(e) => patchSmtp({ port: Number(e.target.value) || 0 })}
                />
              </Field>
            </div>

            <Field label="Encryption">
              <div className="st__choices">
                {ENCRYPTIONS.filter((option) => !central || option.id !== 'none').map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`st__choice ${draft.smtp.encryption === option.id ? 'st__choice--on' : ''}`}
                    onClick={() => patchSmtp({ encryption: option.id })}
                  >
                    {draft.smtp.encryption === option.id ? (
                      <CheckCircle2 size={13} strokeWidth={2.4} aria-hidden />
                    ) : null}
                    {option.label}
                    <span className="st__choice-hint">{option.hint}</span>
                  </button>
                ))}
              </div>
            </Field>

            <div className="st__grid st__grid--2">
              <Field label="Account">
                <input
                  className="st__input mono"
                  value={draft.smtp.username}
                  onChange={(e) => patchSmtp({ username: e.target.value })}
                  spellCheck={false}
                  autoComplete="off"
                />
              </Field>
              <Field label="Password">
                <input
                  className="st__input"
                  type="password"
                  autoComplete="new-password"
                  placeholder={status.hasPassword ? '•••••••••• (unchanged)' : 'not set'}
                  value={password ?? ''}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    setCheck({ state: 'idle' })
                    setSaved(false)
                  }}
                />
              </Field>
            </div>

            <div className="st__note">
              <Lock size={15} strokeWidth={1.8} aria-hidden />
              <span className="hint">
                {central ? 'The password is encrypted on the central server. It is never downloaded to employee computers.' : status.canStoreSecrets
                  ? 'The password is encrypted with your Windows account and stored on this computer. It is never written into the project files, and it never leaves this machine except to sign in to the mail server.'
                  : 'This computer cannot store a password securely, so it will not be kept. You will be asked for it each time.'}
              </span>
            </div>

            <div className="st__actions">
              <span className="hint">
                Checking signs in and hangs up. No email is sent.
              </span>
              <Button
                size="sm"
                icon={<Wifi size={14} strokeWidth={1.9} aria-hidden />}
                onClick={verify}
                disabled={check.state === 'checking'}
              >
                {check.state === 'checking' ? 'Checking…' : 'Check connection'}
              </Button>
            </div>

            {check.state === 'failed' ? (
              <div className="st__failure">
                <XCircle size={16} strokeWidth={1.9} aria-hidden />
                <div>
                  <div className="st__failure-title">{check.message}</div>
                  {check.detail ? (
                    <details className="st__failure-details">
                      <summary>Technical details</summary>
                      <code className="mono selectable">{check.detail}</code>
                    </details>
                  ) : null}
                </div>
              </div>
            ) : null}
            </fieldset>
            {managedByIt ? <p className="hint">Managed by IT. No mail setup is needed on this computer.</p> : null}
          </section>

          <section className="st__card">
            <h2 className="st__title">Sending pace</h2>
            <div className="st__pace">
              <Field label="Wait between">
                <div className="st__input st__input--suffix">
                  <input
                    disabled={managedByIt}
                    className="mono st__bare"
                    inputMode="decimal"
                    value={(draft.sendDelayMs / 1000).toString()}
                    onChange={(e) =>
                      patch({ sendDelayMs: Math.round((Number(e.target.value) || 0) * 1000) })
                    }
                  />
                  <span className="hint">seconds</span>
                </div>
              </Field>
              <span className="hint st__pace-note">
                A short pause keeps the mail server from treating a run of seventy messages as a
                burst and refusing the rest. Emails are always sent one at a time regardless of
                this setting.
              </span>
            </div>
          </section>
        </div>

        <div className="st__col">
          <section className="st__card">
            <h2 className="st__title">Sending as</h2>
            <div className="st__profiles">
              {profiles.map((profile) => (
                <ProfileOption
                  key={profile.id}
                  profile={profile}
                  selected={selectedProfileId === profile.id}
                  onChoose={() => {
                    patch({ senderProfileId: profile.id })
                    // Keep the review screen's picker in step with this one.
                    chooseSender(profile.id)
                  }}
                />
              ))}
            </div>
            <span className="hint">
              Each person has their own signature file. Choosing one sets both the address the
              email comes from and the signature at the bottom of it.
            </span>
          </section>

          <section className="st__card st__card--grow">
            <h2 className="st__title">Wording</h2>
            <span className="hint">
              Built from the attendance period in the PDF file name. Nothing here is typed in by
              hand at sending time.
            </span>

            <Readonly label="Subject" value={SUBJECT_FORMAT} />
            <Readonly label="Message heading" value={HEADING_FORMAT} />

            <div className="st__example">
              <span className="label">For 21 Jul – 20 Aug 2026, that produces</span>
              <span className="thai st__example-line">
                {applyFormat(SUBJECT_FORMAT, reportingMonth(EXAMPLE_PERIOD))}
              </span>
              <span className="thai st__example-line st__example-line--sub">
                {applyFormat(HEADING_FORMAT, reportingMonth(EXAMPLE_PERIOD))}
              </span>
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  )
}

function Field({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <label className="st__field">
      <span className="label">{label}</span>
      {children}
    </label>
  )
}

function Readonly({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="st__field">
      <span className="label">{label}</span>
      <div className="st__input st__input--readonly thai selectable">{value}</div>
    </div>
  )
}

function ProfileOption({
  profile,
  selected,
  onChoose
}: {
  profile: SenderProfile
  selected: boolean
  onChoose: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={`st__profile ${selected ? 'st__profile--on' : ''}`}
      onClick={onChoose}
    >
      <span className={`st__radio ${selected ? 'st__radio--on' : ''}`} />
      <span className="st__profile-text">
        <span className="st__profile-name">{profile.displayName}</span>
        <span className="mono st__profile-mail">{profile.email}</span>
      </span>
      <span className="mono st__profile-file">{profile.file}</span>
    </button>
  )
}

function CheckIndicator({ check }: { check: Check }): React.JSX.Element | null {
  if (check.state === 'ok') {
    return (
      <span className="st__status st__status--ok">
        <CheckCircle2 size={14} strokeWidth={2} aria-hidden />
        Reachable
      </span>
    )
  }
  if (check.state === 'failed') {
    return (
      <span className="st__status st__status--bad">
        <XCircle size={14} strokeWidth={2} aria-hidden />
        Not reachable
      </span>
    )
  }
  if (check.state === 'checking') {
    return (
      <span className="st__status">
        <Loader2 size={14} strokeWidth={2} className="spin" aria-hidden />
        Checking
      </span>
    )
  }
  return <span className="st__status st__status--idle">Not checked yet</span>
}

import { useEffect, useState } from 'react'
import { KeyRound, Save, Wifi } from 'lucide-react'
import type { AppError, SettingsStatus, SmtpSettings } from '@shared/types'
import { Button } from './Button'
import { ErrorBanner } from './primitives'

/** The IT entry point lives with provider configuration, independent of which
 * mail-sender tools are currently enabled in the department catalogue. */
export function SharedMailSettings(): React.JSX.Element {
  const [status, setStatus] = useState<SettingsStatus | null>(null)
  const [smtp, setSmtp] = useState<SmtpSettings | null>(null)
  const [password, setPassword] = useState('')
  const [delayMs, setDelayMs] = useState(1000)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let cancelled = false
    void window.api.settingsStatus().then(async result => {
      if (cancelled) return
      if (result.ok) {
        setStatus(result.value)
        setSmtp(result.value.settings.smtp)
        setDelayMs(result.value.settings.sendDelayMs)
        if (result.value.mailConfigured && result.value.canManageMail) {
          setMessage('Checking the saved mail connection…')
          const checked = await window.api.verifyMailServer(null)
          if (cancelled) return
          if (checked.ok) setMessage('Connection verified. Shared mail delivery is ready.')
          else { setMessage(''); setError(checked.error) }
        }
      } else setError(result.error)
    }).catch(() => { if (!cancelled) setError({ message: 'Shared mail settings could not be loaded.' }) })
    return () => { cancelled = true }
  }, [])
  const save = async (verify: boolean): Promise<void> => {
    if (!smtp || !status) return
    setBusy(true); setError(null); setMessage('')
    try {
      const result = await window.api.saveSettings({ smtp, sendDelayMs: delayMs }, password || null)
      if (!result.ok) { setError(result.error); return }
      setPassword(''); setStatus(result.value)
      setMessage('Saved for every workstation.')
      if (verify) {
        const checked = await window.api.verifyMailServer(null)
        if (checked.ok) setMessage('Connection verified. Shared mail delivery is ready.')
        else setError(checked.error)
      }
    } finally { setBusy(false) }
  }
  const patch = (value: Partial<SmtpSettings>): void => {
    if (smtp) setSmtp({ ...smtp, ...value })
    setMessage('')
  }
  return <section className="config-secret" aria-labelledby="shared-mail-heading">
    <header><div><KeyRound size={18} aria-hidden /><h2 id="shared-mail-heading">Shared mail server</h2></div>
      <span className="config-kind config-kind--permanent">{status?.mailConfigured ? 'Configured' : 'Setup required'}</span></header>
    <p>IT sets this account once. Employee computers load it automatically after sign-in. The password stays encrypted on the central server.</p>
    {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} /> : null}
    {!smtp || !status ? <p role="status">{error ? 'Check the connection and open this page again.' : 'Loading shared settings…'}</p>
      : <form onSubmit={event => { event.preventDefault(); void save(true) }}>
        <fieldset className="config-secret__editor shared-mail-editor" disabled={busy || !status.canManageMail}>
          <label>Server address<input value={smtp.host} required autoComplete="off" onChange={event => patch({ host: event.target.value })} /></label>
          <label>Port<input type="number" min={1} max={65535} value={smtp.port} required onChange={event => patch({ port: Number(event.target.value) })} /></label>
          <label>Encryption<select value={smtp.encryption} onChange={event => patch({ encryption: event.target.value as SmtpSettings['encryption'] })}>
            <option value="starttls">STARTTLS</option><option value="tls">SSL / TLS</option>
          </select></label>
          <label>Account<input type="email" value={smtp.username} required autoComplete="off" onChange={event => patch({ username: event.target.value })} /></label>
          <label>Password<input type="password" value={password} autoComplete="new-password" placeholder={status.hasPassword ? 'Saved on server (unchanged)' : 'Enter the shared account password'} onChange={event => { setPassword(event.target.value); setMessage('') }} /></label>
          <label>Wait between emails (seconds)<input type="number" min={0} max={60} step={0.1} value={delayMs / 1000} onChange={event => { setDelayMs(Math.round(Number(event.target.value) * 1000)); setMessage('') }} /></label>
          <small>Changing the server or account requires the password again. Check connection signs in without sending an email.</small>
          <div><Button type="submit" size="sm" variant="gold" icon={<Save size={14} aria-hidden />}>Save settings</Button>
            <Button type="button" size="sm" icon={<Wifi size={14} aria-hidden />} onClick={() => void save(true)}>Save and check connection</Button></div>
        </fieldset>
      </form>}
    {message ? <p role="status">{message}</p> : null}
  </section>
}

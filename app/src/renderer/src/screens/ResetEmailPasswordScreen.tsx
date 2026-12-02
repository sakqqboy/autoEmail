import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, Eye, EyeOff, KeyRound, Mail, Search, ShieldCheck, Shuffle } from 'lucide-react'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import * as api from '@renderer/state/assetApi'
import { validResetPassword, type EmailPasswordCheck, type EmailPasswordResetResult } from '@shared/emailPasswordReset'
import './ResetEmailPasswordScreen.css'

export function ResetEmailPasswordScreen(): React.JSX.Element {
  const canOperate = useCanOperate('reset-email-password')
  const closeModule = useNavigation((state) => state.closeModule)
  const backLabel = useModuleBackLabel()
  const [address, setAddress] = useState('')
  const [checked, setChecked] = useState<EmailPasswordCheck | null>(null)
  const [mode, setMode] = useState<'random' | 'manual'>('random')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState<'check' | 'reset' | null>(null)
  const [result, setResult] = useState<EmailPasswordResetResult | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const operation = useRef<string | null>(null)
  const inFlight = useRef(false)
  const feedback = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (result || error) feedback.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [result, error])

  async function check(): Promise<void> {
    if (inFlight.current) return
    inFlight.current = true
    setBusy('check'); setError(''); setResult(null); setChecked(null); setCopied(false); setVisible(false)
    setPassword(''); setConfirmation(''); operation.current = null
    try {
      const response = await api.checkEmailPasswordProvider(address.trim())
      if (response.ok) { setChecked(response.value); operation.current = crypto.randomUUID() }
      else setError(response.error.detail || response.error.message)
    } catch { setError('The email provider could not be checked. Please try again.') }
    finally { inFlight.current = false; setBusy(null) }
  }
  async function reset(): Promise<void> {
    if (inFlight.current || !checked || !operation.current || (mode === 'manual' && (!validResetPassword(password) || password !== confirmation))) return
    inFlight.current = true
    setBusy('reset'); setError(''); setResult(null)
    try {
      const response = await api.resetEmailPassword({ address: checked.address, operationId: operation.current, mode,
        ...(mode === 'manual' ? { password } : {}) })
      if (response.ok) setResult(response.value)
      else setError(response.error.detail || response.error.message)
    } catch { setError('The result could not be confirmed. Check the mailbox before starting another reset.') }
    finally {
      operation.current = null
      setPassword(''); setConfirmation(''); setVisible(false)
      inFlight.current = false; setBusy(null)
    }
  }
  async function copy(): Promise<void> {
    if (result?.kind !== 'changed') return
    try { await navigator.clipboard.writeText(result.password); setCopied(true) }
    catch { setError('Copy failed. Use Show password to copy it manually.') }
  }
  const changed = result?.kind === 'changed'
  const ready = checked && operation.current && !busy && (mode === 'random' || (validResetPassword(password) && password === confirmation))
  return <PageFrame back={{ label: backLabel, onClick: closeModule }} title="Reset email password"
    lede="Verify the mailbox provider, then set a new password for the employee.">
    <div className="email-reset">
      <section className="email-reset__card">
        <header><span className="email-reset__step">1</span><div><h2>Find the mailbox</h2><p>Enter the full company email address.</p></div><Mail size={23} /></header>
        <form onSubmit={(event) => { event.preventDefault(); void check() }}>
          <label htmlFor="reset-email-address">Email address</label>
          <div className="email-reset__search"><input id="reset-email-address" type="email" autoComplete="off" required
            placeholder="name@company.com" value={address} disabled={Boolean(busy)} onChange={(event) => {
              setAddress(event.target.value); setChecked(null); setResult(null); setError(''); setPassword(''); setConfirmation(''); operation.current = null
            }} />
            <button className="email-reset__primary" disabled={Boolean(busy) || !address.trim()} type="submit"><Search size={16} />{busy === 'check' ? 'Checking…' : 'Check provider'}</button>
          </div>
        </form>
        {checked && <div className="email-reset__verified"><ShieldCheck size={24} /><div><strong>{checked.providerName}</strong><span>{checked.address}</span><small>Mailbox verified{checked.simulated ? ' · Simulation' : ''}</small></div></div>}
      </section>

      <section className={`email-reset__card${checked ? '' : ' is-waiting'}`} aria-labelledby="reset-password-heading">
        <header><span className="email-reset__step">2</span><div><h2 id="reset-password-heading">Set the new password</h2><p>{checked ? 'Choose how to create the replacement password.' : 'Check an email address to continue.'}</p></div><KeyRound size={23} /></header>
        <fieldset disabled={!canOperate || !checked || Boolean(busy) || !operation.current}>
          <legend className="email-reset__sr">Password method</legend>
          <div className="email-reset__modes">
            <label className={mode === 'random' ? 'is-selected' : ''}><input type="radio" name="password-mode" value="random" checked={mode === 'random'} onChange={() => { setMode('random'); setPassword(''); setConfirmation('') }} /><Shuffle size={22} /><span><strong>Generate randomly</strong><small>A secure 16-character password</small></span></label>
            <label className={mode === 'manual' ? 'is-selected' : ''}><input type="radio" name="password-mode" value="manual" checked={mode === 'manual'} onChange={() => setMode('manual')} /><KeyRound size={22} /><span><strong>Set manually</strong><small>Enter a password chosen by IT</small></span></label>
          </div>
          {mode === 'manual' && <div className="email-reset__manual">
            <label>New password<input type="password" autoComplete="new-password" value={password} maxLength={128} onChange={(event) => setPassword(event.target.value)} /></label>
            <label>Confirm password<input type="password" autoComplete="new-password" value={confirmation} maxLength={128} onChange={(event) => setConfirmation(event.target.value)} /></label>
            <p>12–128 characters. Include uppercase, lowercase, a number and a symbol. No spaces.</p>
            {confirmation && confirmation !== password && <p role="status">The passwords do not match.</p>}
          </div>}
        </fieldset>
        <div className="email-reset__action"><p>{checked ? `Reset changes access to ${checked.address}.` : 'The provider is detected automatically from the email domain.'}</p>
          <button type="button" className="email-reset__primary" disabled={!canOperate || !ready} onClick={() => void reset()}><KeyRound size={16} />{busy === 'reset' ? 'Resetting…' : 'Reset password'}</button>
        </div>
      </section>

      <div ref={feedback} aria-live="polite">
        {error && <div className="email-reset__message is-error" role="alert">{error}</div>}
        {result && !changed && <div className="email-reset__message is-error" role="alert"><strong>{result.kind === 'unknown' ? 'Result not confirmed' : 'Password was not changed'}</strong><p>{result.message}</p><p>Check the mailbox before using Check provider to start a new reset.</p></div>}
        {result?.kind === 'changed' && <section className="email-reset__card email-reset__success"><header><CheckCircle2 size={26} /><div><h2>{result.simulated ? 'Simulation complete' : 'Password reset complete'}</h2><p>{result.address} · {result.providerName}</p></div></header>
          <label htmlFor="reset-password-result">New password</label>
          <div className="email-reset__handover"><input id="reset-password-result" type={visible ? 'text' : 'password'} readOnly value={result.password} autoComplete="off" />
            <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            <button type="button" onClick={() => void copy()}><Copy size={16} />{copied ? 'Copied' : 'Copy'}</button></div>
          <p>Copy this password before leaving. It is not saved and cannot be shown again.</p>
          <p>{result.warning || (result.passwordChangeRequired ? 'The employee must choose a new password at next sign-in.'
            : result.providerName === 'THAI DATA' ? 'The employee can use this password immediately. No password change is required at next sign-in.'
            : 'Ask the employee to change this password after signing in.')}</p>
          <button type="button" onClick={() => { setResult(null); setChecked(null); setAddress(''); setCopied(false); setVisible(false) }}>Reset another mailbox</button>
        </section>}
      </div>
    </div>
  </PageFrame>
}

import { useEffect, useRef, useState } from 'react'
import './VpnSettingsDialog.css'

export function AutomaticLoginDialog({ employeeId, onClose }: { employeeId: string; onClose: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [checks, setChecks] = useState<Array<{name: string; ready: boolean; detail: string; hpeLoginEmail?: string}>>([])
  useEffect(() => {
    dialog.current?.showModal()
    let active = true
    const refresh = () => { void window.api.auth.connections().then(values => { if (active) setChecks(values) }).catch(() => {}) }
    refresh()
    const timer = window.setInterval(refresh, 10_000)
    return () => { active = false; clearInterval(timer) }
  }, [])
  return <dialog ref={dialog} className="vpn-settings" aria-labelledby="automatic-login-title" onCancel={onClose}>
    <form className="vpn-settings__body" onSubmit={async event => {
      event.preventDefault()
      if (busy || !password) return
      setBusy(true)
      try {
        const result = await window.api.auth.rememberLogin(password)
        setMessage(result.ok ? 'Automatic sign-in is ready on this Windows account.' : result.error.message)
      } catch { setMessage('Could not verify this sign-in. Check your connection and try again.') }
      finally { setPassword(''); setBusy(false) }
    }}>
      <header><h2 id="automatic-login-title">Automatic sign-in</h2></header>
      <p>Verify your TCG Workspace password once to reconnect as {employeeId} on this Windows account.</p>
      <label>Password<input autoFocus type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} disabled={busy} /></label>
      {message && <p role="status">{message}</p>}
      
      <footer><button type="submit" disabled={busy || !password}>{busy ? 'Verifying…' : 'Save automatic sign-in'}</button></footer>
    </form>
    <section className="vpn-settings__body" aria-label="Other connections">
      {checks.length > 0 && <ul aria-label="Connection checks">{checks.map(check => <li key={check.name}>{check.name} · {check.name === "HPE Instant On" ? "Managed by the office collector" : check.detail}</li>)}</ul>}
      <button type="button" onClick={onClose}>Close</button>
    </section>
  </dialog>
}

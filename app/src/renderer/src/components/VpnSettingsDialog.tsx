import { useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { OfficeVpnResult } from '@shared/networkMonitor'
import { vpnUsername } from '@shared/profileVpn'
import './VpnSettingsDialog.css'

export function VpnSettingsDialog({ onClose, requestId }: { onClose: () => void; requestId?: string }): React.JSX.Element {
  const installation = !!requestId
  const dialog = useRef<HTMLDialogElement>(null)
  const generation = useRef(0)
  const edited = useRef(false)
  const inFlight = useRef(false)
  const [username, setUsername] = useState('')
  const [connection, setConnection] = useState<OfficeVpnResult | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const close = (): void => {
    if (inFlight.current) return
    if (requestId) void window.api.profileVpn.answerUsername(requestId, null).catch(() => {})
    onClose()
  }
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let active = true
    const version = generation.current
    let timer: number | undefined
    if (busy) return
    const refresh = async (): Promise<void> => {
      try {
        const result = await window.api.profileVpn.status()
        if (!active || generation.current !== version) return
        if (result.ok) {
          setConnection(result.value.connection)
          if (!edited.current) setUsername(result.value.username)
        } else { setConnection(null); setError(result.error.message) }
      } catch { if (active) { setConnection(null); setError('TCF VPN status could not be read. Try again.') } }
      finally { if (active && generation.current === version) timer = window.setTimeout(() => void refresh(), 5000) }
    }
    void refresh()
    return () => { active = false; window.clearTimeout(timer) }
  }, [busy])

  const run = async (action: 'setup' | 'connect' | 'disconnect' | 'status'): Promise<void> => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      if (action !== 'status' && connection?.location !== 'Remote') return
      const name = action === 'setup' || (action === 'connect' && username.trim()) ? vpnUsername(username) : username
      generation.current++
      setBusy(action); setError(''); setMessage('')
      if (requestId && action === 'setup') {
        await window.api.profileVpn.answerUsername(requestId, name)
        return
      }
      const result = action === 'status' ? await window.api.profileVpn.status()
        : action === 'disconnect' ? await window.api.profileVpn.disconnect()
        : action === 'connect' ? await window.api.profileVpn.connect(name || undefined) : await window.api.profileVpn.setup(name)
      if (!result.ok) setError(result.error.message)
      else {
        setConnection(result.value.connection)
        if (result.value.connection.ok) setMessage(action === 'setup' ? 'Username saved. TCF VPN is ready to connect.' : result.value.connection.message)
        else setError(result.value.connection.message)
      }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'TCF VPN could not complete this action.') }
    finally { inFlight.current = false; setBusy('') }
  }
  const connected = connection?.connected === true
  const remote = connection?.location === 'Remote'
  return <dialog ref={dialog} className="vpn-settings" aria-labelledby="vpn-settings-title"
    onCancel={event => { if (busy) event.preventDefault(); else close() }}>
    <div className="vpn-settings__head">
      <span className="vpn-settings__icon"><ShieldCheck size={28} aria-hidden /></span>
      <div><span className="vpn-settings__eyebrow">{installation ? 'TCF CONNECT INSTALLATION' : 'PROFILE SETTINGS'}</span><h2 id="vpn-settings-title">TCF VPN</h2><p>{installation ? 'Enter your VPN username to finish installation.' : 'Connect to the office network'}</p></div>
      <button type="button" className="vpn-settings__close" disabled={!!busy} aria-label="Close VPN settings" onClick={close}><X size={20} /></button>
    </div>
    <div className="vpn-settings__body">
      <div className="vpn-settings__connection"><div><strong>tcfbkk.synology.me</strong><span>L2TP / IPsec · Office network only</span></div>
        <span className={`vpn-settings__status${connected ? ' is-connected' : ''}`}>{busy === 'connect' ? 'Connecting…' : connected ? 'Connected' : connection ? connection.available ? 'Disconnected' : 'Not set up' : 'Checking…'}</span></div>
      <form onSubmit={event => { event.preventDefault(); void run(installation ? 'setup' : 'connect') }}>
        <label htmlFor="vpn-username">VPN username</label>
        <input id="vpn-username" name="vpnUsername" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={256}
          placeholder="Enter your VPN username" value={username} disabled={!!busy || connected || !remote} onChange={event => { edited.current = true; setUsername(event.target.value); setMessage('') }} />
        <p className="vpn-settings__hint">{!connection ? 'Checking the current network…' : remote ? 'TCF Connect uses the saved Windows VPN only when an action needs the office network.' : connection.location === 'Office' ? 'You are on the office network. VPN is unavailable here.' : connection.location === 'Offline' ? 'Connect to the internet to use TCF VPN.' : 'Windows could not verify an external network. Refresh after changing networks.'}</p>
        {!installation && <div className="vpn-settings__verification"><ShieldCheck size={21} aria-hidden /><div><strong>Manual connection</strong><p>Choosing Connect asks for Windows Hello or your Windows account password. Disconnect pauses automatic connection on this network.</p></div></div>}
        {busy === 'connect' ? <p className="vpn-settings__message" role="status"><Loader2 size={16} className="spin" aria-hidden />Complete Windows verification, then wait for the VPN connection.</p> : null}
        {error ? <p className="vpn-settings__error" role="alert">{error}</p> : null}
        {message ? <p className="vpn-settings__message" role="status">{message}</p> : null}
        {connection && !connection.ok && !error ? <p className="vpn-settings__hint">{connection.code === 'PROFILE_NOT_FOUND' ? 'Enter your username to create TCF VPN on this computer.' : connection.message}</p> : null}
        <div className="vpn-settings__actions">
          <button type="button" disabled={!!busy} aria-label="Refresh VPN status" onClick={() => void run('status')}><RefreshCw size={16} aria-hidden /></button>
          <button type="button" disabled={!!busy || !remote || connected || !username.trim()} onClick={() => void run('setup')}>{busy === 'setup' ? 'Saving…' : installation ? 'Finish VPN installation' : 'Save username & setup'}</button>
          {installation ? null : connected ? <button type="button" className="vpn-settings__primary" disabled={!!busy || !remote} onClick={() => void run('disconnect')}>{busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}</button>
            : <button type="submit" className="vpn-settings__primary" disabled={!!busy || !remote || (!username.trim() && !connection?.available)}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>}
        </div>
      </form>
    </div>
  </dialog>
}

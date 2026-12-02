import { useEffect, useRef, useState } from 'react'
import { RotateCcw, Server } from 'lucide-react'
import type { DataServiceCommand, DataServiceControlMode, DataServiceTarget } from '@shared/dataServiceControl'

interface TrackedRestart {
  id: string
  collectorId: string
  expiresAt: string
  kind?: DataServiceCommand['kind']
  command?: DataServiceCommand
  unconfirmed?: boolean
}

const track = (command: DataServiceCommand): TrackedRestart => ({
  id: command.id, collectorId: command.collectorId, expiresAt: command.expiresAt, kind: command.kind, command
})
const pending = (item: TrackedRestart | null): boolean => !!item && !item.unconfirmed &&
  (!item.command || item.command.state === 'queued' || item.command.state === 'accepted')
const heartbeat = (target: DataServiceTarget): string => `Last heartbeat ${new Date(target.lastSeenAt).toLocaleString('en-GB')}`

function requestStatus(request: TrackedRestart) {
  const command = request.command
  if (request.kind === 'credentials') {
    if (request.unconfirmed) return { label: 'Sign-in change unconfirmed', detail: 'Check the latest status before trying again.', tone: 'warning', step: -1 }
    switch (command?.state) {
      case 'queued': return { label: 'Request queued', detail: 'Data Service will validate the replacement account and its access.', tone: 'warning', step: 0 }
      case 'accepted': return { label: 'Changing sign-in', detail: 'Waiting for Data Service to confirm the new sign-in.', tone: 'warning', step: 1 }
      case 'completed': return { label: 'Sign-in changed', detail: 'Data Service confirmed the replacement credentials.', tone: 'good', step: 2 }
      case 'expired': return { label: 'Request expired', detail: 'Data Service did not accept the request in time.', tone: 'warning', step: 0 }
      case 'failed': return { label: 'Sign-in change failed', detail: 'Check the restart password, the new credentials, and the account’s IT Full access.', tone: 'error', step: -1 }
      default: return { label: 'Checking submission', detail: 'Waiting for the server to confirm receipt.', tone: 'warning', step: -1 }
    }
  }
  if (request.unconfirmed) return { label: 'Restart not confirmed', detail: 'Check Data Service status before trying again.', tone: 'warning', step: command?.acceptedAt ? 1 : -1 }
  switch (command?.state) {
    case 'queued': return { label: 'Request queued', detail: 'Waiting for Data Service to accept the request.', tone: 'warning', step: 0 }
    case 'accepted': return { label: 'Restart in progress', detail: 'Data Service accepted the request. Waiting for it to report ready again.', tone: 'warning', step: 1 }
    case 'completed':
      if (command.completedAt && command.completedGeneration && command.completedGeneration !== command.expectedGeneration) {
        return { label: 'Restart confirmed', detail: 'Data Service reported ready again. Check the latest upload separately.', tone: 'good', step: 2 }
      }
      break
    case 'expired': return { label: 'Request expired', detail: 'The request expired before Data Service accepted it.', tone: 'warning', step: 0 }
    case 'failed':
      if (!command.acceptedAt) return { label: 'Restart rejected', detail: 'Verify the restart password set on Data Service before trying again.', tone: 'error', step: -1 }
      break
    case undefined: return { label: 'Checking submission', detail: 'Waiting for the server to confirm whether it received the request.', tone: 'warning', step: -1 }
  }
  return { label: 'Restart not confirmed', detail: 'Data Service did not report ready again before the deadline. Check its status before trying again.', tone: 'warning', step: 1 }
}

export function DataServiceRestart({ mode }: { mode: DataServiceControlMode }): React.JSX.Element | null {
  const [targets, setTargets] = useState<DataServiceTarget[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [listRevision, setListRevision] = useState(0)
  const [denied, setDenied] = useState(false)
  const [request, setRequest] = useState<TrackedRestart | null>(null)
  const [dialogTarget, setDialogTarget] = useState<DataServiceTarget | null>(null)
  const [dialogKind, setDialogKind] = useState<'restart' | 'credentials'>('restart')
  const [passwordLength, setPasswordLength] = useState(0)
  const [sending, setSending] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const mounted = useRef(false)
  const submitting = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const username = useRef<HTMLInputElement>(null)
  const newPassword = useRef<HTMLInputElement>(null)
  const feedbackButton = useRef<HTMLButtonElement>(null)

  const target = targets?.find(row => row.id === selectedId) ?? (targets?.length === 1 ? targets[0] : undefined)
  const item = request?.collectorId === target?.id ? request : null
  const active = item ?? (target?.activeCommand ? track(target.activeCommand) : null)
  const waiting = pending(active)
  const canRestart = !!target?.online && target.ready && !target.activeCommand && !listError && !waiting && !sending &&
    (!active?.unconfirmed || Date.parse(target.lastSeenAt) > Date.parse(active.expiresAt))

  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  useEffect(() => {
    if (denied) return
    let alive = true, timer = 0
    const read = async (): Promise<void> => {
      try {
        const result = await window.api.dataService.list()
        if (!alive) return
        if (result.ok) {
          setTargets(result.value)
          setListError(null)
        } else if (result.error.code === 'forbidden') {
          setDenied(true)
          return
        } else setListError(result.error.message)
      } catch { if (alive) setListError('The Data Service control endpoint is unavailable.') }
      if (alive) timer = window.setTimeout(() => void read(), 10_000)
    }
    void read()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [denied, listRevision])

  const command = target?.activeCommand
  useEffect(() => {
    if (!command) return
    setRequest(prior => prior?.id === command.id || pending(prior) ? prior : track(command))
  }, [command])

  const commandId = active?.id, expiresAt = active?.expiresAt
  useEffect(() => {
    if (denied || !waiting || !commandId || !expiresAt) return
    let alive = true, timer = 0
    const read = async (): Promise<void> => {
      try {
        const result = await window.api.dataService.command(commandId)
        if (!alive) return
        if (result.ok && result.value.id === commandId) {
          const next = track(result.value)
          setRequest(next)
          if (!pending(next)) { setListRevision(value => value + 1); return }
        } else if (!result.ok && result.error.code === 'forbidden') {
          setDenied(true)
          return
        }
      } catch { /* The request may already have reached the collector. */ }
      if (!alive) return
      if (Date.now() >= Date.parse(expiresAt) + 3_000) {
        setRequest(current => current?.id === commandId ? { ...current, unconfirmed: true } : current)
        setListRevision(value => value + 1)
        return
      }
      timer = window.setTimeout(() => void read(), 2_000)
    }
    void read()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [denied, waiting, commandId, expiresAt])

  useEffect(() => {
    const modal = dialog.current
    if (!dialogTarget || !modal) return
    modal.showModal()
    return () => { if (modal.open) modal.close() }
  }, [dialogTarget])

  useEffect(() => {
    if (dialogTarget && (active || sending)) feedbackButton.current?.focus()
  }, [dialogTarget, active?.id, sending])

  function closeDialog(): void {
    if (input.current) input.current.value = ''
    if (newPassword.current) newPassword.current.value = ''
    setDialogTarget(null)
    setPasswordLength(0)
    setSubmitError(null)
  }

  function openDialog(kind: 'restart' | 'credentials'): void {
    if (!target || (!canRestart && !waiting)) return
    if (!waiting) setRequest(null)
    setSubmitError(null)
    setPasswordLength(0)
    setDialogKind(waiting ? active?.kind ?? 'restart' : kind)
    setDialogTarget(target)
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (submitting.current || !dialogTarget || !canRestart || target?.generation !== dialogTarget.generation || !input.current) return
    const field = input.current
    if (!field.value) return
    const changing = dialogKind === 'credentials'
    if (changing && (!target?.credentialRotation || !username.current?.value.trim() || !newPassword.current?.value)) return
    submitting.current = true
    setSending(true)
    setSubmitError(null)
    const inputValue = { collectorId: dialogTarget.id, generation: dialogTarget.generation, password: field.value }
    const result = changing
      ? window.api.dataService.changeCredentials({ ...inputValue, username: username.current?.value ?? '', newPassword: newPassword.current?.value ?? '' })
      : window.api.dataService.restart(inputValue)
    field.value = ''
    inputValue.password = ''
    if (newPassword.current) newPassword.current.value = ''
    setPasswordLength(0)
    try {
      const response = await result
      if (!mounted.current) return
      if (!response.ok) {
        if (response.error.code === 'forbidden') setDenied(true)
        else { setSubmitError(response.error.message); setListRevision(value => value + 1) }
      } else if ('command' in response.value) setRequest(track(response.value.command))
      else setRequest({ id: response.value.commandId, collectorId: dialogTarget.id, expiresAt: response.value.expiresAt, kind: dialogKind })
    } catch {
      if (mounted.current) { setSubmitError('Could not verify submission. Check Data Service status before trying again.'); setListRevision(value => value + 1) }
    } finally {
      submitting.current = false
      if (mounted.current) setSending(false)
    }
  }

  // The Production API must confirm the operator's permission before the card appears.
  if (denied || (mode === 'production' && !targets)) return null
  const status = active ? requestStatus(active) : null
  const label = sending ? 'Sending request…' : status?.label ?? (listError ? 'Control unavailable' : !targets ? 'Checking status…' :
    !targets.length ? 'Not enrolled' : !target ? 'Select Data Service' : !target.online ? 'Offline' : target.ready ? 'Ready' : 'Not ready')
  const detail = status?.detail ?? listError ?? (target ? heartbeat(target) : targets?.length === 0
    ? 'Set the restart password in the Data Service console and check that enrollment is complete.' : '')
  const tone = status?.tone ?? (canRestart ? 'good' : 'neutral')
  const showPassword = !sending && !active
  const targetChanged = !!dialogTarget && (target?.id !== dialogTarget.id || target.generation !== dialogTarget.generation)
  const changing = dialogKind === 'credentials'
  const steps = ['Request queued', 'Accepted by Data Service', changing ? 'Sign-in changed' : 'Restart confirmed']
  return <section className="data-service-control" aria-labelledby="data-service-title">
    <div className="data-service-control__header">
      <div className="data-service-control__identity">
        <span className="data-service-control__icon"><Server size={19} aria-hidden /></span>
        <div><h2 id="data-service-title">Data Service</h2>{target && <p>{target.hostname} · v{target.version}</p>}</div>
      </div>
      <span className="data-service-control__status" data-tone={tone} role="status">{label}</span>
    </div>
    {!!targets && targets.length > 1 && <label className="data-service-control__selection">Office computer
      <select value={target?.id ?? ''} disabled={waiting || sending} onChange={event => {
        setSelectedId(event.target.value || null); setRequest(null)
      }}>
        <option value="" disabled>Select an enrolled Data Service</option>
        {targets.map(row => <option key={row.id} value={row.id}>{row.hostname} · {row.id.slice(0, 8)}</option>)}
      </select>
    </label>}
    <div className="data-service-control__footer">
      <p>{sending ? 'Submitting the request.' : detail}</p>
      {target?.credentialRotation && !waiting && <button type="button" data-action="credentials" aria-haspopup="dialog" disabled={!canRestart} onClick={() => openDialog('credentials')}>
        Change Data Service sign-in
      </button>}
      <button type="button" data-action="restart" aria-haspopup="dialog" disabled={!canRestart && !waiting} onClick={() => openDialog('restart')}>
        <RotateCcw size={15} aria-hidden />{waiting ? (active?.kind === 'credentials' ? 'View sign-in change' : 'View restart status') : 'Restart Data Service'}
      </button>
    </div>
    {dialogTarget && <dialog className="network-dialog data-service-restart-dialog" ref={dialog} aria-labelledby="data-service-restart-title" aria-describedby="data-service-restart-target"
      onCancel={event => { event.preventDefault(); closeDialog() }}>
      <header><div><h2 id="data-service-restart-title">{changing ? 'Change Data Service sign-in' : 'Restart Data Service'}</h2><p id="data-service-restart-target">{dialogTarget.hostname} · {mode === 'production' ? 'Production' : 'Development API'}</p></div></header>
      {showPassword ? <form className="network-form network-form--single" onSubmit={event => void submit(event)} autoComplete="off">
        <p>{changing ? 'The new TCG Workspace account needs IT Full access to Network Monitor.' : 'Collection will pause briefly. Pending uploads will stay queued.'}</p>
        {changing && <>
          <label>New TCG Workspace username<input ref={username} autoComplete="off" maxLength={128} required /></label>
          <label>New TCG Workspace password<input ref={newPassword} type="password" autoComplete="new-password" maxLength={256} required /></label>
        </>}
        <label>Restart password<input ref={input} type="password" autoComplete="off" required
          aria-describedby="data-service-password-hint" onChange={event => setPasswordLength(event.target.value.length)} /></label>
        <p id="data-service-password-hint">Enter the password set on this Data Service.</p>
        {(submitError || !canRestart || targetChanged) && <p className="network-monitor__error" role="alert">{submitError ?? 'Data Service status changed. Close this dialog and check the current status.'}</p>}
        <div className="data-service-restart-dialog__actions">
          <button type="button" onClick={closeDialog}>Cancel</button>
          <button type="submit" className="network-monitor__primary" disabled={!passwordLength || !canRestart || targetChanged}>{changing ? 'Confirm sign-in change' : 'Confirm restart'}</button>
        </div>
      </form> : <>
        <div className="data-service-restart-dialog__result" data-tone={tone} role="status" aria-atomic="true"><strong>{label}</strong><p>{sending ? 'Submitting the request.' : detail}</p></div>
        {status && status.step >= 0 && <ol className="data-service-restart-dialog__steps" aria-label={changing ? 'Sign-in change progress' : 'Restart progress'}>{steps.map((step, index) =>
          <li key={step} data-complete={index < status.step || status.tone === 'good'} aria-current={index === status.step && waiting ? 'step' : undefined}>{step}</li>)}</ol>}
        <div className="data-service-restart-dialog__actions"><button ref={feedbackButton} type="button" onClick={closeDialog}>Close</button></div>
      </>}
    </dialog>}
  </section>
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, Check, CheckCircle2, ClipboardCopy, Clock3, Eye, EyeOff, Hand, Inbox, KeyRound, Mail, Monitor, PackageCheck, Phone, Search, UserRound, X } from 'lucide-react'
import type { ComputerAvailability, ComputerRequest } from '@shared/provisioning'
import type { EmailPasswordCheck } from '@shared/emailPasswordReset'
import type { AppError } from '@shared/types'
import * as api from '@renderer/state/assetApi'
import { useComputerUpdates } from '@renderer/state/computerUpdates'
import './ItComputerRequests.css'

type RequestStage = 'waiting' | 'progress' | 'ready' | 'done' | 'unable' | 'cancelled'
const stages: Record<RequestStage, string> = {
  waiting: 'Waiting to be picked', progress: 'In progress', ready: 'Ready for pickup', done: 'Completed', unable: 'Unable to complete', cancelled: 'Cancelled'
}
const stageOf = (request: ComputerRequest): RequestStage => request.status === 'REQUESTED'
  ? request.pickedBy ? 'progress' : 'waiting'
  : request.status === 'READY' ? 'ready' : request.status === 'FULFILLED' ? 'done' : request.status === 'UNABLE' ? 'unable' : 'cancelled'
// A date of birth is a calendar date: never shift it through a timezone.
const birthDate = (value: string): string => /^\d{4}-\d{2}-\d{2}$/.test(value)
  ? value.split('-').reverse().join('-') : 'Not available'
const requestedDate = (value: string): string => new Date(value).toLocaleString('en-GB', {
  timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
})

function ComputerPassword({ request }: { request: ComputerRequest }): React.JSX.Element {
  const [checked, setChecked] = useState<EmailPasswordCheck | null>(null)
  const [replacement, setReplacement] = useState<{ password: string; simulated: boolean } | null>(null)
  const [visible, setVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const password = replacement?.password || request.initialPassword
  const copy = async (): Promise<void> => {
    if (!password) return
    try { await navigator.clipboard.writeText(password); setCopied(true); setError('') }
    catch { setError('Copy failed. Show the password and copy it manually.') }
  }
  const check = async (): Promise<void> => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const result = await api.checkEmailPasswordProvider(request.emailAddress)
      if (result.ok) setChecked(result.value)
      else setError(result.error.detail || result.error.message)
    } catch { setError('The email provider could not be checked. Try again.') }
    finally { setBusy(false) }
  }
  const reset = async (): Promise<void> => {
    if (busy || !checked) return
    setBusy(true); setError('')
    try {
      const result = await api.resetEmailPassword({ address: checked.address, operationId: crypto.randomUUID(), mode: 'random' })
      if (!result.ok) setError(result.error.detail || result.error.message)
      else if (result.value.kind === 'changed') { setReplacement({ password: result.value.password, simulated: result.value.simulated }); setVisible(true); setChecked(null); setCopied(false) }
      else setError(result.value.message)
    } catch { setError('The reset result could not be confirmed. Check the mailbox before trying again.') }
    finally { setBusy(false) }
  }
  return <div className="computer-password">
    <span><KeyRound size={15} aria-hidden /> {replacement ? 'New email password' : 'Initial email password'}</span>
    {password ? <>
      <div className="computer-password__value"><code>{visible ? password : '••••••••••••••••'}</code>
        <button type="button" aria-label={visible ? 'Hide email password' : 'Show email password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>
        <button type="button" onClick={() => void copy()}><ClipboardCopy size={15} />{copied ? 'Copied' : 'Copy'}</button></div>
      {replacement ? <small>{replacement.simulated ? 'Simulation only: the mailbox password was not changed. ' : ''}Copy this new password now. It is shown only until you leave this request screen.</small>
        : <small>This is the original password from HR. If it has changed, reset the mailbox password.</small>}
    </> : <>
      <p>The initial password was not saved for this request. Verify the mailbox, then set a new password for IT setup.</p>
      {checked ? <div className="computer-password__verify"><strong>{checked.providerName}</strong><span>{checked.address}{checked.simulated ? ' · Simulation' : ''}</span>
        <button type="button" disabled={busy} onClick={() => void reset()}>{busy ? 'Resetting…' : 'Reset and show new password'}</button></div>
        : <button type="button" className="computer-password__check" disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Verify mailbox'}</button>}
    </>}
    {error ? <small className="computer-password__error" role="alert">{error}</small> : null}
  </div>
}

export function ItComputerRequests(): React.JSX.Element {
  const [stock, setStock] = useState<ComputerAvailability | null>(null)
  const [requests, setRequests] = useState<ComputerRequest[]>([])
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [unableId, setUnableId] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<AppError | null>(null)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | RequestStage>('waiting')
  const revision = useComputerUpdates(state => state.revision)
  const connected = useComputerUpdates(state => state.connected)
  const activity = useComputerUpdates(state => state.activity)
  const sequence = useRef(0)

  const reload = useCallback(async (quiet = false) => {
    const current = ++sequence.current
    if (!quiet) setLoading(true)
    try {
      const [available, inbox] = await Promise.all([api.computerAvailability(), api.computerRequests()])
      if (current !== sequence.current) return
      if (available.ok) setStock(available.value)
      if (inbox.ok) setRequests(inbox.value)
      setError(!available.ok ? available.error : !inbox.ok ? inbox.error : null)
    } catch { if (current === sequence.current) setError({ message: 'Connection interrupted. Requests will update automatically when reconnected.' }) }
    finally { if (current === sequence.current) setLoading(false) }
  }, [])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => { if (revision && connected) void reload(true) }, [revision, connected, reload])
  useEffect(() => { if (activity) setNotice(activity) }, [activity])
  useEffect(() => () => { sequence.current++ }, [])
  const locked = busy || loading
  const handle = async (id: number, action: 'pick' | 'ready' | 'fulfill' | 'unable'): Promise<void> => {
    setBusy(true)
    try {
      const result = await api.handleComputerRequest(id, action, action === 'unable' ? reason.trim() : undefined)
      if (!result.ok) { setError(result.error); return }
      setError(null); setUnableId(null); setReason('')
      setNotice(action === 'pick' ? `Request #${id} picked. Prepare the computer, then mark it ready for pickup.` : action === 'ready' ? `Request #${id} is ready for pickup. HR will be notified.` : action === 'fulfill' ? `Request #${id} completed. Employee details are ready in Email Template & Signature Builder.` : `Request #${id} updated.`)
      await reload()
    } catch { setError({ message: 'Could not update the request. Please try again when connected.' }) }
    finally { setBusy(false) }
  }

  const counts = requests.reduce((value, request) => { value[stageOf(request)]++; return value },
    { waiting: 0, progress: 0, ready: 0, done: 0, unable: 0, cancelled: 0 })
  const search = query.trim().toLowerCase()
  const visible = requests.filter(request => (filter === 'all' || stageOf(request) === filter) &&
    [request.employeeName, request.emailAddress, request.department, String(request.id)].some(value => value.toLowerCase().includes(search)))
  return <section className="computer-workspace" aria-label="New employee computer requests">
    <div className="computer-overview" aria-label="Computer stock overview">
      <div className="computer-metric computer-metric--blue"><span className="computer-metric__icon"><Monitor size={23} aria-hidden /></span>
        <div><span>Available in IT Asset</span><strong>{stock?.onHand ?? '—'}</strong><small>Computers in stock at IT</small></div>
      </div>
      <div className="computer-metric computer-metric--amber"><span className="computer-metric__icon"><Clock3 size={23} aria-hidden /></span>
        <div><span>Reserved for requests</span><strong>{stock?.reserved ?? '—'}</strong><small>Waiting, in progress or ready for pickup</small></div></div>
      <div className="computer-metric computer-metric--mint"><span className="computer-metric__icon"><PackageCheck size={23} aria-hidden /></span>
        <div><span>Available to request</span><strong>{stock?.available ?? '—'}</strong><small>IT Asset stock less active reservations</small></div></div>
    </div>
    {error ? <p className="computer-alert computer-alert--error" role="alert">{error.message}</p> : null}
    <div className="computer-notice" role="status">{notice ? <><CheckCircle2 size={16} aria-hidden /> {notice}</> : null}</div>
    <div className="computer-queue-heading">
      <div><span className="computer-eyebrow">EMPLOYEE ONBOARDING</span><h2>Requests from HR <span>{requests.length}</span></h2>
        <p>Pick, prepare, notify HR when ready, then complete the handover after collection. Record the assigned device in IT Asset so its availability stays accurate.</p></div>
      <span className={`computer-live${connected ? ' is-connected' : ''}`} role="status"><span />{connected ? 'Live updates' : 'Reconnecting…'}</span>
    </div>
    <div className="computer-toolbar">
      <div className="computer-filters" role="group" aria-label="Filter by request status">
        {(['all', 'waiting', 'progress', 'ready', 'done', 'unable', 'cancelled'] as const).map(stage =>
          <button type="button" key={stage} aria-pressed={filter === stage} className={`computer-filter computer-filter--${stage}`}
            onClick={() => setFilter(stage)}>{stage === 'all' ? 'All requests' : stage === 'waiting' ? 'Waiting' : stage === 'unable' ? 'Unable' : stages[stage]}
            <span>{stage === 'all' ? requests.length : counts[stage]}</span></button>)}
      </div>
      <label className="computer-search"><Search size={17} aria-hidden /><input type="search" aria-label="Search computer requests" placeholder="Search name, email or department…" value={query} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    <div className="computer-list-caption"><span>{loading ? 'Updating requests…' : `${visible.length} ${visible.length === 1 ? 'request' : 'requests'} shown`}</span><span>Oldest requests first</span></div>
    {!loading && visible.length === 0 ? <div className="computer-empty"><Inbox size={35} aria-hidden /><h3>{requests.length ? 'No matching requests' : 'No computer requests yet'}</h3>
      <p>{requests.length ? 'Try another name, department or status.' : 'New requests will appear here when HR submits them.'}</p>
      {requests.length ? <button className="computer-button" type="button" onClick={() => { setQuery(''); setFilter('all') }}>Clear filters</button> : null}</div> : null}
    <div className="computer-grid" aria-busy={loading}>
      {visible.map(request => {
        const stage = stageOf(request)
        const name = request.employeeName.replace(/^\[DEMO \d+\]\s*/, '')
        const initials = name.split(/\s+/).slice(0, 2).map(part => part[0]).join('')
        return <article className={`computer-card computer-card--${stage}`} key={request.id} aria-label={`Request ${request.id}: ${request.employeeName}`}>
          <div className="computer-card__top"><span className="computer-request-id">REQUEST #{String(request.id).padStart(3, '0')}</span>
            <span className={`computer-status computer-status--${stage}`}><span />{stages[stage]}</span></div>
          <header className="computer-person"><span className={`computer-avatar computer-avatar--${request.id % 5}`} aria-hidden>{initials}</span>
            <div><h3>{request.employeeName}</h3><span className="computer-department">{request.department}</span></div></header>
          <div className="computer-account"><div className="computer-account__label"><Mail size={15} aria-hidden /> EMAIL ACCOUNT</div>
            <p className="computer-email">{request.emailAddress}</p>
            <ComputerPassword request={request} />
          </div>
          <dl className="computer-person-details">
            <div><dt><Phone size={13} aria-hidden /> Phone number</dt><dd>{request.phone}</dd></div>
            <div><dt><CalendarDays size={13} aria-hidden /> Date of birth</dt><dd><time dateTime={request.birthDate}>{birthDate(request.birthDate)}</time></dd></div>
          </dl>
          <div className="computer-assignment"><UserRound size={16} aria-hidden /><div><span>{request.pickedBy ? 'Assigned to' : 'Assignment'}</span>
            <strong>{request.pickedBy?.displayName ?? (request.status === 'REQUESTED' ? 'Waiting for an IT owner' : 'No owner assigned')}</strong></div>
            {request.status === 'REQUESTED' && request.canPick ? <button type="button" className="computer-button computer-button--primary" disabled={locked} onClick={() => void handle(request.id, 'pick')}><Hand size={15} aria-hidden /> Pick <ArrowRight size={15} aria-hidden /></button> : null}
          </div>
          {request.failureReason ? <div className="computer-reason"><strong>Unable to complete</strong><p>{request.failureReason}</p></div> : null}
          {['REQUESTED', 'READY'].includes(request.status) && request.canResolve ? <div className="computer-actions">
            {request.status === 'REQUESTED' ? <button type="button" className="computer-button computer-button--complete" disabled={locked} onClick={() => void handle(request.id, 'ready')}><PackageCheck size={16} aria-hidden /> Mark ready for pickup</button>
              : <button type="button" className="computer-button computer-button--complete" disabled={locked} onClick={() => void handle(request.id, 'fulfill')}><Check size={16} aria-hidden /> Complete handover</button>}
            <button type="button" className="computer-button computer-button--danger" disabled={locked} onClick={() => { setUnableId(request.id); setReason('') }}>Unable to complete</button>
          </div> : null}
          {request.status === 'READY' ? <p className="computer-pickup-hint">Waiting for HR to collect from IT. Record the assigned device in IT Asset, then complete the handover after collection.</p> : null}
          {unableId === request.id && request.canResolve ? <form className="computer-unable" onSubmit={event => { event.preventDefault(); void handle(request.id, 'unable') }}>
            <label htmlFor={`computer-reason-${request.id}`}>Reason unable to complete</label><textarea id={`computer-reason-${request.id}`} required maxLength={500} value={reason} disabled={locked} onChange={event => setReason(event.target.value)} autoFocus />
            <div className="computer-actions"><button type="submit" className="computer-button computer-button--danger" disabled={locked || !reason.trim()}>Confirm unable to complete</button>
              <button type="button" className="computer-button" disabled={locked} onClick={() => { setUnableId(null); setReason('') }}><X size={14} aria-hidden /> Cancel</button></div>
          </form> : null}
          <footer className="computer-card__footer"><Clock3 size={12} aria-hidden /><span>Requested {requestedDate(request.requestedAt)}</span></footer>
        </article>
      })}
    </div>
  </section>
}

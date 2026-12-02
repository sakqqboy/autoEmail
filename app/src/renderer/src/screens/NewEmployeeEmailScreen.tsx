import { BackButton } from '@renderer/components/BackButton'
import { useCanOperate } from '@renderer/state/programAccess'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  KeyRound,
  LoaderCircle,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react'
import {
  MAX_ITEMS_PER_REQUEST,
  addressProblems,
  itemWording,
  statusWording,
  suggestAddress,
  type ComputerAvailability,
  type CreatedMailboxDetails,
  type NewProvisioningItem,
  type NewProvisioningRequest,
  type NotificationDraft,
  type ProviderMailboxList,
  type ProvisionResult,
  type ProvisioningEmployee,
  type ProvisioningItem,
  type ProvisioningPreview,
  type ProvisioningRequest,
  type ProvisioningServiceConnection,
  type ProvisioningServiceSettings,
  type ProvisioningSettings
} from '@shared/provisioning'
import type { AppError } from '@shared/types'
import { Button } from '@renderer/components/Button'
import { ErrorBanner } from '@renderer/components/primitives'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import * as api from '@renderer/state/assetApi'
import tcfDomainLogo from '../assets/portal/domain-tcf.png'
import iapfDomainLogo from '../assets/portal/domain-iapf.png'
import './NewEmployeeEmailScreen.css'

const DOMAIN_LOGOS: Record<string, string> = {
  'tokyoconsultingfirmthailand.com': tcfDomainLogo,
  'iapf-auditfirm.com': iapfDomainLogo
}

/**
 * Email for New Employee — HR's workflow from intake to handover.
 *
 * HR fills in who has joined, checks the address, opens the mailbox and hands
 * over the one-time password. The server says whether this person may operate
 * the workflow through `mayRequest` and `mayProvision` and checks it again on
 * every call. The screen hides what it must not offer; it decides nothing.
 *
 * ── The password is shown once, and this screen knows it ──────────────────
 *
 * The one-time passwords come back in the answer to the run and exist nowhere
 * else — not in the database, not in a later answer, not in a log. `RunResult`
 * below is where they are read, it says plainly that this is the only copy,
 * and nothing here writes them to storage of any kind. Closing the panel is
 * meant to be the end of them; that is the design, not an oversight.
 *
 * ── Provider credentials stay outside HR's renderer ─────────────────────
 *
 * THAI DATA and DirectAdmin both use encrypted server-side configuration
 * maintained by IT. Their secrets are never returned to this renderer.
 */
export function NewEmployeeEmailScreen(): React.JSX.Element {
  const canOperate = useCanOperate('new-employee-email')
  const closeModule = useNavigation((state) => state.closeModule)
  const backLabel = useModuleBackLabel()

  const [settings, setSettings] = useState<ProvisioningSettings | null>(null)
  const [requests, setRequests] = useState<ProvisioningRequest[]>([])
  const [error, setError] = useState<AppError | null>(null)
  const [loading, setLoading] = useState(true)
  const [pages, setPages] = useState(1)
  const [preparation, setPreparation] = useState<'checking' | 'ready' | 'failed' | 'denied'>('checking')
  const [preparationAttempt, setPreparationAttempt] = useState(0)
  const [domainChecks, setDomainChecks] = useState<Array<{
    serviceId: string; domain: string; state: 'checking' | 'ready' | 'failed'
  }>>([])
  // Keep the one-time handover above the lists: completion moves a card from
  // Waiting to Finished and unmounts it. A card-local result would be lost.
  const [results, setResults] = useState<ProvisionResult[]>([])
  const [resumeDraftId, setResumeDraftId] = useState<number | null>(null)
  const [editing, setEditing] = useState<{ requestId: number; itemId: number } | null>(null)
  const onResult = (result: ProvisionResult): void => setResults((current) => [...current, result])
  const onDetailsSaved = (updated: ProvisioningRequest): void => {
    setRequests((current) => current.map((request) => request.id === updated.id ? updated : request))
    setResults((current) => current.map((result) => result.request.id === updated.id
      ? { ...result, request: updated } : result))
  }
  const showError = useCallback((failure: AppError, operatorCredential = false) => {
    setError(provisioningAlert(failure, operatorCredential))
  }, [])

  const load = useCallback(async () => {
    const [config, lists] = await Promise.all([api.provisioningSettings(), Promise.all(
      Array.from({ length: pages }, (_, index) => api.provisioningRequests({ page: index + 1, pageSize: 50 }))
    )])
    if (config.ok) setSettings(config.value)
    else showError(config.error)
    const failed = lists.find((list) => !list.ok)
    if (failed && !failed.ok) showError(failed.error)
    else setRequests(lists.flatMap((list) => list.ok ? list.value : []))
    setLoading(false)
  }, [pages, showError])

  useEffect(() => {
    let cancelled = false
    setPreparation('checking')
    setDomainChecks([])
    const prepare = async (): Promise<void> => {
      try {
        const config = await api.provisioningSettings()
        if (cancelled) return
        if (!config.ok) { setPreparation('failed'); return }
        setSettings(config.value)
        if (!canOperate) { setPreparation('ready'); return }
        if (!config.value.mayRequest) { setPreparation('denied'); return }
        const services = servicesIn(config.value)
        setDomainChecks(services.map(({ serviceId, domain }) => ({ serviceId, domain, state: 'checking' })))
        const checks = await Promise.all(services.map(async (service) => {
          let ready = false
          try {
            // Resolves the current server credential and renews expired tokens.
            // Provider secrets never enter this screen.
            const result = await api.provisioningServiceConnection(service.serviceId)
            ready = result.ok && result.value.ready && result.value.state === 'READY'
          } catch { /* A bridge/network failure keeps the workflow closed. */ }
          if (!cancelled) setDomainChecks((current) => current.map((check) =>
            check.serviceId === service.serviceId ? { ...check, state: ready ? 'ready' : 'failed' } : check))
          return ready
        }))
        if (!cancelled) setPreparation(checks.every(Boolean) ? 'ready' : 'failed')
      } catch {
        if (!cancelled) setPreparation('failed')
      }
    }
    void prepare()
    return () => { cancelled = true }
  }, [preparationAttempt, canOperate])

  useEffect(() => {
    if (preparation === 'ready') void load()
  }, [load, preparation])

  return (
    <PageFrame
      back={{ label: backLabel, onClick: closeModule }}
      title="Email for New Employee"
      lede="Create a mailbox for a new employee from start to finish: enter the details, check the address, create it and hand over the password."
    >
      {preparation !== 'ready' ? <section className="prov-preparation" aria-label="Email system preparation"
        aria-busy={preparation === 'checking'}>
        <div role="status" aria-live="polite">
          {preparation === 'checking' ? <LoaderCircle className="prov-spin" size={24} aria-hidden /> : <AlertTriangle size={24} aria-hidden />}
          <h2>{preparation === 'checking' ? 'Preparing Email for New Employee…' :
            preparation === 'denied' ? 'Access unavailable' : 'Email system is not ready'}</h2>
          <p>{preparation === 'checking'
            ? 'Checking every domain and renewing expired tokens. Please wait before continuing.'
            : preparation === 'denied'
              ? 'Ask the system administrator to check your access to this program.'
              : 'Preparation could not be completed. Please contact IT to check the provider configuration or complete verification, then try again.'}</p>
          {domainChecks.map((check) => <p key={check.serviceId} className="prov-preparation__domain">
            {check.state === 'checking' ? <LoaderCircle className="prov-spin" size={16} aria-hidden /> :
              check.state === 'ready' ? <CheckCircle2 size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
            <span>@{check.domain} — {check.state === 'checking' ? 'Preparing…' : check.state === 'ready' ? 'Ready' : 'Needs attention'}</span>
          </p>)}
        </div>
        {preparation === 'failed' ? <Button onClick={() => setPreparationAttempt((attempt) => attempt + 1)}>
          <RefreshCw size={16} aria-hidden /> Check again
        </Button> : null}
      </section> : editing && canOperate ? <CreatedDetailsPage key={`${editing.requestId}-${editing.itemId}`}
        requestId={editing.requestId} itemId={editing.itemId}
        onBack={() => setEditing(null)} onSaved={onDetailsSaved} /> : <>
      {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} /> : null}

      {loading ? (
        <p className="prov-empty">
          <LoaderCircle className="prov-spin" size={16} aria-hidden /> Loading…
        </p>
      ) : null}

      {settings?.simulated ? (
        <p className="prov-note prov-note--warn">
          <AlertTriangle size={15} strokeWidth={2} aria-hidden />
          <span>
            This server is set to simulate the mail provider. Requests run through every step and{' '}
            <strong>no mailbox is actually opened.</strong>
          </span>
        </p>
      ) : null}

      {settings && !settings.mayRequest ? (
        <p className="prov-note">
          <AlertTriangle size={15} strokeWidth={2} aria-hidden />
          <span>
            Your department has view-only access. Ask IT for Full access to create or change mailbox requests.
          </span>
        </p>
      ) : null}

      {canOperate && settings?.mayRequest ? <RequestForm settings={settings} requests={requests} resumeDraftId={resumeDraftId}
        onRaised={load} onFailed={showError} onResult={onResult} /> : null}

      {results.map((result, index) => (
        <RunResult key={`${result.request.id}-${index}`} result={result}
          onEditDetails={(itemId) => setEditing({ requestId: result.request.id, itemId })}
          onClose={() => setResults((current) => current.filter((entry) => entry !== result))} />
      ))}

      {settings ? <RequestList heading="Requests to finish" empty="No unfinished requests." requests={requests.filter((request) =>
        ['DRAFT', 'SUBMITTED', 'APPROVED', 'PROCESSING', 'PARTIAL', 'FAILED'].includes(request.status))}
        settings={{...settings, mayRequest:canOperate && settings.mayRequest, mayProvision:canOperate && settings.mayProvision}} onChanged={load} onFailed={showError} onResult={onResult}
        onEditDraft={(id) => setResumeDraftId(id)} /> : null}

      {settings ? <FinishedThisMonth requests={requests} settings={settings} onFailed={showError}
        onEditDetails={(requestId, itemId) => { if(canOperate) setEditing({ requestId, itemId }) }} /> : null}
      {requests.length === pages * 50 ? <Button disabled={loading} onClick={() => { setLoading(true); setPages((value) => value + 1) }}>Load older requests</Button> : null}
      </>}
    </PageFrame>
  )
}

function CreatedDetailsPage({ requestId, itemId, onBack, onSaved }: {
  requestId: number
  itemId: number
  onBack: () => void
  onSaved: (request: ProvisioningRequest) => void
}): React.JSX.Element {
  const [item, setItem] = useState<ProvisioningItem | null>(null)
  const [form, setForm] = useState<CreatedMailboxDetails | null>(null)
  const [available, setAvailable] = useState<ComputerAvailability | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let cancelled = false
    void Promise.all([api.provisioningRequest(requestId), api.computerAvailability()]).then(([request, stock]) => {
      if (cancelled) return
      if (!request.ok) setError(request.error.message)
      else {
        const found = request.value.items.find((entry) => entry.id === itemId && entry.status === 'CREATED')
        if (!found) setError('This created mailbox could not be found.')
        else {
          setItem(found)
          setForm({ jobTitle: found.jobTitle, department: found.department, startDate: found.startDate,
            birthDate: found.birthDate, phone: found.phone, computerChoice: found.computerChoice ?? 'EXISTING' })
        }
      }
      if (stock.ok) setAvailable(stock.value)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [requestId, itemId])

  const save = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!form || saving) return
    setSaving(true)
    setSaved(false)
    setError('')
    const answer = await api.updateCreatedMailboxDetails(requestId, itemId, form)
    setSaving(false)
    if (!answer.ok) { setError(answer.error.message); return }
    onSaved(answer.value)
    setItem(answer.value.items.find((entry) => entry.id === itemId) ?? null)
    setSaved(true)
    const stock = await api.computerAvailability()
    if (stock.ok) setAvailable(stock.value)
  }

  const choiceLocked = Boolean(item?.computerRequestStatus &&
    (item.computerRequestStatus !== 'REQUESTED' || item.computerRequestPicked))
  return <section className="prov-details-page" aria-label="New employee detail">
    <header><BackButton priority={10} className="portal-back-position" label="email results" onClick={onBack}/><span>NEW EMPLOYEE / DETAIL</span><h2>{item?.displayName ?? 'Detail'}</h2>
      <p>{item?.address ?? 'Loading mailbox…'}</p></header>
    {loading ? <p className="prov-empty"><LoaderCircle className="prov-spin" size={16} aria-hidden /> Loading details…</p> : null}
    {error ? <p className="prov-note prov-note--warn" role="alert"><AlertTriangle size={16} aria-hidden />{error}</p> : null}
    {saved ? <p className="prov-details-page__saved" role="status"><CheckCircle2 size={16} aria-hidden /> Detail saved.</p> : null}
    {form && item ? <form onSubmit={(event) => void save(event)}>
      <p className="prov-details-page__hint">This record belongs to the new mailbox. The employee does not need to exist in the company directory yet.</p>
      <div className="prov-details-page__grid">
        <label className="prov-field"><span>Position</span><input maxLength={120} value={form.jobTitle ?? ''} disabled={saving}
          onChange={(event) => setForm({ ...form, jobTitle: event.target.value })} /></label>
        <label className="prov-field"><span>Department {form.computerChoice === 'REQUEST_IT' ? <b>Required for IT request</b> : null}</span>
          <input maxLength={120} required={form.computerChoice === 'REQUEST_IT'} value={form.department ?? ''} disabled={saving}
            onChange={(event) => setForm({ ...form, department: event.target.value })} /></label>
        <label className="prov-field"><span>Start date</span><input type="date" value={form.startDate ?? ''} disabled={saving}
          onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></label>
        <label className="prov-field"><span>Date of birth {form.computerChoice === 'REQUEST_IT' ? <b>Required for IT request</b> : null}</span>
          <input type="date" required={form.computerChoice === 'REQUEST_IT'} value={form.birthDate ?? ''} disabled={saving}
            onChange={(event) => setForm({ ...form, birthDate: event.target.value })} /></label>
        <label className="prov-field"><span>Phone {form.computerChoice === 'REQUEST_IT' ? <b>Required for IT request</b> : null}</span>
          <input type="tel" maxLength={40} required={form.computerChoice === 'REQUEST_IT'} value={form.phone ?? ''} disabled={saving}
            onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
      </div>
      <fieldset className="prov-details-page__computer"><legend>Computer for this employee</legend>
        <label><input type="radio" name="created-computer-choice" checked={form.computerChoice === 'EXISTING'} disabled={saving || choiceLocked}
          onChange={() => setForm({ ...form, computerChoice: 'EXISTING' })} /> Already has a computer</label>
        <label><input type="radio" name="created-computer-choice" checked={form.computerChoice === 'REQUEST_IT'}
          disabled={saving || choiceLocked || (!item.computerRequestStatus && available?.available === 0)}
          onChange={() => setForm({ ...form, computerChoice: 'REQUEST_IT' })} /> Request a computer from IT</label>
        <small>{choiceLocked ? `IT request: ${item.computerRequestStatus?.toLowerCase()}. Contact IT to change this choice.` :
          form.computerChoice === 'REQUEST_IT' && !item.computerRequestStatus
            ? 'Saving will create an IT request and reserve one available computer. The one-time email password cannot be added to this later request; reset it with the mail provider if IT needs it.'
            : available ? `${available.available} computer${available.available === 1 ? '' : 's'} available to request.` :
              'IT availability will be checked when you save.'}</small>
      </fieldset>
      <footer><Button type="submit" variant="primary" disabled={saving}
        icon={saving ? <LoaderCircle className="prov-spin" size={15} aria-hidden /> : <Check size={15} aria-hidden />}>
        {saving ? 'Saving…' : 'Save detail'}</Button></footer>
    </form> : null}
  </section>
}

/** Installed servers from before the two-domain update still answer one service. */
function servicesIn(settings: ProvisioningSettings): ProvisioningServiceSettings[] {
  if (Array.isArray(settings.services) && settings.services.length > 0) return settings.services
  return [{
    serviceId: settings.serviceId,
    domain: settings.domain,
    webmailUrl: settings.webmailUrl,
    providerName: 'THAI DATA',
    simulated: settings.simulated,
    requiresOperatorCredential: false,
    credentialConfigured: false,
    credentialStrategy: 'STORED_CONFIGURATION',
    credentialLabel: 'IT-managed provider configuration',
    credentialPlaceholder: '',
    credentialHint: 'IT manages this in Configuration Reminders.',
    passwordChangeRequired: true
  }]
}

function serviceFor(settings: ProvisioningSettings, serviceId: string): ProvisioningServiceSettings {
  return servicesIn(settings).find((service) => service.serviceId === serviceId) ?? servicesIn(settings)[0]!
}

function isDirectAdmin(service: ProvisioningServiceSettings): boolean {
  return service.providerName.toLowerCase() === 'directadmin' ||
    service.credentialStrategy === 'DIRECTADMIN_LOGIN_KEY'
}

// ── raising a request ─────────────────────────────────────────────────────

interface Draft extends NewProvisioningItem {
  /** Local only, so React has a key that survives a row being removed. */
  key: string
}

const emptyRow = (): Draft => ({ key: crypto.randomUUID(), address: '', displayName: '' })

/**
 * The form.
 *
 * The address is the operator's to decide. Picking somebody from the directory
 * fills the name and offers the address the company's convention would give
 * them — and it is only ever offered: the field is filled once, while it is
 * still empty, and never overwritten afterwards. HR owns that convention,
 * including its exceptions, and a form that kept "correcting" a deliberate
 * choice would be fought with rather than used.
 */
function RequestForm({
  settings,
  requests,
  resumeDraftId,
  onRaised,
  onFailed,
  onResult
}: {
  settings: ProvisioningSettings
  requests: ProvisioningRequest[]
  resumeDraftId: number | null
  onRaised: () => Promise<void>
  onFailed: (error: AppError, operatorCredential?: boolean) => void
  onResult: (result: ProvisionResult) => void
}): React.JSX.Element {
  const [rows, setRows] = useState<Draft[]>([emptyRow()])
  const [draftId, setDraftId] = useState<number | null>(null)
  const [preview, setPreview] = useState<ProvisioningPreview | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [connection, setConnection] = useState<ProvisioningServiceConnection | null>(null)
  const [computers, setComputers] = useState<ComputerAvailability | null>(null)
  const [checkingConnection, setCheckingConnection] = useState(false)
  const services = servicesIn(settings)
  const [serviceId, setServiceId] = useState('')
  const service = serviceId ? serviceFor(settings, serviceId) : null
  const domain = service?.domain ?? ''

  useEffect(() => {
    if (resumeDraftId === null) return
    const draft = requests.find((request) => request.id === resumeDraftId && request.status === 'DRAFT')
    if (!draft) return
    setDraftId(draft.id)
    setSubmitted(false)
    setServiceId(draft.serviceId)
    setRows(draft.items.map((item) => ({
      key: crypto.randomUUID(), address: item.address, displayName: item.displayName,
      employeeRef: item.employeeRef, jobTitle: item.jobTitle, department: item.department,
      startDate: item.startDate, computerChoice: item.computerChoice, phone: item.phone,
      birthDate: item.birthDate
    })))
    setPreview(null)
    setConnection(null)
    void api.provisioningServiceConnection(draft.serviceId).then((answer) => {
      if (answer.ok) setConnection(answer.value)
    })
  // Reload only when HR explicitly chooses another draft, not after each list refresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeDraftId])

  useEffect(() => {
    if (draftId === null) return
    const saved = requests.find((request) => request.id === draftId)
    if (saved?.status !== 'CANCELLED') return
    setDraftId(null)
    setSubmitted(false)
    setPreview(null)
    setRows([emptyRow()])
    setServiceId('')
    setComputers(null)
  }, [draftId, requests])

  const change = (key: string, patch: Partial<Draft>): void => {
    setPreview(null)
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  const problemsFor = (row: Draft): string[] =>
    row.address.trim() === '' && row.displayName.trim() === '' ? [] : addressProblems(row.address, domain)

  const filled = rows.filter((row) => row.address.trim() !== '' || row.displayName.trim() !== '')
  const computerRequests = filled.filter((row) => row.computerChoice === 'REQUEST_IT')
  const computersReady = filled.every((row) => row.computerChoice === 'EXISTING' ||
    (row.computerChoice === 'REQUEST_IT' && Boolean(row.phone?.trim()) && Boolean(row.department?.trim()) && Boolean(row.birthDate))) &&
    (computerRequests.length === 0 || (computers !== null && computerRequests.length <= computers.available))
  const ready =
    service !== null &&
    filled.length > 0 &&
    filled.every((row) => row.displayName.trim() !== '' && addressProblems(row.address, domain).length === 0)

  const body = (): NewProvisioningRequest => {
    if (!service) throw new Error('Choose an email domain before checking the request.')
    return {
      serviceId: service.serviceId,
      items: filled.map(({ key: _key, ...item }) => ({
        ...item,
        address: item.address.trim(),
        displayName: item.displayName.trim()
      }))
    }
  }

  const testConnection = async (chosen: ProvisioningServiceSettings): Promise<void> => {
    setCheckingConnection(true)
    setConnection(null)
    const checked = await api.provisioningServiceConnection(chosen.serviceId)
    setCheckingConnection(false)
    if (!checked.ok) {
      onFailed(checked.error)
      return
    }
    setConnection(checked.value)
  }

  /** Saves the draft — creating it the first time, replacing it after — and dry-runs it. */
  const check = async (): Promise<void> => {
    setBusy(true)
    const saved = draftId === null
      ? await api.createProvisioningRequest(body())
      : await api.updateProvisioningRequest(draftId, body())
    if (!saved.ok) {
      setBusy(false)
      onFailed(saved.error, Boolean(service?.requiresOperatorCredential))
      return
    }
    setDraftId(saved.value.id)
    const dry = await api.previewProvisioningRequest(saved.value.id)
    setBusy(false)
    if (!dry.ok) {
      onFailed(dry.error, Boolean(service?.requiresOperatorCredential))
      return
    }
    setPreview(dry.value)
    const stock = await api.computerAvailability()
    if (stock.ok) setComputers(stock.value)
    else onFailed(stock.error)
    await onRaised()
  }

  const createNow = async (): Promise<void> => {
    if (draftId === null) return
    setBusy(true)
    if (!submitted) {
      const updated = await api.updateProvisioningRequest(draftId, body())
      if (!updated.ok) {
        setBusy(false)
        onFailed(updated.error)
        return
      }
      const sent = await api.submitProvisioningRequest(draftId)
      if (!sent.ok) {
        setBusy(false)
        onFailed(sent.error, Boolean(service?.requiresOperatorCredential))
        return
      }
      setSubmitted(true)
    }
    const result = await api.provisionRequest(draftId)
    setBusy(false)
    if (!result.ok) {
      onFailed(result.error, Boolean(service?.requiresOperatorCredential))
      return
    }
    onResult(result.value)
    setRows([emptyRow()])
    setServiceId('')
    setDraftId(null)
    setPreview(null)
    setSubmitted(false)
    setConnection(null)
    setComputers(null)
    await onRaised()
  }

  return (
    <section className="prov-form" aria-label="Create company mailboxes">
      <fieldset className="prov-domain-picker" disabled={busy || draftId !== null}>
        <legend>1. Choose the email domain</legend>
        <p>The form appears after you choose. Each provider shows only the fields it uses.</p>
        <div className="prov-domain-picker__options">
          {services.map((option) => {
            const chosen = option.serviceId === serviceId
            const logo = DOMAIN_LOGOS[option.domain.toLowerCase()]
            return <button type="button" key={option.serviceId}
              className={chosen ? 'is-chosen' : ''}
              aria-pressed={chosen}
              onClick={() => {
                setPreview(null)
                setServiceId(option.serviceId)
                setRows([emptyRow()])
                setConnection(null)
                void testConnection(option)
              }}>
              {logo ? <img className="prov-domain-picker__logo" src={logo} alt="" aria-hidden="true" /> : null}
              <span className="prov-domain-picker__copy">
                <span>@{option.domain}</span>
                <strong>{option.providerName}</strong>
                <small>{isDirectAdmin(option)
                  ? 'Mailbox username + employee name for handover'
                  : 'Mailbox display name + full email address'}</small>
              </span>
            </button>
          })}
        </div>
        {service ? <div className={`prov-connection${connection?.ready ? ' prov-connection--ready' : connection && connection.state !== 'CREDENTIAL_REQUIRED' ? ' prov-connection--failed' : ''}`}>
          <div className="prov-connection__status">
            {checkingConnection ? <LoaderCircle className="prov-spin" size={17} aria-hidden /> : connection?.ready ? <CheckCircle2 size={17} aria-hidden /> : <AlertTriangle size={17} aria-hidden />}
            <div>
              <strong>{checkingConnection ? 'CHECKING PROVIDER CONNECTION' : connection?.ready ? 'READY TO CREATE' : 'FAIL! CONTACT IT DEPARTMENT'}</strong>
              <span>{checkingConnection
                ? 'Verifying the provider without displaying the saved credential.'
                : connection?.ready
                  ? `${service.providerName} connection verified${connection.mailboxCount === null ? '' : ` · ${connection.mailboxCount} mailboxes found`}`
                  : 'The saved provider configuration could not be verified.'}</span>
            </div>
          </div>
          {!checkingConnection ? <Button size="sm" icon={<RefreshCw size={14} aria-hidden />}
            onClick={() => void testConnection(service)}>Test connection</Button> : null}
        </div> : null}
        {draftId !== null ? <small className="prov-domain-picker__fixed">The domain is fixed after the draft has been checked.</small> : null}
      </fieldset>

      {service ? <>
      <div className="prov-form__section-title">
        <span>2. Enter the required details</span>
        <small>@{service.domain} · {service.providerName}</small>
      </div>
      <p className="prov-form__requirements">
        {isDirectAdmin(service)
          ? 'DirectAdmin needs the mailbox username. TCF Connect fills the password, confirmation, quota and send limit automatically; the employee name is kept for the handover record.'
          : 'THAI DATA needs the mailbox display name and full email address. Start date, department and position are optional HR record details.'}
      </p>
      <div className="prov-rows">
        {rows.map((row, index) => (
          <PersonRow
            key={row.key}
            row={row}
            index={index}
            service={service}
            problems={problemsFor(row)}
            disabled={busy}
            onChange={(patch) => change(row.key, patch)}
            onRemove={rows.length > 1 ? () => { setPreview(null); setRows((current) => current.filter((other) => other.key !== row.key)) } : undefined}
          />
        ))}
      </div>

      <div className="prov-form__tools">
        <Button
          size="sm"
          icon={<Plus size={14} strokeWidth={2.2} aria-hidden />}
          disabled={busy || rows.length >= MAX_ITEMS_PER_REQUEST}
          onClick={() => {
            setPreview(null)
            setRows((current) => [...current, emptyRow()])
          }}
        >
          Add another person
        </Button>
        <span className="prov-form__count">
          {filled.length} of {MAX_ITEMS_PER_REQUEST}
        </span>
      </div>

      {preview ? <PreviewPanel preview={preview} /> : null}

      {preview?.ready ? <section className="prov-computers" aria-label="Computer for each new employee">
        <h3>3. Computer for each new employee</h3>
        <p>Choose whether each employee already has a computer or needs one from IT. IT Asset has <strong>{computers?.onHand ?? '—'}</strong> computers in stock; <strong>{computers?.available ?? '—'}</strong> available after existing requests.</p>
        {filled.map((row) => <div className="prov-computers__person" key={row.key}>
          <strong>{row.displayName} · {row.address}</strong>
          <div className="prov-computers__choices">
            <label><input type="radio" name={`computer-${row.key}`} checked={row.computerChoice === 'EXISTING'} disabled={busy}
              onChange={() => setRows((current) => current.map((item) => item.key === row.key ? { ...item, computerChoice: 'EXISTING' } : item))} /> Already has a computer</label>
            <label><input type="radio" name={`computer-${row.key}`} checked={row.computerChoice === 'REQUEST_IT'}
              disabled={busy || computers === null || (row.computerChoice !== 'REQUEST_IT' && computerRequests.length >= computers.available)}
              onChange={() => setRows((current) => current.map((item) => item.key === row.key ? { ...item, computerChoice: 'REQUEST_IT' } : item))} /> Request a computer from IT</label>
          </div>
          {row.computerChoice === 'REQUEST_IT' ? <div className="prov-computers__details">
            <label className="prov-field"><span>Phone number <b>Required</b></span><input type="tel" value={row.phone ?? ''} maxLength={40} disabled={busy}
              onChange={(event) => setRows((current) => current.map((item) => item.key === row.key ? { ...item, phone: event.target.value } : item))} /></label>
            <label className="prov-field"><span>Department <b>Required</b></span><input value={row.department ?? ''} maxLength={120} disabled={busy}
              onChange={(event) => setRows((current) => current.map((item) => item.key === row.key ? { ...item, department: event.target.value } : item))} /></label>
            <label className="prov-field"><span>Date of birth <b>Required</b></span><input type="date" value={row.birthDate ?? ''} disabled={busy}
              onChange={(event) => setRows((current) => current.map((item) => item.key === row.key ? { ...item, birthDate: event.target.value } : item))} /></label>
          </div> : null}
        </div>)}
        {computers?.available === 0 ? <p className="prov-note prov-note--warn">No computers are available to request from IT. Choose “Already has a computer” or ask IT to update its count.</p> : null}
      </section> : null}

      <div className="prov-form__actions">
        <Button disabled={!ready || busy || !connection?.ready || submitted} onClick={() => void check()}>
          {busy ? 'Checking…' : preview ? 'Check again' : 'Check'}
        </Button>
        <Button
          variant="gold"
          icon={<Mail size={15} strokeWidth={1.9} aria-hidden />}
          disabled={busy || draftId === null || !preview?.ready || !connection?.ready || !computersReady}
          onClick={() => void createNow()}
        >
          {busy ? 'Creating mailboxes…' : 'Create mailboxes now'}
        </Button>
        <span className="prov-form__hint">
          Check the information, then create it here. There is no separate waiting queue.
        </span>
      </div>
      </> : <p className="prov-domain-picker__prompt">Choose one of the two domains to continue.</p>}
    </section>
  )
}

function PersonRow({
  row,
  index,
  service,
  problems,
  disabled,
  onChange,
  onRemove
}: {
  row: Draft
  index: number
  service: ProvisioningServiceSettings
  problems: string[]
  disabled: boolean
  onChange: (patch: Partial<Draft>) => void
  onRemove?: () => void
}): React.JSX.Element {
  const domain = service.domain
  const directAdmin = isDirectAdmin(service)
  const suffix = `@${domain}`
  const mailboxUsername = row.address.toLowerCase().endsWith(suffix.toLowerCase())
    ? row.address.slice(0, -suffix.length)
    : row.address
  /** Fills the address only while it is empty — see the note on `RequestForm`. */
  const took = (employee: ProvisioningEmployee): void => {
    const suggested = suggestAddress(employee.displayName, domain)
    onChange({
      displayName: employee.displayName,
      employeeRef: employee.employeeCode ?? employee.tcgUserId,
      employeeUserId: employee.userId,
      department: employee.department,
      ...(row.address.trim() === '' && suggested ? { address: suggested } : {})
    })
  }

  return (
    <div className="prov-row">
      <span className="prov-row__no mono">{index + 1}</span>

      <div className={`prov-row__fields${directAdmin ? ' prov-row__fields--directadmin' : ''}`}>
        <label className="prov-field">
          <span>{directAdmin ? 'Employee name (handover record)' : 'Name on the mailbox'} <b>Required</b></span>
          <div className="prov-row__name">
            <input
              value={row.displayName}
              maxLength={120}
              disabled={disabled}
              placeholder="Marisa Samakkasettakorn"
              onChange={(event) => onChange({ displayName: event.target.value })}
              onBlur={() => {
                if (row.address.trim() !== '') return
                const suggested = suggestAddress(row.displayName, domain)
                if (suggested) onChange({ address: suggested })
              }}
            />
            <EmployeePicker disabled={disabled} onPick={took} />
          </div>
        </label>

        <label className="prov-field">
          <span>{directAdmin ? 'Mailbox username' : 'Email address'} <b>Required</b></span>
          {directAdmin ? <div className="prov-address-parts">
            <input
              className={problems.length > 0 ? 'is-wrong' : undefined}
              value={mailboxUsername}
              maxLength={64}
              disabled={disabled}
              placeholder="S.Marisa"
              spellCheck={false}
              onChange={(event) => onChange({ address: event.target.value ? `${event.target.value}@${domain}` : '' })}
            />
            <span>@{domain}</span>
          </div> : <input
            className={problems.length > 0 ? 'is-wrong' : undefined}
            value={row.address}
            maxLength={254}
            disabled={disabled}
            placeholder={`S.Marisa@${domain}`}
            spellCheck={false}
            onChange={(event) => onChange({ address: event.target.value })}
          />}
        </label>

        {!directAdmin ? <><label className="prov-field prov-field--narrow">
          <span>Starts (optional)</span>
          <input
            type="date"
            value={row.startDate ?? ''}
            disabled={disabled}
            onChange={(event) => onChange({ startDate: event.target.value || null })}
          />
        </label>
        <label className="prov-field">
          <span>Department (optional)</span>
          <input value={row.department ?? ''} maxLength={120} disabled={disabled}
            onChange={(event) => onChange({ department: event.target.value || null })} />
        </label>
        <label className="prov-field">
          <span>Position (optional)</span>
          <input value={row.jobTitle ?? ''} maxLength={120} disabled={disabled}
            onChange={(event) => onChange({ jobTitle: event.target.value || null })} />
        </label></> : null}
      </div>

      {onRemove ? (
        <button type="button" className="prov-row__remove" disabled={disabled} onClick={onRemove} aria-label={`Remove line ${index + 1}`}>
          <Trash2 size={15} strokeWidth={1.9} aria-hidden />
        </button>
      ) : (
        <span className="prov-row__remove prov-row__remove--none" />
      )}

      {problems.length > 0 ? (
        <ul className="prov-row__problems">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/**
 * Finding somebody in the company directory.
 *
 * Optional, deliberately. On the day before somebody starts, TCG Workspace has
 * often not been told about them yet — that is the ordinary case for this
 * program, not an error — so the name can always simply be typed.
 */
function EmployeePicker({
  disabled,
  onPick
}: {
  disabled: boolean
  onPick: (employee: ProvisioningEmployee) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<ProvisioningEmployee[] | null>(null)
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    if (!open || q.trim().length < 2) {
      setFound(null)
      return
    }
    setSearching(true)
    const timer = window.setTimeout(async () => {
      const result = await api.provisioningEmployees(q.trim())
      setSearching(false)
      setFound(result.ok ? result.value : [])
    }, 250)
    return () => {
      window.clearTimeout(timer)
      setSearching(false)
    }
  }, [q, open])

  return (
    <div className="prov-picker">
      <button
        type="button"
        className="prov-picker__open"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <Search size={14} strokeWidth={2} aria-hidden />
        Directory
      </button>

      {open ? (
        <div className="prov-picker__panel">
          <input
            autoFocus
            value={q}
            placeholder="Name or employee code"
            onChange={(event) => setQ(event.target.value)}
          />
          {searching ? <p className="prov-picker__hint">Searching…</p> : null}
          {found?.length === 0 && !searching ? (
            <p className="prov-picker__hint">
              Nobody by that name yet. Type the name into the form instead — somebody who has not been added to
              the directory can still have a mailbox.
            </p>
          ) : null}
          <ul className="prov-picker__list">
            {(found ?? []).map((employee) => (
              <li key={employee.userId}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(employee)
                    setOpen(false)
                    setQ('')
                  }}
                >
                  <span>{employee.displayName}</span>
                  <span className="mono">{employee.employeeCode ?? '—'}</span>
                  <span className="prov-picker__dept">{employee.department ?? 'No department'}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function PreviewPanel({ preview }: { preview: ProvisioningPreview }): React.JSX.Element {
  return (
    <div className="prov-preview">
      <h3>
        {preview.ready ? <Check size={15} strokeWidth={2.4} aria-hidden /> : <AlertTriangle size={15} strokeWidth={2} aria-hidden />}
        {preview.ready ? 'Checked — nothing created yet' : 'Something needs looking at'}
      </h3>
      <ul>
        {preview.lines.map((line) => (
          <li key={line.lineNo}>
            <span className="mono">{line.address}</span>
            {line.problems.map((problem) => (
              <span key={problem} className="prov-preview__bad">{problem}</span>
            ))}
            {line.warnings.map((warning) => (
              <span key={warning} className="prov-preview__warn">{warning}</span>
            ))}
            {line.problems.length === 0 && line.warnings.length === 0 ? (
              <span className="prov-preview__ok">Ready</span>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="prov-preview__foot">
        {preview.checkedAgainstProvider
          ? 'Checked against the mail provider’s own list of mailboxes.'
          : 'The saved provider configuration could not be checked. Contact the IT department.'}
      </p>
    </div>
  )
}

function provisioningAlert(error: AppError, operatorCredential = false): AppError {
  const code = error.detail?.match(/^[A-Z_]+/)?.[0] ?? ''
  const userCanCorrect = code === 'VALIDATION_ERROR' || code === 'CONFLICT' ||
    (code === 'UNAUTHORIZED' && operatorCredential)
  if (userCanCorrect) {
    return {
      message: error.message,
      detail: [
        'Check the value, use the format shown beside the field, then try again.',
        error.detail
      ].filter(Boolean).join(' · ')
    }
  }
  if (['INTERNAL_ERROR', 'DIRECTORY_UNAVAILABLE', 'UNREACHABLE', 'UNAUTHORIZED'].includes(code) ||
      /provider|directadmin|login key|credential|server/i.test(error.message)) {
    return {
      message: 'เกิดข้อผิดพลาดสำคัญกรุณาติดต่อฝ่ายไอที',
      detail: [error.message, error.detail].filter(Boolean).join(' · ')
    }
  }
  return error
}

interface FinishedMailbox {
  requestId: number
  itemId: number
  address: string
  displayName: string
  createdBy: string
  provisionedAt: string
}

function FinishedThisMonth({
  requests,
  settings,
  onFailed,
  onEditDetails
}: {
  requests: ProvisioningRequest[]
  settings: ProvisioningSettings
  onFailed: (error: AppError, operatorCredential?: boolean) => void
  onEditDetails: (requestId: number, itemId: number) => void
}): React.JSX.Element {
  const [lists, setLists] = useState<Record<string, ProviderMailboxList | null>>({})
  const [loadingService, setLoadingService] = useState<string | null>(null)
  const services = servicesIn(settings)
  const monthStart = useMemo(() => {
    const today = new Date()
    return new Date(today.getFullYear(), today.getMonth(), 1)
  }, [])
  const nextMonth = useMemo(
    () => new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1),
    [monthStart]
  )

  const byService = useMemo(() => {
    const result = new Map<string, FinishedMailbox[]>()
    for (const service of services) result.set(service.serviceId, [])
    for (const request of requests) {
      const bucket = result.get(request.serviceId) ?? []
      for (const item of request.items) {
        if (item.status !== 'CREATED' || !item.provisionedAt) continue
        const when = new Date(item.provisionedAt)
        if (when < monthStart || when >= nextMonth) continue
        bucket.push({
          requestId: request.id,
          itemId: item.id,
          address: item.address,
          displayName: item.displayName,
          createdBy: request.reviewedBy?.displayName ?? request.requestedBy.displayName,
          provisionedAt: item.provisionedAt
        })
      }
      result.set(request.serviceId, bucket)
    }
    for (const values of result.values()) {
      values.sort((left, right) => Date.parse(right.provisionedAt) - Date.parse(left.provisionedAt))
    }
    return result
  }, [monthStart, nextMonth, requests, services])

  const viewAll = async (service: ProvisioningServiceSettings): Promise<void> => {
    if (lists[service.serviceId]) {
      setLists((current) => ({ ...current, [service.serviceId]: null }))
      return
    }
    setLoadingService(service.serviceId)
    const found = await api.providerMailboxes(service.serviceId)
    setLoadingService(null)
    if (!found.ok) {
      onFailed(found.error)
      return
    }
    setLists((current) => ({ ...current, [service.serviceId]: found.value }))
  }

  const monthLabel = monthStart.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  return <section className="prov-finished" aria-label={`Successfully created mailboxes in ${monthLabel}`}>
    <header className="prov-finished__head">
      <div><span>Finished</span><h2>Successfully created this month</h2></div>
      <strong>{monthLabel}</strong>
    </header>
    <div className="prov-finished__domains">
      {services.map((service) => {
        const entries = byService.get(service.serviceId) ?? []
        const providerList = lists[service.serviceId]
        return <article className="prov-finished-domain" key={service.serviceId}>
          <header>
            <div>
              {DOMAIN_LOGOS[service.domain.toLowerCase()] ? <img src={DOMAIN_LOGOS[service.domain.toLowerCase()]} alt="" aria-hidden="true" /> : null}
              <div><h3>@{service.domain}</h3><span>{entries.length} created this month</span></div>
            </div>
            <Button size="sm" disabled={loadingService === service.serviceId}
              icon={loadingService === service.serviceId ? <LoaderCircle className="prov-spin" size={14} aria-hidden /> : <Mail size={14} aria-hidden />}
              onClick={() => void viewAll(service)}>{providerList ? 'Close mailbox list' : 'View all mailboxes'}</Button>
          </header>
          {entries.length > 0 ? <ul className="prov-finished-list">
            {entries.map((entry) => <li key={`${entry.address}-${entry.provisionedAt}`}>
              <span className="mono">{entry.address}</span>
              <span>{entry.displayName}</span>
              <span>{entry.createdBy}</span>
              <time dateTime={entry.provisionedAt}>{new Date(entry.provisionedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</time>
              <button type="button" className="prov-details-link" onClick={() => onEditDetails(entry.requestId, entry.itemId)}>
                <Pencil size={13} aria-hidden /> Detail</button>
            </li>)}
          </ul> : <p className="prov-finished-domain__empty">No successful mailbox creations for this domain this month.</p>}
          {providerList ? <div className="prov-provider-list">
            <div><strong>All provider mailboxes</strong><span>{providerList.addresses.length} addresses · checked {new Date(providerList.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span></div>
            {providerList.addresses.length > 0 ? <ul>{providerList.addresses.map((address) => <li className="mono" key={address}>{address}</li>)}</ul> : <p>No mailboxes were returned by the provider.</p>}
          </div> : null}
        </article>
      })}
    </div>
  </section>
}

// ── the requests themselves ───────────────────────────────────────────────

export function RequestList({
  heading,
  empty,
  requests,
  settings,
  onChanged,
  onFailed,
  onResult,
  onEditDraft
}: {
  heading: string
  empty: string
  requests: ProvisioningRequest[]
  settings: ProvisioningSettings | null
  onChanged: () => Promise<void>
  onFailed: (error: AppError) => void
  onResult: (result: ProvisionResult) => void
  onEditDraft: (id: number) => void
}): React.JSX.Element {
  return (
    <section className="prov-list" aria-label={heading}>
      <h2 className="prov-list__heading">{heading}</h2>
      {requests.length === 0 && empty ? <p className="prov-empty">{empty}</p> : null}
      {requests.map((request) => (
        <RequestCard
          key={request.id}
          request={request}
          settings={settings}
          onChanged={onChanged}
          onFailed={onFailed}
          onResult={onResult}
          onEditDraft={onEditDraft}
        />
      ))}
    </section>
  )
}

function RequestCard({
  request,
  settings,
  onChanged,
  onFailed,
  onResult,
  onEditDraft
}: {
  request: ProvisioningRequest
  settings: ProvisioningSettings | null
  onChanged: () => Promise<void>
  onFailed: (error: AppError) => void
  onResult: (result: ProvisionResult) => void
  onEditDraft: (id: number) => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<NotificationDraft | null>(null)
  const [checked, setChecked] = useState<ProvisioningPreview | null>(null)
  const service = settings ? serviceFor(settings, request.serviceId) : null

  const runnable = ['SUBMITTED', 'APPROVED', 'PARTIAL', 'FAILED'].includes(request.status)
  const mayRun = Boolean(settings?.mayProvision) && runnable

  const run = async (): Promise<void> => {
    setBusy(true)
    const done = await api.provisionRequest(request.id)
    setBusy(false)
    if (!done.ok) {
      onFailed(done.error)
      await onChanged()
      return
    }
    onResult(done.value)
    await onChanged()
  }

  /** The dry run uses IT's encrypted server-side configuration. */
  const check = async (): Promise<void> => {
    setBusy(true)
    const dry = await api.previewProvisioningRequest(request.id)
    setBusy(false)
    if (dry.ok) setChecked(dry.value)
    else onFailed(dry.error)
  }

  const withdraw = async (): Promise<void> => {
    setBusy(true)
    const done = await api.cancelProvisioningRequest(request.id)
    setBusy(false)
    if (!done.ok) onFailed(done.error)
    else await onChanged()
  }

  const showNote = async (): Promise<void> => {
    const draft = await api.provisioningNotification(request.id)
    if (draft.ok) setNote(draft.value)
    else onFailed(draft.error)
  }

  return (
    <article className={`prov-card prov-card--${request.status.toLowerCase()}`}>
      <header className="prov-card__head">
        <h3>
          <span className="mono">#{request.id}</span>
          {request.note ? <span className="prov-card__note">{request.note}</span> : null}
        </h3>
        <span className={`prov-status prov-status--${request.status.toLowerCase()}`}>{statusWording(request.status)}</span>
      </header>

      <p className="prov-card__by">
        {request.requestedBy.displayName}
        {request.requesterDepartment ? <> · {request.requesterDepartment.nameEn}</> : null}
        {request.reviewedBy ? <> · handled by {request.reviewedBy.displayName}</> : null}
        {' · '}
        <span className="mono">@{service?.domain ?? request.items[0]?.address.split('@').at(-1) ?? 'mail'}</span>
        {' · '}
        {request.counts.created} of {request.counts.total} created
      </p>

      {request.reviewNote && request.status === 'REJECTED' ? (
        <p className="prov-card__reason">{request.reviewNote}</p>
      ) : null}

      <ul className="prov-items">
        {request.items.map((item) => (
          <li key={item.id}>
            <span className="mono prov-items__address">{item.address}</span>
            <span className="prov-items__name">{item.displayName}</span>
            <span className={`prov-item-status prov-item-status--${item.status.toLowerCase()}`}>
              {itemWording(item.status)}
            </span>
            {item.error ? <span className="prov-items__error">{item.error}</span> : null}
          </li>
        ))}
      </ul>

      {mayRun ? (
        <div className="prov-run">
          {service?.credentialConfigured ? (
            <p className="prov-note">
              <ShieldCheck size={15} strokeWidth={2} aria-hidden />
              <span>IT has configured the {service?.providerName ?? 'mail'} connection. The credential stays on the server.</span>
            </p>
          ) : (
            <p className="prov-note prov-note--warn">
              <AlertTriangle size={15} strokeWidth={2} aria-hidden />
              <span>{service?.providerName ?? 'The mail provider'} is not configured yet. Ask IT to update Configuration Reminders.</span>
            </p>
          )}

          {checked ? (
            <>
              <PreviewPanel preview={checked} />
              {checked.tokenMinutesLeft !== null && checked.tokenMinutesLeft < 15 ? (
                <p className="prov-note prov-note--warn">
                  <AlertTriangle size={15} strokeWidth={2} aria-hidden />
                  <span>
                    The saved provider token has about {Math.max(checked.tokenMinutesLeft, 0)} minute
                    {checked.tokenMinutesLeft === 1 ? '' : 's'} left. Ask IT to update it before starting a long batch.
                  </span>
                </p>
              ) : null}
            </>
          ) : null}

          <div className="prov-run__actions">
            <Button disabled={busy} onClick={() => void check()}>
              {busy ? 'Checking…' : 'Check first'}
            </Button>
            <Button
              variant="gold"
              icon={<Mail size={15} strokeWidth={1.9} aria-hidden />}
              disabled={busy || !service?.credentialConfigured}
              onClick={() => void run()}
            >
              {busy ? 'Creating…' : `Create ${request.counts.pending + request.counts.failed} mailbox${request.counts.pending + request.counts.failed === 1 ? '' : 'es'}`}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="prov-card__foot">
        {request.mine && request.status === 'DRAFT' ?
          <Button size="sm" variant="gold" disabled={busy} onClick={() => onEditDraft(request.id)}>Continue draft</Button> : null}
        {request.mine && ['DRAFT', 'SUBMITTED'].includes(request.status) ? (
          <Button size="sm" disabled={busy} onClick={() => void withdraw()}>
            Withdraw
          </Button>
        ) : null}
        {request.counts.created > 0 ? (
          <Button size="sm" onClick={() => void showNote()}>
            Show the note to send
          </Button>
        ) : null}
      </div>

      {request.status === 'DRAFT' && checked ? <PreviewPanel preview={checked} /> : null}

      {note ? <NotePanel draft={note} onClose={() => setNote(null)} /> : null}
    </article>
  )
}

/**
 * What just happened, and the only copy of the passwords there will ever be.
 *
 * It says so, and it means it: they are not in the database, not in the audit
 * log and not in any later answer. Closing this panel is the end of them, and
 * somebody who loses one resets the mailbox from the mail portal.
 */
function RunResult({ result, onClose, onEditDetails }: {
  result: ProvisionResult
  onClose: () => void
  onEditDetails: (itemId: number) => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const created = result.mailboxes.filter((mailbox) => mailbox.status === 'CREATED' && mailbox.password)

  return (
    <div className="prov-result" role="region" aria-label="What was created">
      <header className="prov-result__head">
        <h4>
          <CheckCircle2 size={16} strokeWidth={2} aria-hidden />
          {created.length} mailbox{created.length === 1 ? '' : 'es'} created
        </h4>
        <button type="button" className="prov-result__close" onClick={onClose} aria-label="Close">
          <X size={15} strokeWidth={2} aria-hidden />
        </button>
      </header>

      {result.halted ? (
        <p className="prov-note prov-note--warn">
          <AlertTriangle size={15} strokeWidth={2} aria-hidden />
          <span>เกิดข้อผิดพลาดสำคัญกรุณาติดต่อฝ่ายไอที</span>
        </p>
      ) : null}

      {created.length > 0 ? (
        <>
          <p className="prov-result__once">
            <KeyRound size={14} strokeWidth={2} aria-hidden />
            <span>
              These passwords are shown <strong>once</strong>. They are not stored anywhere — copy the note below
              and hand it over now.{' '}
              {result.passwordChangeRequired
                ? 'Each one is one-time: the mailbox asks for a new password at the first sign-in.'
                : 'These are initial passwords: ask each employee to change theirs immediately after the first sign-in.'}
            </span>
          </p>
          <table className="prov-result__table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Address</th>
                <th>Password</th>
                <th>Next step</th>
              </tr>
            </thead>
            <tbody>
              {created.map((mailbox) => (
                <tr key={mailbox.lineNo}>
                  <td>{mailbox.displayName}</td>
                  <td className="mono selectable">{mailbox.address}</td>
                  <td className="mono selectable">{mailbox.password}</td>
                  <td>{result.request.items.find((item) => item.lineNo === mailbox.lineNo)?.id ?
                    <button type="button" className="prov-details-link" onClick={() => {
                      const item = result.request.items.find((entry) => entry.lineNo === mailbox.lineNo)
                      if (item) onEditDetails(item.id)
                    }}><Pencil size={13} aria-hidden /> Edit detail</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <label className="prov-field">
        <span>The note to send</span>
        <textarea readOnly rows={10} value={`${result.notification.subject}\n\n${result.notification.body}`} />
      </label>
      <Button
        size="sm"
        icon={<ClipboardCopy size={14} strokeWidth={2} aria-hidden />}
        onClick={() => {
          void navigator.clipboard
            .writeText(`${result.notification.subject}\n\n${result.notification.body}`)
            .then(() => setCopied(true), () => setCopied(false))
        }}
      >
        {copied ? 'Copied' : 'Copy the note'}
      </Button>
    </div>
  )
}

function NotePanel({ draft, onClose }: { draft: NotificationDraft; onClose: () => void }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <div className="prov-result" role="region" aria-label="The note to send">
      <header className="prov-result__head">
        <h4>{draft.subject}</h4>
        <button type="button" className="prov-result__close" onClick={onClose} aria-label="Close">
          <X size={15} strokeWidth={2} aria-hidden />
        </button>
      </header>
      <label className="prov-field">
        <span>The note to send</span>
        <textarea readOnly rows={10} value={draft.body} />
      </label>
      <Button
        size="sm"
        icon={<ClipboardCopy size={14} strokeWidth={2} aria-hidden />}
        onClick={() => {
          void navigator.clipboard.writeText(`${draft.subject}\n\n${draft.body}`).then(
            () => setCopied(true),
            () => setCopied(false)
          )
        }}
      >
        {copied ? 'Copied' : 'Copy the note'}
      </Button>
    </div>
  )
}

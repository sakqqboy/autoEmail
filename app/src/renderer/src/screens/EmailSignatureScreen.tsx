import { useCanOperate } from '@renderer/state/programAccess'
import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ChevronDown, Download, Eye, FolderOpen, Loader2, Send, XCircle } from 'lucide-react'
import { SIGNATURE_DEPARTMENTS, SIGNATURE_STYLES, findSignatureDepartment, signatureDetailsFromDirectory, signatureProblems, type SignatureRequest } from '@shared/emclient'
import type { StoredEmployee } from '@shared/organization'
import type { AppError, SenderProfile } from '@shared/types'
import { ErrorBanner } from '@renderer/components/primitives'
import { PageFrame } from '@renderer/components/PageFrame'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import './EmailSignatureScreen.css'

const INITIAL: SignatureRequest = { style: 'start-emclients-2029', department: 'it', name: '', jobTitle: '', email: '', mobile: '', output: 'all' }
const PREVIEW_DEFAULTS: SignatureRequest = {
  ...INITIAL,
  name: 'Your Name',
  jobTitle: 'Your Job Title',
  email: 'name@company.com',
  mobile: '080-123-4567'
}
type ShareStatus =
  | { phase: 'idle' }
  | { phase: 'sending' }
  | { phase: 'sent'; message: string }
  | { phase: 'failed'; message: string }

/** Keep the preview useful before the form is complete without making sample data exportable. */
function requestForPreview(request: SignatureRequest): SignatureRequest {
  const hasPersonalDetails = Boolean(request.name.trim() || request.email.trim() || request.mobile.trim())
  return {
    ...request,
    name: request.name.trim() || PREVIEW_DEFAULTS.name,
    jobTitle: hasPersonalDetails ? request.jobTitle?.trim() : PREVIEW_DEFAULTS.jobTitle,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.email.trim())
      ? request.email
      : PREVIEW_DEFAULTS.email,
    mobile: /^[+\d\s().-]+$/.test(request.mobile.trim()) &&
      request.mobile.replace(/\D/g, '').length >= 7 &&
      request.mobile.replace(/\D/g, '').length <= 15
        ? request.mobile
        : PREVIEW_DEFAULTS.mobile,
    output: 'all'
  }
}

/** Render all three generated pieces in one compact, script-free document. */
function previewDocument(xml: string): string {
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  const contents = document.querySelectorAll('content')
  const pieces = [
    { label: 'Email template', html: contents[2]?.textContent ?? '', compact: true },
    { label: 'New email signature', html: contents[0]?.textContent ?? '', compact: false },
    { label: 'Reply / forward', html: contents[1]?.textContent ?? '', compact: false }
  ]
  const body = pieces.map((piece) => `<section class="piece${piece.compact ? ' piece--template' : ''}"><h2>${piece.label}</h2>${piece.html}</section>`).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>html{background:#fff}body{margin:0;padding:18px;font-family:Segoe UI,sans-serif;color:#12181f;overflow-wrap:anywhere}.piece+.piece{margin-top:18px;padding-top:18px;border-top:1px solid #dce3eb}.piece h2{margin:0 0 9px;color:#586474;font:600 11px/1.4 Segoe UI,sans-serif;letter-spacing:.04em;text-transform:uppercase}.piece--template td[height="96"]{display:none!important}a{pointer-events:none}</style></head><body>${body}</body></html>`
}

export function EmailSignatureScreen(): React.JSX.Element {
  const canOperate = useCanOperate('email-signature')
  const closeModule = useNavigation((state) => state.closeModule)
  const backLabel = useModuleBackLabel()
  const [request, setRequest] = useState<SignatureRequest>(INITIAL)
  const [directoryEmployees, setDirectoryEmployees] = useState<StoredEmployee[]>([])
  const [directoryLoading, setDirectoryLoading] = useState(true)
  const [directoryError, setDirectoryError] = useState('')
  const [selectedDirectoryEmployeeId, setSelectedDirectoryEmployeeId] = useState('')
  const [emailSearch, setEmailSearch] = useState('')
  const [emailListOpen, setEmailListOpen] = useState(false)
  const [activeEmailIndex, setActiveEmailIndex] = useState(0)
  const [departmentNeedsReview, setDepartmentNeedsReview] = useState(false)
  const emailListRef = useRef<HTMLUListElement>(null)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState<AppError | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [senderProfiles, setSenderProfiles] = useState<SenderProfile[]>([])
  const [senderProfileId, setSenderProfileId] = useState('surasak')
  const [shareStatus, setShareStatus] = useState<ShareStatus>({ phase: 'idle' })
  const problems = signatureProblems(request)
  const ready = problems.length === 0
  const sharing = shareStatus.phase === 'sending'
  const busy = saving || sharing || shareStatus.phase === 'sent'
  const chosen = findSignatureDepartment(request.department)!
  const selectableEmployees = directoryEmployees
    .filter((employee) => employee.isActive && Boolean(employee.email?.trim()))
    .sort((left, right) => (left.email ?? '').localeCompare(right.email ?? '', 'en', { sensitivity: 'base' }))

  const matchingEmployees = selectableEmployees.filter((employee) =>
    employee.email!.toLowerCase().includes(selectedDirectoryEmployeeId ? '' : emailSearch.trim().toLowerCase()))

  useEffect(() => {
    if (!emailListOpen) return
    emailListRef.current?.querySelector<HTMLElement>('[data-email-index="' + activeEmailIndex + '"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeEmailIndex, emailListOpen, emailSearch])

  const set = <Key extends keyof SignatureRequest>(key: Key, value: SignatureRequest[Key]): void => {
    setSaved(null)
    setError(null)
    setShareStatus({ phase: 'idle' })
    setRequest((current) => ({ ...current, [key]: value }))
    if (key === 'department') setDepartmentNeedsReview(false)
    if (key === 'email') {
      setSelectedDirectoryEmployeeId('')
      setEmailSearch('')
    }
  }

  const applyDirectoryEmployee = (employee: StoredEmployee): void => {
    const { departmentNeedsReview: needsReview, ...details } = signatureDetailsFromDirectory(employee)
    setRequest((current) => ({ ...current, ...details }))
    setSelectedDirectoryEmployeeId(employee.id)
    setEmailSearch(employee.email?.trim() ?? '')
    setEmailListOpen(false)
    setDepartmentNeedsReview(needsReview)
    setSaved(null)
    setError(null)
    setShareStatus({ phase: 'idle' })
  }

  useEffect(() => {
    let current = true
    void window.api.organization.employees().then((result) => {
      if (!current) return
      if (result.ok) setDirectoryEmployees(result.value)
      else setDirectoryError(result.error.message)
    }).catch(() => { if (current) setDirectoryError('Employee Directory could not be loaded.') })
      .finally(() => { if (current) setDirectoryLoading(false) })
    return () => { current = false }
  }, [])

  const requireCompleteForm = (): boolean => {
    if (departmentNeedsReview) {
      setError({ message: 'Choose the correct department template for this employee.' })
      return false
    }
    if (ready) return true
    setError({ message: 'Please complete the required details.', detail: problems.join(' ') })
    return false
  }

  useEffect(() => {
    let current = true
    const timer = window.setTimeout(async () => {
      setPreviewing(true)
      try {
        const result = await window.api.emclient.preview(requestForPreview(request))
        if (!current) return
        if (result.ok) setPreview(result.value)
        else setError(result.error)
      } catch {
        if (current) setError({ message: 'The preview could not be loaded. Please try again.' })
      } finally {
        if (current) setPreviewing(false)
      }
    }, 120)

    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [request.department, request.email, request.jobTitle, request.mobile, request.name, request.style])

  useEffect(() => {
    let current = true
    void window.api.listSenderProfiles().then((result) => {
      if (!current) return
      if (!result.ok) {
        setError(result.error)
        return
      }
      const itProfiles = result.value.profiles.filter((profile) => profile.department === 'it')
      setSenderProfiles(itProfiles)
      setSenderProfileId((currentId) =>
        itProfiles.some((profile) => profile.id === currentId)
          ? currentId
          : itProfiles.find((profile) => profile.id === 'surasak')?.id ?? itProfiles[0]?.id ?? ''
      )
    })
    return () => { current = false }
  }, [])

  useEffect(() => {
    if (shareStatus.phase !== 'sent') return
    const timer = window.setTimeout(closeModule, 1600)
    return () => window.clearTimeout(timer)
  }, [closeModule, shareStatus.phase])

  const save = async (): Promise<void> => {
    if (!canOperate || busy || !requireCompleteForm()) return
    setSaving(true)
    setError(null)
    try {
      const result = await window.api.emclient.save({ ...request, output: 'all' })
      if (!result.ok) setError(result.error)
      else if (!result.value.canceled) setSaved(result.value.path)
    } catch { setError({ message: 'The file could not be saved. Please try again.' }) }
    finally { setSaving(false) }
  }

  const share = async (): Promise<void> => {
    if (!canOperate || busy || !requireCompleteForm()) return
    if (!senderProfileId) {
      setError({ message: 'Choose the email account to send from.' })
      return
    }
    setError(null)
    setShareStatus({ phase: 'sending' })
    try {
      const result = await window.api.emclient.share({
        request: { ...request, output: 'all' },
        senderProfileId
      })
      if (!result.ok) {
        setError(result.error)
        setShareStatus({ phase: 'failed', message: result.error.message })
        return
      }
      setShareStatus({
        phase: 'sent',
        message: `Sent ${result.value.archiveName} to ${result.value.recipient}`
      })
    } catch {
      const message = 'The eM Client package could not be sent. Please try again.'
      setError({ message })
      setShareStatus({ phase: 'failed', message })
    }
  }

  return <div className="signature-page"><PageFrame back={{ label: backLabel, onClick: closeModule }}
    title="Email Template & Signature Builder" lede="Choose a department and a design, then create a personal eM Client settings file.">
    {error && <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} />}
    <div className="sig">
      <fieldset className="sig__form" disabled={busy}>
        <label className="sig__field"><span>Template collection</span>
          <select value={request.style} onChange={(event) => set('style', event.target.value as SignatureRequest['style'])}>
            {SIGNATURE_STYLES.map((style) => <option key={style.id} value={style.id}>{style.name}</option>)}
          </select>
        </label>
        <h2 className="page__label sig__label">Department</h2>
        <div className="sig__departments">
          {SIGNATURE_DEPARTMENTS.map((entry) => <label key={entry.id} className={`sig__department${request.department === entry.id ? ' is-chosen' : ''}`}>
            <input type="radio" name="signature-department" value={entry.id} checked={request.department === entry.id} onChange={() => set('department', entry.id)} />
            <span className="sig__swatch" style={{ background: entry.accent }} aria-hidden />
            <strong>{entry.name}</strong>
          </label>)}
        </div>
        <p className="sig__note">Department sets the design, company name, address and accent colour.</p>
        <div className="sig__field sig__email-picker" onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setEmailListOpen(false)
        }}>
          <label htmlFor="signature-directory-email">Email from Employee Directory</label>
          <input id="signature-directory-email" type="text" role="combobox" aria-autocomplete="list"
            aria-expanded={emailListOpen} aria-controls="signature-email-options"
            aria-activedescendant={emailListOpen && matchingEmployees.length ? 'signature-email-option-' + activeEmailIndex : undefined}
            autoComplete="off" spellCheck={false} value={emailSearch}
            disabled={directoryLoading || selectableEmployees.length === 0}
            placeholder={directoryLoading ? 'Loading emails...' : 'Type or choose an email'}
            onFocus={() => {
              setActiveEmailIndex(Math.max(0, selectableEmployees.findIndex((employee) => employee.id === selectedDirectoryEmployeeId)))
              setEmailListOpen(true)
            }}
            onChange={(event) => {
              if (selectedDirectoryEmployeeId) {
                setRequest((current) => ({ ...current, department: INITIAL.department, name: '', jobTitle: '', email: '', mobile: '' }))
                setDepartmentNeedsReview(false)
              }
              setEmailSearch(event.target.value)
              setSelectedDirectoryEmployeeId('')
              setActiveEmailIndex(0)
              setEmailListOpen(true)
              setSaved(null)
              setError(null)
              setShareStatus({ phase: 'idle' })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { setEmailListOpen(false); return }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setEmailListOpen(true)
                if (matchingEmployees.length) setActiveEmailIndex((current) =>
                  (current + (event.key === 'ArrowDown' ? 1 : -1) + matchingEmployees.length) % matchingEmployees.length)
              }
              if (event.key === 'Enter' && emailListOpen && matchingEmployees[activeEmailIndex]) {
                event.preventDefault()
                applyDirectoryEmployee(matchingEmployees[activeEmailIndex])
              }
            }} />
          <ChevronDown className="sig__email-chevron" size={16} aria-hidden />
          {emailListOpen && <ul id="signature-email-options" ref={emailListRef} className="sig__email-options" role="listbox">
            {matchingEmployees.length ? matchingEmployees.map((employee, index) =>
              <li key={employee.id} id={'signature-email-option-' + index} role="option"
                aria-selected={selectedDirectoryEmployeeId === employee.id} data-email-index={index}
                className={index === activeEmailIndex ? 'is-active' : ''}>
                <button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applyDirectoryEmployee(employee)}>{employee.email}</button>
              </li>) : <li className="sig__email-empty">No matching email</li>}
          </ul>}
        </div>
        {directoryError && <p className="sig__review" role="alert">Employee Directory could not be loaded: {directoryError}. Enter details manually.</p>}
        {departmentNeedsReview ? <div className="sig__review" role="alert">The directory department was not recognised. Choose the correct department template above, or <button type="button" onClick={() => setDepartmentNeedsReview(false)}>confirm IT</button>.</div> : null}
        <h2 className="page__label sig__label">Your details</h2>
        <label className="sig__field"><span>Name</span><input name="signature-name" required maxLength={254} autoComplete="name" value={request.name} onChange={(event) => set('name', event.target.value)} placeholder="Full name" /></label>
        <label className="sig__field"><span>Email</span><input name="signature-email" type="email" required maxLength={254} autoComplete="email" spellCheck={false} value={request.email} onChange={(event) => set('email', event.target.value)} placeholder="name@company.com" /></label>
        <label className="sig__field"><span>Mobile</span><input name="signature-mobile" type="tel" required maxLength={30} autoComplete="tel" value={request.mobile} onChange={(event) => set('mobile', event.target.value)} placeholder="080-123-4567" /></label>
        <label className="sig__field"><span>Job title <small>(optional)</small></span><input name="signature-title" maxLength={254} autoComplete="organization-title" value={request.jobTitle ?? ''} onChange={(event) => set('jobTitle', event.target.value)} placeholder="Your job title" /></label>
      </fieldset>
      <section className="sig__preview" aria-labelledby="sig-preview">
        <div className="sig__preview-heading"><div><h2 id="sig-preview">Preview</h2><p>{chosen.name} · Start Emclients 2029</p></div><span className="sig__badge">XML for eM Client</span></div>
        <div className="sig__preview-box" aria-busy={previewing}>
          {preview
            ? <iframe className="sig__frame" title="Email template and signatures" sandbox="allow-same-origin" srcDoc={previewDocument(preview)} onLoad={(event) => {
              const height = event.currentTarget.contentDocument?.documentElement.scrollHeight
              if (height) event.currentTarget.style.height = `${height}px`
            }} />
            : <div className="sig__waiting" role="status"><Eye size={24} aria-hidden /><p>Creating preview…</p></div>}
        </div>
        <p className="sig__note">Preview updates automatically and uses sample details until you enter your own. It uses the same HTML as the exported file; final rendering depends on the email client.</p>
        <label className="sig__field"><span>Send from</span>
          <select name="signature-sender" value={senderProfileId} disabled={busy || senderProfiles.length === 0} onChange={(event) => {
            setSenderProfileId(event.target.value)
            setShareStatus({ phase: 'idle' })
            setError(null)
          }}>
            {senderProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.email} · {profile.displayName}</option>)}
          </select>
        </label>
        <p className="sig__note">Export is fixed to Complete set: email template, new email signature and reply / forward.</p>
        <div className="sig__actions">
          <button type="button" className="sig__save" disabled={!canOperate || busy} onClick={() => void save()}><Download size={17} aria-hidden />{saving ? 'Saving…' : 'Create & save XML'}</button>
          <button type="button" className="sig__share" disabled={!canOperate || busy || senderProfiles.length === 0} onClick={() => void share()}>
            {sharing ? <Loader2 className="spin" size={17} aria-hidden /> : <Send size={17} aria-hidden />}
            {sharing ? 'Creating ZIP & sending…' : 'Create & share to email owner'}
          </button>
          {saved && <button className="sig__reveal" onClick={() => void window.api.emclient.reveal(saved)}><FolderOpen size={16} aria-hidden />Show the file</button>}
        </div>
        {saved && <p className="sig__saved selectable" role="status">Saved: {saved}</p>}
        {shareStatus.phase !== 'idle' && <div className={`sig__share-status sig__share-status--${shareStatus.phase}`} role="status" aria-live="polite">
          {shareStatus.phase === 'sending' && <Loader2 className="spin" size={18} aria-hidden />}
          {shareStatus.phase === 'sent' && <CheckCircle2 size={18} aria-hidden />}
          {shareStatus.phase === 'failed' && <XCircle size={18} aria-hidden />}
          <div><strong>{shareStatus.phase === 'sending' ? 'Sending email' : shareStatus.phase === 'sent' ? 'Email sent successfully' : 'Sending failed'}</strong>
            <p>{shareStatus.phase === 'sending' ? `Creating the XML and import guide, then sending a ZIP to ${request.email.trim()}.` : shareStatus.message}</p>
            {shareStatus.phase === 'sent' && <small>Returning to IT services…</small>}
          </div>
        </div>}
        <div className="sig__import"><strong>Use in eM Client</strong><ol><li>Save the XML file.</li><li>Open Menu → Settings → Import and select the file.</li><li>Check Mail → Templates and Signatures for the email address you entered.</li></ol></div>
      </section>
    </div>
  </PageFrame></div>
}

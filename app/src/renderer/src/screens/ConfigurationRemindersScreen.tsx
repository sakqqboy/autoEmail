import { useCanOperate } from '@renderer/state/programAccess'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, BellRing, CalendarClock, Check, Clock3, ExternalLink, KeyRound, LoaderCircle, Pencil, Plus, RefreshCw, Save, ShieldCheck, Wifi, WifiOff, X
} from 'lucide-react'
import {
  previousCalendarDay,
  shouldOpenThaiDataPortal,
  THAI_DATA_MAILBOXES_URL,
  type ConfigurationReminder,
  type DirectAdminConnectionResult,
  type DirectAdminCredentialStatus,
  type NewConfigurationReminder,
  type ThaiDataCredentialStatus,
  type ThaiDataRenewalAccountStatus,
  type ThaiDataVerificationRequiredResult
} from '@shared/configurationReminders'
import type { AppError } from '@shared/types'
import type { EmployeeSyncSummary } from '@shared/organization'
import { Button } from '@renderer/components/Button'
import { PageFrame } from '@renderer/components/PageFrame'
import { ErrorBanner } from '@renderer/components/primitives'
import { SharedMailSettings } from '@renderer/components/SharedMailSettings'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { useAuth } from '@renderer/state/auth'
import { DEPARTMENTS, MODULES } from '@shared/departments'
import * as api from '@renderer/state/assetApi'
import './ConfigurationRemindersScreen.css'

const EMPTY: NewConfigurationReminder = {
  kind: 'PERMANENT',
  programName: '',
  configurationName: '',
  expiresOn: null,
  details: ''
}

const readableDate = (date: string): string => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', year: 'numeric'
}).format(new Date(`${date}T12:00:00`))

const readableTime = (date: string): string => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
}).format(new Date(date))

const formatMinutesLeft = (minutes: number): string => {
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder ? `${hours} hr ${remainder} min` : `${hours} hr`
}

/** IT's registry for permanent configuration and one-day-before-expiry reminders. */
export function ConfigurationRemindersScreen(): React.JSX.Element {
  const canOperate = useCanOperate('configuration-reminders')
  const closeModule = useNavigation((state) => state.closeModule)
  const openModule = useNavigation((state) => state.openModule)
  const backLabel = useModuleBackLabel()
  const currentUser = useAuth((state) => state.session?.user)
  const [section, setSection] = useState<'home' | 'main' | 'outside' | 'email'>('home')
  const [emailDomain, setEmailDomain] = useState<string | null>(null)
  const [configurations, setConfigurations] = useState<ConfigurationReminder[]>([])
  const [directAdmin, setDirectAdmin] = useState<DirectAdminCredentialStatus | null>(null)
  const [connection, setConnection] = useState<DirectAdminConnectionResult | null>(null)
  const [thaiData, setThaiData] = useState<ThaiDataCredentialStatus | null>(null)
  const [thaiDataRenewal, setThaiDataRenewal] = useState<ThaiDataRenewalAccountStatus | null>(null)
  const [thaiConnection, setThaiConnection] = useState<DirectAdminConnectionResult | null>(null)
  const [draft, setDraft] = useState<NewConfigurationReminder>(EMPTY)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [directAdminEditing, setDirectAdminEditing] = useState(false)
  const [login, setLogin] = useState('')
  const [loginKey, setLoginKey] = useState('')
  const [thaiDataEditing, setThaiDataEditing] = useState(false)
  const [providerToken, setProviderToken] = useState('')
  const [thaiDataRenewalEditing, setThaiDataRenewalEditing] = useState(false)
  const [renewalEmail, setRenewalEmail] = useState('')
  const [renewalPassword, setRenewalPassword] = useState('')
  const [thaiDataChallenge, setThaiDataChallenge] = useState<ThaiDataVerificationRequiredResult | null>(null)
  const [verificationCode, setVerificationCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState<EmployeeSyncSummary | null>(null)

  const load = useCallback(async (): Promise<void> => {
    const [list, credential, thaiCredential, renewalAccount] = await Promise.all([
      api.configurationReminders(),
      api.directAdminCredential(),
      api.thaiDataCredential(),
      api.thaiDataRenewalAccount()
    ])
    if (list.ok) setConfigurations(list.value)
    else setError(list.error)
    if (credential.ok) setDirectAdmin(credential.value)
    else setError(credential.error)
    if (thaiCredential.ok) setThaiData(thaiCredential.value)
    else setError(thaiCredential.error)
    if (renewalAccount.ok) setThaiDataRenewal(renewalAccount.value)
    else setError(renewalAccount.error)
    setLoading(false)
  }, [])

  useEffect(() => {
    if (section === 'main' || section === 'email') void load()
  }, [load, section])

  useEffect(() => {
    if (!canOperate || section !== 'email') return
    const direct = emailDomain === 'iapf-auditfirm.com' && directAdmin?.configured
    const thai = emailDomain === 'tokyoconsultingfirmthailand.com' && thaiData?.configured
    if (!direct && !thai) return
    let current = true
    void (direct ? api.testDirectAdminCredential() : api.testThaiDataCredential()).then(result => {
      if (!current) return
      if (!result.ok) setError(result.error)
      else if (direct) setConnection(result.value)
      else setThaiConnection(result.value)
    }).catch(() => { if (current) setError({ message: 'The provider connection could not be checked.' }) })
    return () => { current = false }
  }, [canOperate, section, emailDomain, directAdmin?.configured, directAdmin?.updatedAt, thaiData?.configured, thaiData?.updatedAt])

  const permanent = useMemo(() => configurations.filter((entry) =>
    entry.kind === 'PERMANENT' && entry.status === 'ACTIVE' &&
    entry.configurationKey !== 'directadmin-login-key' &&
    entry.configurationKey !== 'thaidata-renewal-account'
  ), [configurations])
  const expiring = useMemo(() => configurations.filter((entry) =>
    entry.kind === 'EXPIRING' && entry.status === 'ACTIVE' && entry.configurationKey !== 'thaidata-provider-token'
  ), [configurations])
  const completed = useMemo(() => configurations.filter((entry) => entry.status === 'COMPLETED'), [configurations])
  const valid = Boolean(draft.programName.trim() && draft.configurationName.trim() &&
    (draft.kind === 'PERMANENT' || draft.expiresOn))

  const resetDraft = (): void => {
    setDraft(EMPTY)
    setEditingId(null)
  }

  const saveConfiguration = async (): Promise<void> => {
    if (!valid) return
    const body: NewConfigurationReminder = {
      ...draft,
      expiresOn: draft.kind === 'EXPIRING' ? draft.expiresOn : null,
      programName: draft.programName.trim(),
      configurationName: draft.configurationName.trim(),
      details: draft.details?.trim() || null
    }
    setBusy(true)
    const result = editingId === null
      ? await api.createConfigurationReminder(body)
      : await api.updateConfigurationReminder(editingId, body)
    setBusy(false)
    if (!result.ok) return setError(result.error)
    resetDraft()
    await load()
  }

  const edit = (configuration: ConfigurationReminder): void => {
    setEditingId(configuration.id)
    setDraft({
      kind: configuration.kind,
      programName: configuration.programName,
      configurationName: configuration.configurationName,
      expiresOn: configuration.expiresOn,
      details: configuration.details
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const complete = async (id: number): Promise<void> => {
    setBusy(true)
    const result = await api.completeConfigurationReminder(id)
    setBusy(false)
    if (!result.ok) return setError(result.error)
    await load()
  }

  const saveDirectAdmin = async (): Promise<void> => {
    if (!login.trim() || !loginKey.trim()) return
    setBusy(true)
    const result = await api.saveDirectAdminCredential({ login: login.trim(), loginKey: loginKey.trim() })
    if (!result.ok) {
      setBusy(false)
      return setError(result.error)
    }
    setDirectAdmin(result.value)
    setLogin('')
    setLoginKey('')
    setDirectAdminEditing(false)
    const tested = await api.testDirectAdminCredential()
    setBusy(false)
    if (tested.ok) setConnection(tested.value)
    else setError(tested.error)
    await load()
  }

  const testDirectAdmin = async (): Promise<void> => {
    setBusy(true)
    setConnection(null)
    const result = await api.testDirectAdminCredential()
    setBusy(false)
    if (result.ok) setConnection(result.value)
    else setError(result.error)
  }

  const saveThaiData = async (): Promise<void> => {
    if (!providerToken.trim()) return
    setBusy(true)
    const result = await api.saveThaiDataCredential({ token: providerToken.trim() })
    if (!result.ok) {
      setBusy(false)
      return setError(result.error)
    }
    setThaiData(result.value)
    setProviderToken('')
    setThaiDataEditing(false)
    const tested = await api.testThaiDataCredential()
    setBusy(false)
    if (tested.ok) setThaiConnection(tested.value)
    else setError(tested.error)
    await load()
  }

  const openManualThaiDataRenewal = (): void => {
    setProviderToken('')
    setThaiConnection(null)
    setThaiDataChallenge(null)
    setVerificationCode('')
    setThaiDataRenewalEditing(false)
    setThaiDataEditing(true)
    window.open(THAI_DATA_MAILBOXES_URL, '_blank', 'noopener,noreferrer')
  }

  const renewThaiData = async (): Promise<void> => {
    setBusy(true)
    setThaiConnection(null)
    const result = await api.renewThaiDataCredential()
    setBusy(false)
    if (!result.ok) return setError(result.error)
    if (result.value.status === 'verification_required') {
      setThaiDataChallenge(result.value)
      setVerificationCode('')
      setThaiDataEditing(false)
      setThaiDataRenewalEditing(false)
      return
    }
    setThaiData(result.value.credential)
    setThaiConnection(result.value.connection)
    setThaiDataEditing(false)
    setThaiDataRenewalEditing(false)
    await load()
  }

  const confirmThaiDataRenewal = async (): Promise<void> => {
    if (!thaiDataChallenge || !/^\d{6}$/.test(verificationCode)) return
    setBusy(true)
    setThaiConnection(null)
    const result = await api.confirmThaiDataRenewal({
      challengeId: thaiDataChallenge.challengeId,
      code: verificationCode
    })
    setBusy(false)
    if (!result.ok) return setError(result.error)
    setThaiData(result.value.credential)
    setThaiConnection(result.value.connection)
    setThaiDataChallenge(null)
    setVerificationCode('')
    await load()
  }

  const saveThaiDataRenewal = async (): Promise<void> => {
    if (!renewalEmail.trim() || !renewalPassword) return
    setBusy(true)
    const saved = await api.saveThaiDataRenewalAccount({
      email: renewalEmail.trim(),
      password: renewalPassword
    })
    setBusy(false)
    if (!saved.ok) return setError(saved.error)
    setThaiDataRenewal(saved.value)
    setRenewalEmail('')
    setRenewalPassword('')
    await renewThaiData()
  }

  /** One IT action: prove the saved token works, or replace and prove it automatically. */
  const checkOrRenewThaiData = async (): Promise<void> => {
    if (shouldOpenThaiDataPortal(thaiData)) {
      if (!thaiDataRenewal?.configured) {
        setRenewalEmail(thaiDataRenewal?.email ?? '')
        setRenewalPassword('')
        setThaiDataEditing(false)
        setThaiDataRenewalEditing(true)
        return
      }
      await renewThaiData()
      return
    }
    setBusy(true)
    setThaiConnection(null)
    const result = await api.testThaiDataCredential()
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setThaiConnection(result.value)
    if (shouldOpenThaiDataPortal(thaiData, result.value)) {
      if (thaiDataRenewal?.configured) await renewThaiData()
      else {
        setRenewalEmail('')
        setRenewalPassword('')
        setThaiDataEditing(false)
        setThaiDataRenewalEditing(true)
      }
    }
  }

  const goBack = (): void => {
    if (emailDomain) setEmailDomain(null)
    else if (section !== 'home') setSection('home')
    else closeModule()
  }

  const syncEmployees = async (): Promise<void> => {
    setSyncing(true)
    setSyncResult(null)
    const result = await window.api.organization.syncEmployees()
    setSyncing(false)
    if (result.ok) setSyncResult(result.value)
    else setError(result.error)
  }

  return <PageFrame
    back={{ label: section === 'home' ? backLabel : emailDomain ? 'Email domains' : 'Configuration types', onClick: goBack }}
    title={section === 'home' ? 'Configuration Reminders' : section === 'main' ? 'Main configuration' : section === 'outside' ? 'Outside configuration' : emailDomain === 'shared-smtp' ? 'Shared mail delivery' : emailDomain ? `@${emailDomain}` : 'Email configuration'}
    lede={section === 'home' ? 'Choose the configuration area to manage.' : section === 'main' ? 'TCF Connect access, program placement and other shared configuration.' : section === 'outside' ? 'Connections to outside systems.' : 'Manage mail provider configuration by domain.'}
  >
    {error ? <ErrorBanner message={error.message} detail={error.detail} onDismiss={() => setError(null)} /> : null}

    {section === 'home' ? <div className="config-area-grid" aria-label="Configuration types">
      <button type="button" onClick={() => setSection('main')}><span className="config-area-grid__number">01</span><strong>Main</strong><span>TCF Connect users, sign-in policy, program mapping and reminders</span><ArrowRight size={19} aria-hidden /></button>
      <button type="button" onClick={() => setSection('outside')}><span className="config-area-grid__number">02</span><strong>Outside</strong><span>TCG Workspace employee data synchronization</span><ArrowRight size={19} aria-hidden /></button>
      <button type="button" onClick={() => setSection('email')}><span className="config-area-grid__number">03</span><strong>Email</strong><span>Mail domains and provider credentials</span><ArrowRight size={19} aria-hidden /></button>
    </div> : null}

    {section === 'main' ? <div className="config-area-content">
      <section className="config-secret"><header><div><ShieldCheck size={18} aria-hidden /><h2>TCF Connect user configuration</h2></div></header>
        <p>A separate TCF Connect administrator account has not been configured. The current sign-in is still provided by TCG Workspace.</p>
        <div className="config-secret__status"><ShieldCheck size={18} aria-hidden /><div><strong>Current signed-in user: {currentUser?.name ?? 'Unavailable'}</strong><span>ID: {currentUser?.employeeId ?? 'Unavailable'}</span><span>Email: {currentUser?.email ?? 'Not provided by TCG Workspace'}</span></div></div>
      </section>
      <section className="config-secret"><header><div><KeyRound size={18} aria-hidden /><h2>Sign-in on multiple devices</h2></div></header>
        <p>TCG Workspace currently authenticates each sign-in. The single-device approval and email verification flow requires a shared session service before it can be enabled.</p>
      </section>
      <section className="config-secret"><header><div><ShieldCheck size={18} aria-hidden /><h2>Program mapping</h2></div></header>
        <p>Current program placement in TCF Connect.</p>
        <div className="config-mapping-list">{MODULES.filter((module) => !module.id.startsWith('asset-') && !module.id.startsWith('announcement-')).map((module) => <div key={module.id}><strong>{module.name}</strong><span>{[module.department, ...(module.alsoIn ?? [])].map((id) => DEPARTMENTS.find((department) => department.id === id)?.name ?? id).join(', ')}</span></div>)}</div>
      </section>
    </div> : null}

    {section === 'outside' ? <section className="config-secret"><header><div><RefreshCw size={18} aria-hidden /><h2>TCG Workspace</h2></div></header>
      <p>Synchronize employee data from TCG Workspace. Only HR or a system administrator can update the shared directory.</p>
      <div className="config-secret__actions">
        <Button size="sm" variant="gold" disabled={!canOperate || syncing} icon={syncing ? <LoaderCircle className="prov-spin" size={14} aria-hidden /> : <RefreshCw size={14} aria-hidden />} onClick={() => void syncEmployees()}>{syncing ? 'Synchronizing…' : 'Sync employees now'}</Button>
        <Button size="sm" disabled={syncing} icon={<ArrowRight size={14} aria-hidden />} onClick={() => openModule('employee-directory')}>Open Employee Directory</Button>
      </div>
      {syncResult ? <div className={`config-secret__connection ${syncResult.failed ? 'is-failed' : 'is-connected'}`} role="status"><Check size={17} aria-hidden /><div><strong>{syncResult.failed ? 'Synchronization completed with errors' : 'Synchronization complete'}</strong><span>{syncResult.received} received · {syncResult.inserted} added · {syncResult.updated} updated · {syncResult.failed} failed</span><small>{readableTime(syncResult.completedAt)}</small></div></div> : null}
    </section> : null}

    {section === 'email' && !emailDomain ? <div className="config-domain-list" aria-label="Email domains">
      <button type="button" onClick={() => setEmailDomain('shared-smtp')}><strong>Shared mail delivery</strong><span>One SMTP account for all employee computers</span><ArrowRight size={18} aria-hidden /></button>
      {[
        ['tokyoconsultingfirmthailand.com', 'THAI DATA mail provider token'],
        ['iapf-auditfirm.com', 'DirectAdmin login and Login Key'],
        ['tokyoconsultinggroup.com', 'No mail provider configured']
      ].map(([domain, description]) => <button type="button" key={domain} onClick={() => setEmailDomain(domain!)}><strong>@{domain}</strong><span>{description}</span><ArrowRight size={18} aria-hidden /></button>)}
    </div> : null}

    {section === 'email' && emailDomain === 'shared-smtp' ? <SharedMailSettings /> : null}

    {section === 'email' && emailDomain === 'tokyoconsultinggroup.com' ? <section className="config-secret"><header><div><KeyRound size={18} aria-hidden /><h2>Provider configuration</h2></div></header><p>No mail provider connection is configured for this domain.</p></section> : null}

    {section === 'email' && emailDomain === 'iapf-auditfirm.com' ? <>
    <section className="config-secret" aria-labelledby="directadmin-config-heading">
      <header>
        <div><KeyRound size={18} aria-hidden /><h2 id="directadmin-config-heading">DirectAdmin and Login Key</h2></div>
        <span className="config-kind config-kind--permanent">No expiry</span>
      </header>
      <p>Used by Email for New Employee. The Login Key is encrypted in the database, never returned to HR, and has no reminder.</p>
      {!directAdminEditing ? <div className="config-secret__status">
        <ShieldCheck size={18} aria-hidden />
        <div>
          <strong>{directAdmin?.configured ? 'Configured' : 'Not configured'}</strong>
          {directAdmin?.configured ? <>
            <span>Login: {directAdmin.login}</span>
            <span>Login Key: {directAdmin.loginKeyHint}</span>
            {directAdmin.updatedAt ? <small>Last changed {readableTime(directAdmin.updatedAt)} by {directAdmin.updatedBy?.displayName ?? 'IT'}</small> : null}
          </> : <span>Set this once before HR creates an @iapf-auditfirm.com mailbox.</span>}
        </div>
        <div className="config-secret__actions">
          {directAdmin?.configured ? <Button size="sm" icon={busy ? <LoaderCircle className="prov-spin" size={14} aria-hidden /> : <Wifi size={14} aria-hidden />}
            disabled={!canOperate || busy} onClick={() => void testDirectAdmin()}>Test connection</Button> : null}
          <Button size="sm" icon={<Pencil size={14} aria-hidden />} disabled={!canOperate} onClick={() => {
            setLogin(directAdmin?.login ?? '')
            setLoginKey('')
            setConnection(null)
            setDirectAdminEditing(true)
          }}>{directAdmin?.configured ? 'Change' : 'Set configuration'}</Button>
        </div>
      </div> : <div className="config-secret__editor">
        <label>DirectAdmin login
          <input value={login} maxLength={120} autoComplete="off" onChange={(event) => setLogin(event.target.value)} />
        </label>
        <label>Restricted Login Key
          <input type="password" value={loginKey} maxLength={4000} autoComplete="new-password"
            placeholder="Enter a new Login Key" onChange={(event) => setLoginKey(event.target.value)} />
        </label>
        <small>Saving replaces the current key. Use a key restricted to the mailbox permission; never use the DirectAdmin account password.</small>
        <div>
          <Button size="sm" icon={<Save size={14} aria-hidden />} variant="gold"
            disabled={!canOperate || busy || !login.trim() || loginKey.trim().length < 8} onClick={() => void saveDirectAdmin()}>Save</Button>
          <Button size="sm" icon={<X size={14} aria-hidden />} disabled={!canOperate || busy} onClick={() => {
            setDirectAdminEditing(false); setLogin(''); setLoginKey('')
          }}>Cancel</Button>
        </div>
      </div>}
      {connection ? <div className={`config-secret__connection ${connection.connected ? 'is-connected' : 'is-failed'}`} role="status">
        {connection.connected ? <Wifi size={17} aria-hidden /> : <WifiOff size={17} aria-hidden />}
        <div><strong>{connection.connected ? 'Connection successful' : 'Connection failed'}</strong>
          <span>{connection.message}</span><small>Checked {readableTime(connection.checkedAt)}</small></div>
      </div> : null}
    </section>
    </> : null}

    {section === 'email' && emailDomain === 'tokyoconsultingfirmthailand.com' ? <>
    <section className="config-secret" aria-labelledby="thaidata-config-heading">
      <header>
        <div><KeyRound size={18} aria-hidden /><h2 id="thaidata-config-heading">THAI DATA Mail Provider Token</h2></div>
        <span className="config-kind config-kind--expiring">Expires</span>
      </header>
      <p>Used by Email for New Employee for @tokyoconsultingfirmthailand.com. The token and renewal account are encrypted on the server, never returned to HR, and the token reminds all IT staff one day before expiry.</p>
      {!thaiDataEditing && !thaiDataRenewalEditing && !thaiDataChallenge ? <div className="config-secret__status">
        {thaiData?.configured && !thaiData.expired ? <ShieldCheck size={18} aria-hidden /> : <Clock3 size={18} aria-hidden />}
        <div>
          <strong>{thaiData?.configured ? thaiData.expired ? 'Expired — update required' : 'Configured' : 'Not configured'}</strong>
          {thaiData?.configured ? <>
            <span>Provider Token: {thaiData.tokenHint}</span>
            {thaiData.expiresAt ? <span>Expires {readableTime(thaiData.expiresAt)}{thaiData.minutesLeft !== null && thaiData.minutesLeft > 0 ? ` · ${formatMinutesLeft(thaiData.minutesLeft)} left` : ''}</span> : null}
            {thaiData.remindOn ? <span>IT reminder: {readableDate(thaiData.remindOn)}</span> : null}
            {thaiData.updatedAt ? <small>Last changed {readableTime(thaiData.updatedAt)} by {thaiData.updatedBy?.displayName ?? 'IT'}</small> : null}
          </> : <span>Renew the token before HR creates a @tokyoconsultingfirmthailand.com mailbox.</span>}
          <span>One-click renewal: {thaiDataRenewal?.configured
            ? `Configured for ${thaiDataRenewal.email ?? 'the saved account'}`
            : 'Renewal account not configured'}</span>
          {thaiDataRenewal?.updatedAt ? <small>Renewal account last changed {readableTime(thaiDataRenewal.updatedAt)} by {thaiDataRenewal.updatedBy?.displayName ?? 'IT'}</small> : null}
        </div>
        <div className="config-secret__actions">
          <Button size="sm"
            icon={busy
              ? <LoaderCircle className="prov-spin" size={14} aria-hidden />
              : shouldOpenThaiDataPortal(thaiData)
                ? <RefreshCw size={14} aria-hidden />
                : <Wifi size={14} aria-hidden />}
            disabled={!canOperate || busy}
            onClick={() => void checkOrRenewThaiData()}>
            Check / renew token
          </Button>
          <Button size="sm" icon={<Pencil size={14} aria-hidden />} disabled={!canOperate || busy} onClick={() => {
            setRenewalEmail(thaiDataRenewal?.email ?? '')
            setRenewalPassword('')
            setThaiDataEditing(false)
            setThaiDataRenewalEditing(true)
          }}>{thaiDataRenewal?.configured ? 'Change renewal account' : 'Set renewal account'}</Button>
          <Button size="sm" icon={<ExternalLink size={14} aria-hidden />} disabled={!canOperate || busy}
            onClick={openManualThaiDataRenewal}>Manual token</Button>
        </div>
      </div> : thaiDataChallenge ? <div className="config-secret__editor config-secret__editor--single">
        <label>THAI DATA verification code
          <input type="text" inputMode="numeric" value={verificationCode} maxLength={6} autoComplete="one-time-code"
            placeholder="6-digit code" onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
        </label>
        <small>THAI DATA sent a verification code to the saved account. Reference: {thaiDataChallenge.referenceCode}. The trusted-device token returned after verification is encrypted on the central server for later one-click renewals.</small>
        <div>
          <Button size="sm" icon={busy ? <LoaderCircle className="prov-spin" size={14} aria-hidden /> : <ShieldCheck size={14} aria-hidden />}
            variant="gold" disabled={!canOperate || busy || !/^\d{6}$/.test(verificationCode)}
            onClick={() => void confirmThaiDataRenewal()}>Verify and renew</Button>
          <Button size="sm" icon={<X size={14} aria-hidden />} disabled={!canOperate || busy} onClick={() => {
            setThaiDataChallenge(null); setVerificationCode('')
          }}>Cancel</Button>
        </div>
      </div> : thaiDataRenewalEditing ? <div className="config-secret__editor">
        <label>THAI DATA sign-in email
          <input type="email" value={renewalEmail} maxLength={320} autoComplete="off"
            placeholder="account@example.com" onChange={(event) => setRenewalEmail(event.target.value)} />
        </label>
        <label>THAI DATA password
          <input type="password" value={renewalPassword} maxLength={4000} autoComplete="new-password"
            placeholder="Enter the current password" onChange={(event) => setRenewalPassword(event.target.value)} />
        </label>
        <small>The password is sent once to the central server, encrypted there, and never returned to this computer. Saving immediately renews and tests the token.</small>
        <div>
          <Button size="sm" icon={busy ? <LoaderCircle className="prov-spin" size={14} aria-hidden /> : <RefreshCw size={14} aria-hidden />}
            variant="gold" disabled={!canOperate || busy || !renewalEmail.trim() || !renewalPassword}
            onClick={() => void saveThaiDataRenewal()}>Save and renew</Button>
          <Button size="sm" icon={<X size={14} aria-hidden />} disabled={!canOperate || busy} onClick={() => {
            setThaiDataRenewalEditing(false); setRenewalEmail(''); setRenewalPassword('')
          }}>Cancel</Button>
        </div>
      </div> : <div className="config-secret__editor config-secret__editor--single">
        <label>Current provider token
          <input type="password" value={providerToken} maxLength={8000} autoComplete="new-password"
            placeholder="Paste the complete current THAI DATA token" onChange={(event) => setProviderToken(event.target.value)} />
        </label>
        <small>The THAI DATA mailbox page has been opened in your browser. This fallback is for two-factor authentication or a provider sign-in change; copy its current token here.</small>
        <div>
          <Button size="sm" icon={<Save size={14} aria-hidden />} variant="gold"
            disabled={!canOperate || busy || providerToken.trim().length < 20} onClick={() => void saveThaiData()}>Save and test</Button>
          <Button size="sm" icon={<X size={14} aria-hidden />} disabled={!canOperate || busy} onClick={() => {
            setThaiDataEditing(false); setProviderToken('')
          }}>Cancel</Button>
        </div>
      </div>}
      {thaiConnection ? <div className={`config-secret__connection ${thaiConnection.connected ? 'is-connected' : 'is-failed'}`} role="status">
        {thaiConnection.connected ? <Wifi size={17} aria-hidden /> : <WifiOff size={17} aria-hidden />}
        <div><strong>{thaiConnection.connected ? 'Connection successful' : 'Connection failed'}</strong>
          <span>{thaiConnection.message}</span><small>Checked {readableTime(thaiConnection.checkedAt)}</small></div>
      </div> : null}
    </section>
    </> : null}

    {section === 'main' ? <>
    <section className="config-reminder-form" aria-labelledby="config-reminder-new">
      <header>
        <div><BellRing size={18} aria-hidden /><h2 id="config-reminder-new">{editingId ? 'Edit configuration' : 'Add configuration'}</h2></div>
        <p>Choose whether this configuration has an expiry date.</p>
      </header>
      <fieldset className="config-type-picker">
        <legend>Configuration type</legend>
        <button type="button" className={draft.kind === 'PERMANENT' ? 'is-chosen' : ''} onClick={() => setDraft({ ...draft, kind: 'PERMANENT', expiresOn: null })}>
          <strong>No expiry</strong><span>View or edit only. No notification.</span>
        </button>
        <button type="button" className={draft.kind === 'EXPIRING' ? 'is-chosen' : ''} onClick={() => setDraft({ ...draft, kind: 'EXPIRING' })}>
          <strong>Has expiry date</strong><span>Notify all IT staff one day before.</span>
        </button>
      </fieldset>
      <div className="config-reminder-form__grid">
        <label>Program
          <input required maxLength={120} value={draft.programName}
            onChange={(event) => setDraft({ ...draft, programName: event.target.value })}
            placeholder="Email for New Employee" />
        </label>
        <label>Configuration
          <input required maxLength={160} value={draft.configurationName}
            onChange={(event) => setDraft({ ...draft, configurationName: event.target.value })}
            placeholder="Provider configuration" />
        </label>
        {draft.kind === 'EXPIRING' ? <label>Expires on
          <input required type="date" value={draft.expiresOn ?? ''}
            onChange={(event) => setDraft({ ...draft, expiresOn: event.target.value || null })} />
          {draft.expiresOn ? <small>IT will be notified on {readableDate(previousCalendarDay(draft.expiresOn))}.</small> : null}
        </label> : null}
        <label className="config-reminder-form__details">Details (optional)
          <textarea maxLength={2000} rows={3} value={draft.details ?? ''}
            onChange={(event) => setDraft({ ...draft, details: event.target.value })}
            placeholder="Where IT can review or renew this configuration." />
        </label>
      </div>
      <div className="config-reminder-form__actions">
        <Button variant="gold" icon={editingId ? <Save size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
          disabled={!canOperate || !valid || busy} onClick={() => void saveConfiguration()}>
          {editingId ? 'Save changes' : 'Add configuration'}
        </Button>
        {editingId ? <Button disabled={!canOperate || busy} onClick={resetDraft}>Cancel</Button> : null}
      </div>
    </section>

    <section className="config-reminder-list" aria-labelledby="config-permanent-active">
      <h2 id="config-permanent-active"><ShieldCheck size={17} aria-hidden /> No-expiry configuration <span>{permanent.length + (directAdmin?.configured ? 1 : 0)}</span></h2>
      {loading ? <p className="config-reminder-empty"><LoaderCircle className="prov-spin" size={16} /> Loading configuration…</p> : null}
      {!loading && permanent.length === 0 ? <p className="config-reminder-empty">No other permanent configuration has been added.</p> : null}
      {permanent.map((configuration) => <ConfigurationCard key={configuration.id} configuration={configuration} busy={!canOperate || busy} onEdit={edit} onComplete={complete} />)}
    </section>

    <section className="config-reminder-list" aria-labelledby="config-expiring-active">
      <h2 id="config-expiring-active"><CalendarClock size={17} aria-hidden /> Expiring configuration <span>{expiring.length + (thaiData?.configured ? 1 : 0)}</span></h2>
      {!loading && expiring.length === 0 ? <p className="config-reminder-empty">No configuration update is scheduled.</p> : null}
      {expiring.map((configuration) => <ConfigurationCard key={configuration.id} configuration={configuration} busy={!canOperate || busy} onEdit={edit} onComplete={complete} />)}
    </section>

    {completed.length ? <details className="config-reminder-completed">
      <summary>Completed reminders ({completed.length})</summary>
      {completed.map((configuration) => <ConfigurationCard key={configuration.id} configuration={configuration} busy={!canOperate || busy} onEdit={edit} onComplete={complete} />)}
    </details> : null}
    </> : null}
  </PageFrame>
}

function ConfigurationCard({ configuration, busy, onEdit, onComplete }: {
  configuration: ConfigurationReminder
  busy: boolean
  onEdit: (configuration: ConfigurationReminder) => void
  onComplete: (id: number) => Promise<void>
}): React.JSX.Element {
  const expiring = configuration.kind === 'EXPIRING'
  return <article className={`config-reminder-card${configuration.isDue ? ' is-due' : ''}${configuration.status === 'COMPLETED' ? ' is-complete' : ''}`}>
    <div className="config-reminder-card__status">
      {configuration.status === 'COMPLETED' ? <Check size={17} aria-hidden /> : expiring ? <Clock3 size={17} aria-hidden /> : <ShieldCheck size={17} aria-hidden />}
    </div>
    <div className="config-reminder-card__copy">
      <h3>{configuration.programName}</h3>
      <strong>{configuration.configurationName}</strong>
      {expiring && configuration.remindOn && configuration.expiresOn
        ? <p>Notify IT on {readableDate(configuration.remindOn)} · Expires {readableDate(configuration.expiresOn)}</p>
        : <p>No expiry · No notification</p>}
      {configuration.details ? <small>{configuration.details}</small> : null}
      <small>{configuration.updatedBy ? `Last edited by ${configuration.updatedBy.displayName}` : `Added by ${configuration.createdBy.displayName}`}</small>
    </div>
    {configuration.status === 'ACTIVE' ? <div className="config-reminder-card__actions">
      <Button size="sm" icon={<Pencil size={13} aria-hidden />} disabled={busy} onClick={() => onEdit(configuration)}>Edit</Button>
      {expiring ? <Button size="sm" disabled={busy} onClick={() => void onComplete(configuration.id)}>Mark updated</Button> : null}
    </div> : <span className="config-reminder-card__done">Updated</span>}
  </article>
}

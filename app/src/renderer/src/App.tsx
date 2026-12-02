import { ChatNotifications } from '@renderer/components/ChatNotifications'
import { VpnSettingsDialog } from '@renderer/components/VpnSettingsDialog'
import { VpnProgressDialog } from '@renderer/components/VpnProgressDialog'
import { ComputerNotifications } from '@renderer/components/ComputerNotifications'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNotifications } from '@renderer/state/notifications'
import { isAnnouncementModule, isAssetModule } from '@shared/departments'
import { recordHomeProgramUse, withProgramUse } from '@shared/homeData'
import * as assetApi from '@renderer/state/assetApi'
import { useAuth } from '@renderer/state/auth'
import { useNavigation } from '@renderer/state/navigation'
import { useSession } from '@renderer/state/session'
import { useDocuments } from '@renderer/state/documents'
import { AttendanceApp } from '@renderer/AttendanceApp'
import { TimeAttendanceScreen } from '@renderer/screens/TimeAttendanceScreen'
import { DocumentsApp } from '@renderer/DocumentsApp'
import { AssetApp } from '@renderer/screens/asset/AssetApp'
import { HomeScreen } from '@renderer/screens/HomeScreen'
import { DepartmentScreen } from '@renderer/screens/DepartmentScreen'
import { AnnouncementScreen } from '@renderer/screens/AnnouncementScreen'
import { PlannedProgramScreen } from '@renderer/screens/PlannedProgramScreen'
import { EmailSignatureScreen } from '@renderer/screens/EmailSignatureScreen'
import { EmployeeDirectoryScreen } from '@renderer/screens/EmployeeDirectoryScreen'
import { NewEmployeeEmailScreen } from '@renderer/screens/NewEmployeeEmailScreen'
import { NewEmployeeComputersScreen } from '@renderer/screens/NewEmployeeComputersScreen'
import { PcSetupScreen } from '@renderer/screens/PcSetupScreen'
import { ResetEmailPasswordScreen } from '@renderer/screens/ResetEmailPasswordScreen'
import { ConfigurationRemindersScreen } from '@renderer/screens/ConfigurationRemindersScreen'
import { AppControlScreen } from '@renderer/screens/AppControlScreen'
import { NetworkMonitorScreen } from '@renderer/screens/NetworkMonitorScreen'
import { ItIssueScreen } from '@renderer/screens/ItIssueScreen'
import { NetworkMonitorNotifications } from '@renderer/components/NetworkMonitorNotifications'
import { useAppControl } from '@renderer/state/appControl'
import { ProgramAccessBoundary } from '@renderer/components/ProgramAccessBoundary'
import { LoginScreen, SessionLoading } from '@renderer/screens/LoginScreen'
import { GlobeBackdrop } from '@renderer/components/GlobeBackdrop'
import { PortalHeader } from '@renderer/components/PortalHeader'
import { SoundNotifications } from '@renderer/components/SoundNotifications'
import { notifySystem } from '@renderer/state/systemNotifications'

/**
 * TCF Connect's front door and its router.
 *
 * There is no router library. The application has three levels — the
 * departments, the tools in one department, and the screens inside one tool —
 * and each is one piece of state and one switch. There is no URL to keep in
 * sync and nothing to be gained by pretending otherwise.
 *
 * The tools' own screens are not reached from here: a tool brings its own
 * router with it, which is what keeps Attendance Mail Sender's seven steps
 * from becoming everybody's problem.
 */
export function App(): React.JSX.Element {
  const status = useAuth((state) => state.status)
  const session = useAuth((state) => state.session)
  const checkSession = useAuth((state) => state.checkSession)
  const revealAfterLogout = useAuth((state) => state.revealAfterLogout)
  const finishLogoutReveal = useAuth((state) => state.finishLogoutReveal)
  const [loginTransition, setLoginTransition] = useState(false)
  const [arriving, setArriving] = useState(false)
  const [vpnRequest, setVpnRequest] = useState<string | null>(null)
  useEffect(() => {
    setVpnRequest(null)
    if (session) return window.api.profileVpn.onUsernameRequest(setVpnRequest)
  }, [session?.signedInAt])
  const resetAppControl = useAppControl((state) => state.reset)
  useLayoutEffect(() => { useNotifications.getState().setUser(session?.user.id ?? '') }, [session?.user.id])

  useEffect(() => {
    if (status === 'signed-out') resetAppControl()
  }, [status, resetAppControl])

  useEffect(() => {
    void checkSession()
  }, [checkSession])

  useEffect(() => {
    if (!session?.expiresAt) return
    const remaining = Date.parse(session.expiresAt) - Date.now()
    if (remaining <= 0) {
      void checkSession()
      return
    }
    const timer = window.setTimeout(() => void checkSession(), remaining + 250)
    return () => window.clearTimeout(timer)
  }, [session?.expiresAt, checkSession])

  useEffect(() => {
    if (status !== 'signed-out' || revealAfterLogout) return
    const retry = (): void => { if (!useAuth.getState().busy) void checkSession() }
    const timer = window.setInterval(retry, 60_000)
    window.addEventListener('online', retry)
    return () => { window.clearInterval(timer); window.removeEventListener('online', retry) }
  }, [status, revealAfterLogout, checkSession])

  if (status === 'checking') return <SessionLoading />
  if (status === 'signed-out' || loginTransition) {
    return <LoginScreen
      revealFromLogo={revealAfterLogout}
      onLogoutRevealComplete={finishLogoutReveal}
      onTransitionStart={() => { setLoginTransition(true); setArriving(false) }}
      onTransitionComplete={(succeeded) => { setArriving(succeeded); setLoginTransition(false) }}
    />
  }
  return (
    <div className={`auth-page${arriving ? ' auth-page--arriving' : ''}`}
      onAnimationEnd={(event) => { if (event.target === event.currentTarget) setArriving(false) }}>
      <GlobeBackdrop />
      <AuthenticatedApp />
      {vpnRequest && <VpnSettingsDialog requestId={vpnRequest} onClose={() => setVpnRequest(null)} />}
      <VpnProgressDialog key={session?.signedInAt} />
      <NetworkMonitorNotifications userId={session?.user.id ?? ''} />
      <ChatNotifications userId={session?.user.id ?? ""} />
      <SoundNotifications employeeId={session?.user.employeeId ?? ''} />
      <ComputerNotifications userId={session?.user.id ?? ''} employeeId={session?.user.employeeId ?? ''} />
    </div>
  )
}

function AuthenticatedApp(): React.JSX.Element {
  const route = useNavigation((s) => s.route)
  const userId = useAuth((state) => state.session?.user.id ?? '')
  const applyProgress = useSession((s) => s.applyProgress)
  const applyDocumentProgress = useDocuments((s) => s.applyProgress)
  const attendanceUnsaved = useSession((s) => s.runUnsaved)
  const documentUnsaved = useDocuments((s) => s.runUnsaved)
  const previousUnsaved = useRef<{ attendance: boolean; document: boolean } | null>(null)
  const trackedRoute = useRef<string | null>(null)
  const refreshAppControl = useAppControl((state) => state.refresh)

  useEffect(() => {
    const previous = previousUnsaved.current
    if (previous && !previous.attendance && attendanceUnsaved) notifySystem('attendanceReport')
    if (previous && !previous.document && documentUnsaved) notifySystem('documentReport')
    previousUnsaved.current = { attendance: attendanceUnsaved, document: documentUnsaved }
  }, [attendanceUnsaved, documentUnsaved])

  useEffect(() => {
    void refreshAppControl()
    const timer = window.setInterval(() => void refreshAppControl(), 30_000)
    const onVisible = (): void => { if (document.visibilityState === 'visible') void refreshAppControl() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshAppControl])

  useEffect(() => {
    const backOnArrowLeft = (event: KeyboardEvent): void => {
      if (event.key !== 'ArrowLeft' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const focused = document.activeElement as HTMLElement | null
      const editing = focused?.matches('input, textarea, select, [contenteditable="true"], [role="textbox"]') ?? false
      if (editing) return
      const back = document.querySelector<HTMLButtonElement>('.plate-back:not(:disabled)')
      if (!back) return
      event.preventDefault()
      back.click()
    }
    window.addEventListener('keydown', backOnArrowLeft)
    return () => window.removeEventListener('keydown', backOnArrowLeft)
  }, [])

  useEffect(() => {
    if (route.kind !== 'module' || !userId) {
      trackedRoute.current = null
      return
    }
    if (route.module === 'network-monitor') return
    const key = `${userId}:${route.department}:${route.module}`
    if (trackedRoute.current === key) return
    trackedRoute.current = key
    const usedAt = new Date().toISOString()
    recordHomeProgramUse(window.localStorage, userId, route.module, usedAt)
    void assetApi.sharedHome().then((result) => {
      if (result.ok) void assetApi.saveSharedHome(withProgramUse(result.value.data, route.module, usedAt))
    })
  }, [route, userId])

  /**
   * One subscription for the whole application, at the root, deliberately.
   *
   * A run is driven by the main process, so it keeps going while the operator
   * looks at the results, walks back to the HR page, or browses the other
   * departments. This component is the only one that stays mounted through all
   * of that — anywhere lower and leaving the screen would silently stop the
   * progress being recorded, and the run would appear to have stalled.
   */
  useEffect(
    () =>
      window.api.onRunProgress((progress) => {
        // Both tools are offered every event and each keeps only its own —
        // see `ToolId` in shared/types.ts. One subscription, because there is
        // one channel and only ever one run.
        applyProgress(progress)
        applyDocumentProgress(progress)
      }),
    [applyProgress, applyDocumentProgress]
  )

  if (route.kind === 'home') return <HomeScreen />

  let screen: React.JSX.Element
  if (route.kind === 'department') {
    screen = <DepartmentScreen department={route.department} />
  } else if (isAssetModule(route.module)) {
    screen = <AssetApp />
  } else if (isAnnouncementModule(route.module)) {
    screen = <AnnouncementScreen />
  } else {
    switch (route.module) {
      case 'employee-directory':
        screen = <EmployeeDirectoryScreen />
        break
      case 'attendance-mail-sender':
        screen = <AttendanceApp />
        break
      case 'time-attendance':
        screen = <TimeAttendanceScreen />
        break
      case 'document-mail-sender':
        screen = <DocumentsApp />
        break
      case 'email-signature':
        screen = <EmailSignatureScreen />
        break
      case 'new-employee-email':
        screen = <NewEmployeeEmailScreen />
        break
      case 'pc-setup':
        screen = <PcSetupScreen />
        break
      case 'new-employee-computers':
        screen = <NewEmployeeComputersScreen />
        break
      case 'reset-email-password':
        screen = <ResetEmailPasswordScreen />
        break
      case 'configuration-reminders':
        screen = <ConfigurationRemindersScreen />
        break
      case 'app-control':
        screen = <AppControlScreen />
        break
      case 'network-monitor':
        screen = <NetworkMonitorScreen />
        break
      case 'it-issue-report':
        screen = <ItIssueScreen />
        break
      default:
        screen = <PlannedProgramScreen module={route.module} />
    }
  }

  return <div className="portal-page">
    <PortalHeader />
    <div className="portal-page__content">{route.kind === 'module' ? <ProgramAccessBoundary module={route.module}>{screen}</ProgramAccessBoundary> : screen}</div>
  </div>
}

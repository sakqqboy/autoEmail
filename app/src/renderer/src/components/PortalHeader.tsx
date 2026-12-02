import { AutomaticLoginDialog } from '@renderer/components/AutomaticLoginDialog'
import { VpnSettingsDialog } from '@renderer/components/VpnSettingsDialog'
import { RemoteSupportDialog } from '@renderer/components/RemoteSupportDialog'
import { Monitor } from 'lucide-react'
import { ServiceNotifications } from '@renderer/components/ServiceNotifications'
import { unreadServiceCount, useNotifications } from '@renderer/state/notifications'
import { EmployeePhoto } from '@renderer/components/EmployeePhoto'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, LogOut, Mail, ShieldCheck, Settings, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react'
import { PRESENCE_OPTIONS, type PresenceStatus } from '@shared/presence'
import {useProfilePresence} from '@renderer/state/profilePresence'
import type { ConfigurationReminder } from '@shared/configurationReminders'
import brandInfinity from '@renderer/assets/portal/tcf-connect-infinity.png'
import { GoldIcon } from '@renderer/components/GoldIcon'
import { useChat } from '@renderer/state/chat'
import { SoundSettingsDialog } from '@renderer/components/SoundSettingsDialog'
import { OwnProfileDialog } from './OwnProfileDialog'
import { useAuth } from '@renderer/state/auth'
import * as api from '@renderer/state/assetApi'
import { useDocuments } from '@renderer/state/documents'
import { useInterfaceSound } from '@renderer/state/interactionFeedback'
import { useNavigation } from '@renderer/state/navigation'
import { useSession } from '@renderer/state/session'
import './PortalHeader.css'

/** Shared account header for every authenticated page below Home. */
export function PortalHeader(): React.JSX.Element {
  const authSession = useAuth((state) => state.session)
  const logout = useAuth((state) => state.logout)
  const goHome = useNavigation((state) => state.goHome)
  const openModule = useNavigation((state) => state.openModule)
  const soundEnabled = useInterfaceSound((state) => state.enabled)
  const toggleSound = useInterfaceSound((state) => state.toggle)
  const runActive = useSession((state) => state.runActive)
  const runUnsaved = useSession((state) => state.runUnsaved)
  const documentRunActive = useDocuments((state) => state.runActive)
  const documentRunUnsaved = useDocuments((state) => state.runUnsaved)
  const logoutBlocked = runActive || runUnsaved || documentRunActive || documentRunUnsaved
  const employeeId = authSession?.user.employeeId ?? ''
  const showChat = useChat((state) => state.show)
  const [soundSettingsOpen, setSoundSettingsOpen] = useState(false)
  const [loginSettingsOpen, setLoginSettingsOpen] = useState(false)
  const [vpnSettingsOpen, setVpnSettingsOpen] = useState(false)
  const [supportOpen, setSupportOpen] = useState(false)
  const [ownProfileOpen, setOwnProfileOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const unreadMessages = useChat((state) => state.messages)
  const unreadUpdates = useNotifications(unreadServiceCount)
  const serviceRows = useNotifications(state => state.rows.length)
  const [dueReminders, setDueReminders] = useState<ConfigurationReminder[]>([])
  const notificationCount = unreadUpdates + dueReminders.length + Number(runActive) + Number(documentRunActive) + Number(runUnsaved) + Number(documentRunUnsaved)
  const {presence,preference,selectPresence}=useProfilePresence(employeeId)
  const profileMenu = useRef<HTMLDetailsElement>(null)
  const notificationDialog = useRef<HTMLDialogElement>(null)


  useEffect(() => {
    let cancelled = false
    const ask = (): void => {
      void api.configurationRemindersForMe().then((result) => {
        if (!cancelled && result.ok) setDueReminders(result.value.filter((reminder) => reminder.isDue))
      })
    }
    ask()
    const timer = window.setInterval(ask, 60_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [])

  useEffect(() => {
    if (notificationsOpen) notificationDialog.current?.showModal()
    else notificationDialog.current?.close()
  }, [notificationsOpen])

  useEffect(() => {
    const dismiss = (event: PointerEvent | KeyboardEvent): void => {
      const menu = profileMenu.current
      if (!menu?.open) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        menu.open = false
        menu.querySelector('summary')?.focus()
      } else if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismiss)
    }
  }, [])

  const chatLabel = unreadMessages > 0
    ? `Chat — ${unreadMessages} unread ${unreadMessages === 1 ? 'message' : 'messages'}`
    : 'Chat'

  return <>
    <header className="portal-header">
      <div className="portal-header__inner">
        <button type="button" className="portal-header__brand" onClick={goHome} aria-label="TCF Connect home">
          <img src={brandInfinity} alt="" draggable={false} />
          <span><b>TCF</b> Connect</span>
        </button>
        <div className="portal-header__account home-account">
          <button className="home-notifications" aria-label={chatLabel} onClick={() => showChat()}>
            <GoldIcon kind="chat" />
            {unreadMessages > 0 ? <span className="home-badge">{unreadMessages > 99 ? '99+' : unreadMessages}</span> : null}
          </button>
          <button className="home-notifications" aria-label="Notifications" title={`${notificationCount} notifications`} onClick={() => setNotificationsOpen(true)}>
            <GoldIcon kind="notification" />
            {notificationCount > 0 ? <span className="home-badge">{notificationCount > 99 ? '99+' : notificationCount}</span> : null}
          </button>
          <details className="home-profile" ref={profileMenu}>
            <summary aria-label={`Account menu${authSession?.user.name ? ` for ${authSession.user.name}` : ''}`}>
              <span className="home-avatar"><EmployeePhoto id={authSession?.user.id ?? ""} fallback={<GoldIcon kind="profile" />} /><i className={`home-presence-light is-${presence}`} aria-hidden /></span>
              <ChevronDown size={16} aria-hidden />
            </summary>
            <div className="home-profile__menu">
              <button type="button" className="home-profile__name" onClick={() => {
                if (profileMenu.current) profileMenu.current.open = false
                setOwnProfileOpen(true)
              }} aria-label={`View profile for ${authSession?.user.name ?? 'your account'}`}>{authSession?.user.name}</button>
              <div className="home-profile__identity">
                <span>{employeeId}</span>
                <label className={`home-presence-select is-${presence}`}>
                  <i className="home-presence-light" aria-hidden />
                  <select aria-label="Presence status" value={preference}
                    onChange={(event) => selectPresence(event.target.value as PresenceStatus)}>
                    {PRESENCE_OPTIONS.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                  </select>
                  <ChevronDown size={13} aria-hidden />
                </label>
              </div>
              <div className="home-profile__settings-label"><Settings size={15} aria-hidden />Settings</div>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setVpnSettingsOpen(true) }}><ShieldCheck size={18} aria-hidden />TCF VPN</button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setLoginSettingsOpen(true) }}><ShieldCheck size={18} aria-hidden />Automatic sign-in</button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; useNavigation.getState().openModule('network-monitor') }}><Monitor size={18} aria-hidden />Network Monitor</button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setSupportOpen(true) }}><Monitor size={18} aria-hidden />Remote Desktop</button>
              <button className="home-sound" data-sound-toggle aria-label={soundEnabled ? 'Mute interface sounds' : 'Enable interface sounds'}
                aria-pressed={soundEnabled} onClick={toggleSound}>
                {soundEnabled ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}
                <span>Interface sounds</span><small>{soundEnabled ? 'On' : 'Off'}</small>
              </button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setSoundSettingsOpen(true) }}><SlidersHorizontal size={18} aria-hidden />Choose sounds &amp; hours</button>
              <button onClick={() => { useSession.getState().goTo('settings'); openModule('attendance-mail-sender') }}>
                <Mail size={18} aria-hidden />Email settings
              </button>
              <button className="home-profile__signout" onClick={() => void logout()} disabled={logoutBlocked}
                title={logoutBlocked ? 'Finish the email run and save its report before signing out.' : 'Sign out'}>
                <LogOut size={16} aria-hidden /> Sign out
              </button>
              {logoutBlocked ? <small>Finish the email run and save its report before signing out.</small> : null}
            </div>
          </details>
        </div>
      </div>
    </header>

    <SoundSettingsDialog open={soundSettingsOpen} onClose={() => setSoundSettingsOpen(false)} />
    {ownProfileOpen ? <OwnProfileDialog onClose={() => setOwnProfileOpen(false)} /> : null}
      {loginSettingsOpen && authSession ? <AutomaticLoginDialog employeeId={authSession.user.employeeId} onClose={() => setLoginSettingsOpen(false)} /> : null}
      {vpnSettingsOpen ? <VpnSettingsDialog onClose={() => setVpnSettingsOpen(false)} /> : null}
      {supportOpen && <RemoteSupportDialog onClose={() => setSupportOpen(false)} />}

    <dialog ref={notificationDialog} className="home-dialog" aria-labelledby="global-notifications-title"
      onCancel={() => setNotificationsOpen(false)}
      onClick={(event) => { if (event.target === event.currentTarget) setNotificationsOpen(false) }}>
      <div className="home-dialog__head"><h2 id="global-notifications-title">Notifications</h2>
        <button aria-label="Close notifications" onClick={() => setNotificationsOpen(false)}><X size={21} /></button>
      </div>
      <div className="home-notification-list">
        <ServiceNotifications onClose={() => setNotificationsOpen(false)} />
        {runActive ? <p>Attendance Mail Sender is sending. You can return to the service to view progress.</p> : null}
        {documentRunActive ? <p>Document Mail Sender is sending. You can return to the service to view progress.</p> : null}
        {runUnsaved ? <button onClick={() => openModule('attendance-mail-sender')}>Save your Attendance Mail Sender report</button> : null}
        {documentRunUnsaved ? <button onClick={() => openModule('document-mail-sender')}>Save your Document Mail Sender report</button> : null}
        {dueReminders.map((reminder) => <button key={reminder.id} onClick={() => { setNotificationsOpen(false); openModule('configuration-reminders') }}>
          Update {reminder.configurationName} for {reminder.programName}
        </button>)}
        {!logoutBlocked && dueReminders.length === 0 && serviceRows === 0 ? <p>You're all caught up. No service updates right now.</p> : null}
      </div>
    </dialog>
  </>
}

import { AutomaticLoginDialog } from '@renderer/components/AutomaticLoginDialog'
import { VpnSettingsDialog } from '@renderer/components/VpnSettingsDialog'
import { RemoteSupportDialog } from '@renderer/components/RemoteSupportDialog'
import { Monitor } from 'lucide-react'
import { ServiceNotifications } from '@renderer/components/ServiceNotifications'
import { unreadServiceCount, useNotifications } from '@renderer/state/notifications'
import { EmployeePhoto } from '@renderer/components/EmployeePhoto'
import { OwnProfileDialog } from '@renderer/components/OwnProfileDialog'
import { isProgramEnabled, isProgramVisible } from '@shared/appControl'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, LogOut, Mail, ShieldCheck, Search, Settings, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react'
import { GoldIcon } from '@renderer/components/GoldIcon'
import { useInterfaceSound } from '@renderer/state/interactionFeedback'
import type { DepartmentDefinition } from '@shared/departments'
import type { ConfigurationReminder } from '@shared/configurationReminders'
import { DEPARTMENTS, MODULES, modulesFor } from '@shared/departments'
import { PRESENCE_OPTIONS, type PresenceStatus } from '@shared/presence'
import {useProfilePresence} from '@renderer/state/profilePresence'
import { DEPARTMENT_BADGE } from '@renderer/assets/departments'
import { useDocuments } from '@renderer/state/documents'
import { DepartmentContacts } from './DepartmentContacts'
import { throwBadge } from '@renderer/state/departmentTransition'
import { useNavigation } from '@renderer/state/navigation'
import { useAppControl } from '@renderer/state/appControl'
import { useChat } from '@renderer/state/chat'
import { SoundSettingsDialog } from '@renderer/components/SoundSettingsDialog'
import * as api from '@renderer/state/assetApi'
import { useSession } from '@renderer/state/session'
import { useAuth } from '@renderer/state/auth'
import './HomeScreen.css'
import { DailyHome } from './DailyHome'
import brandInfinity from '@renderer/assets/portal/tcf-connect-infinity.png'

const pause = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms))

/** The one curve the whole transition is timed on. */
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

const LEAVING = 380
const ZOOM_DELAY = 110
const ZOOM = 460

/** The department artwork's full-screen landing size relative to the original. */
const DEPARTMENT_HERO_SCALE = 1.5

/** The caption arrives while the badge is still growing, and lands with it. */
const CAPTION_DELAY = 320
const CAPTION = 300

/** How long the department stands there named before the page takes over. */
const HOLD = 500
const CAPTION_OUT = 220

/** Authenticated department portal. Tool workflows keep their own shells. */
export function HomeScreen(): React.JSX.Element {
  const controls = useAppControl()
  const soundEnabled = useInterfaceSound((state) => state.enabled)
  const toggleSound = useInterfaceSound((state) => state.toggle)
  const openDepartment = useNavigation((s) => s.openDepartment)
  const authSession = useAuth((s) => s.session)
  const logout = useAuth((s) => s.logout)
  const runActive = useSession((s) => s.runActive)
  const runUnsaved = useSession((s) => s.runUnsaved)
  const documentRunActive = useDocuments((s) => s.runActive)
  const documentRunUnsaved = useDocuments((s) => s.runUnsaved)
  const logoutBlocked = runActive || runUnsaved || documentRunActive || documentRunUnsaved
  const openModule = useNavigation((s) => s.openModule)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'home' | 'departments'>('home')
  const [requestFocus, setRequestFocus] = useState(0)
  const [panel, setPanel] = useState<'services' | 'notifications' | null>(null)
  const [contact, setContact] = useState<DepartmentDefinition | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const profileMenu = useRef<HTMLDetailsElement>(null)
  const [ownProfileOpen, setOwnProfileOpen] = useState(false)
  const showChat = useChat((state) => state.show)
  const [soundSettingsOpen, setSoundSettingsOpen] = useState(false)
  const [loginSettingsOpen, setLoginSettingsOpen] = useState(false)
  useEffect(() => {
    if (!authSession?.needsAutomaticEnrollment) return
    const key = 'tcf-automatic-enrollment-offered:' + authSession.user.id
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, '1')
      setLoginSettingsOpen(true)
    }
  }, [authSession?.user.id, authSession?.needsAutomaticEnrollment])
  const [vpnSettingsOpen, setVpnSettingsOpen] = useState(false)
  const [supportOpen, setSupportOpen] = useState(false)
  const employeeId = authSession?.user.employeeId ?? ''
  const {presence,preference,selectPresence}=useProfilePresence(employeeId)
  const [dueReminders, setDueReminders] = useState<ConfigurationReminder[]>([])

  const unreadMessages = useChat((state) => state.messages)
  const unreadUpdates = useNotifications(unreadServiceCount)
  const serviceRows = useNotifications(state => state.rows.length)
  const notificationCount = unreadUpdates + dueReminders.length + Number(runActive) + Number(documentRunActive) + Number(runUnsaved) + Number(documentRunUnsaved)
  const chatLabel = unreadMessages > 0
    ? `Chat โ€” ${unreadMessages} unread ${unreadMessages === 1 ? 'message' : 'messages'}`
    : 'Chat'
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

  const navigateTo = (page: 'home' | 'departments' | 'requests'): void => {
    setView(page === 'departments' ? 'departments' : 'home')
    setQuery('')
    setRequestFocus((value) => page === 'requests' ? value + 1 : 0)
    screen.current?.scrollTo({ top: 0 })
  }

  useEffect(() => {
    const dismiss = (event: PointerEvent | KeyboardEvent): void => {
      for (const menu of [profileMenu.current]) {
        if (!menu?.open) continue
        if (event instanceof KeyboardEvent) {
          if (event.key !== 'Escape') continue
          menu.open = false
          menu.querySelector('summary')?.focus()
        } else if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false
      }
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', dismiss)
    }
  }, [])
  const filtered = DEPARTMENTS.filter((department) =>
    [department.name, department.fullName, department.tagline, DESCRIPTIONS[department.id],
      ...modulesFor(department.id).filter((module) => isProgramVisible(module, controls)).map((module) => `${module.name} ${module.summary}`)]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => {
    if (panel) dialog.current?.showModal()
    else dialog.current?.close()
  }, [panel])

  const screen = useRef<HTMLDivElement>(null)
  const flying = useRef<HTMLImageElement>(null)
  const heroName = useRef<HTMLParagraphElement>(null)
  const heroDetail = useRef<HTMLParagraphElement>(null)
  /**
   * A ref, not state. The second click has to be refused in the same tick as
   * the first, and a state update that has not rendered yet would let a
   * double-click start two transitions and navigate twice.
   */
  const leaving = useRef(false)
  const mounted = useRef(true)

  // Set on the way in as well as cleared on the way out. `<StrictMode>` mounts
  // twice in development, and a cleanup-only effect leaves this permanently
  // false after the first simulated unmount โ€” which silently swallowed the
  // navigation at the end of `choose` and left the badge sitting in the middle
  // of the screen for ever.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /**
   * Opening a department, as one movement.
   *
   * The other departments leave towards whichever edge of the window each is
   * already nearest โ€” measured per card rather than assumed from its position
   * in the list, because the five wrap 3 + 2 and the middle card of the second
   * row is on a different side of the centre line than the middle card of the
   * first. The chosen badge is lifted onto a fixed-position copy of itself and
   * blown up to the middle of the window; the copy is what makes it possible,
   * since the real one is inside a card that is about to stop existing.
   *
   * `DepartmentScreen` finishes the movement. It is told where the badge was
   * left, and settles the same picture into its heading โ€” see
   * `state/departmentTransition.ts`.
   */
  const choose = async (definition: DepartmentDefinition, card: HTMLElement): Promise<void> => {
    const department = definition.id
    if (leaving.current) return
    leaving.current = true

    // The whole transition is decoration. Somebody who has asked for less
    // motion gets the department, immediately, and none of it.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      openDepartment(department)
      return
    }

    // Any card โ€” the department grid's or the daily home's shortcut row โ€” holds
    // exactly one picture, and it is the badge. Looking for the tag rather than
    // a class is what lets both layouts share this.
    const badge = card.querySelector<HTMLImageElement>('img')
    const copy = flying.current
    if (!badge || !copy) {
      openDepartment(department)
      return
    }

    const from = badge.getBoundingClientRect()
    copy.src = DEPARTMENT_BADGE[department]
    // Decode the original PNG before showing its flying copy. The artwork is
    // already cached by the card, so this normally resolves immediately and
    // prevents a soft placeholder frame at the start of the zoom.
    try {
      await copy.decode()
    } catch {
      // A decoded card image is still available through the browser cache.
    }
    if (!mounted.current) return

    // Lay the compositor surface out at its largest size from the beginning,
    // then start it scaled down over the card. This avoids rasterizing a small
    // card-sized texture and magnifying that texture during the zoom, which is
    // what made otherwise high-resolution department artwork look blurred.
    const size = Math.min(window.innerWidth * 0.4, window.innerHeight * 0.5) * DEPARTMENT_HERO_SCALE
    const initialScale = from.width / size
    const finalHeight = from.height / initialScale
    const left = (window.innerWidth - size) / 2
    const top = window.innerHeight * 0.48 - finalHeight / 2
    Object.assign(copy.style, {
      left: `${from.left}px`,
      top: `${from.top}px`,
      width: `${size}px`,
      height: `${finalHeight}px`,
      opacity: '1',
      transform: `scale(${initialScale})`
    })
    badge.style.visibility = 'hidden'

    // The other departments are the chosen card's own siblings, whichever list
    // it was clicked in. Nothing else shares a parent with a department card in
    // either layout, so this needs no selector and cannot go looking for `.dept`
    // on a screen that has none.
    const peers = Array.from(card.parentElement?.children ?? []).filter(
      (element): element is HTMLElement => element instanceof HTMLElement && element !== card
    )

    const middle = window.innerWidth / 2
    for (const other of peers) {
      const box = other.getBoundingClientRect()
      const exitsLeft = (box.left + box.right) / 2 < middle
      const dx = exitsLeft ? -(box.right + 48) : window.innerWidth - box.left + 48
      other.animate(
        [
          { transform: 'translateX(0)', opacity: 1 },
          { transform: `translateX(${dx}px)`, opacity: 0 }
        ],
        { duration: LEAVING, easing: EASE, fill: 'forwards' }
      )
    }

    /*
     * Everything else on the screen, found by walking out from the card and
     * taking each level's siblings.
     *
     * This replaced a list of `.home__chrome` markers, which could not survive
     * the daily home: its whole page is one element, and marking that would
     * have faded the shortcut row along with it โ€” the departments would never
     * have been seen leaving. Walking out skips every ancestor of the card by
     * construction, so the row it sits in stays up for exactly as long as its
     * peers need to fly off it.
     */
    const keep = new Set<Element>([card, copy, ...peers])
    if (heroName.current) keep.add(heroName.current)
    if (heroDetail.current) keep.add(heroDetail.current)

    const fading: HTMLElement[] = [card]
    for (let node: HTMLElement | null = card; node && node !== screen.current; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement?.children ?? [])) {
        if (sibling instanceof HTMLElement && !keep.has(sibling)) fading.push(sibling)
      }
    }

    for (const furniture of fading) {
      furniture.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 240,
        easing: 'ease-out',
        fill: 'forwards'
      })
    }

    const zoom = copy.animate(
      [
        { transform: `translate(0px, 0px) scale(${initialScale})` },
        { transform: `translate(${left - from.left}px, ${top - from.top}px) scale(1)` }
      ],
      { duration: ZOOM, delay: ZOOM_DELAY, easing: EASE, fill: 'forwards' }
    )

    /*
     * The caption is placed off the badge's landing box rather than laid out
     * around it. The badge is a fixed-position copy being moved by a transform,
     * so there is no flow for two lines of text to sit in โ€” but the box it is
     * flying to is known before it sets off, and these hang off its edges.
     */
    const caption = [heroName.current, heroDetail.current].filter((e): e is HTMLParagraphElement => e !== null)
    if (heroName.current) {
      heroName.current.textContent = definition.fullName
      heroName.current.style.bottom = `${window.innerHeight - top + 26}px`
    }
    if (heroDetail.current) {
      heroDetail.current.textContent = definition.tagline
      heroDetail.current.style.top = `${top + finalHeight + 22}px`
    }
    const arriving = caption.map((line) =>
      line.animate(
        [
          { opacity: 0, transform: 'translateY(10px)' },
          { opacity: 1, transform: 'translateY(0)' }
        ],
        { duration: CAPTION, delay: CAPTION_DELAY, easing: EASE, fill: 'forwards' }
      )
    )

    try {
      await Promise.all([zoom.finished, ...arriving.map((a) => a.finished)])
      await pause(HOLD)
      // Faded out here rather than left to vanish with the screen: this
      // component is unmounted the instant the route changes, and a caption
      // that is still on screen at that moment is a cut, not a transition.
      await Promise.all(
        caption.map(
          (line) =>
            line.animate([{ opacity: 1 }, { opacity: 0 }], {
              duration: CAPTION_OUT,
              easing: 'ease-in',
              fill: 'forwards'
            }).finished
        )
      )
    } catch {
      return // Unmounted mid-flight; the route has already moved on.
    }
    if (!mounted.current) return

    throwBadge({ department, left, top, size })
    openDepartment(department)
  }

  return (
    <div className={`home home--${view}`} ref={screen}>
      <header className="home-topbar">
        <div className="home-topbar__inner">
          <button className="home-brand" onClick={() => navigateTo('home')} aria-label="TCF Connect home">
            <img src={brandInfinity} alt="" draggable={false} />
            <span><b>TCF</b> Connect</span>
          </button>
          {/*
            The search, in the middle of the bar.
            *
            * There was a three-line menu here โ€” Home, Departments, My Requests
            * โ€” and the customer asked for it gone on 24 Sep 2026. Nothing was
            * lost with it: the brand at the left is Home, the daily home's own
            * "View all departments" link is Departments, and My Requests is a
            * panel on the home screen rather than somewhere to navigate to.
            *
            * Only on the home view: Departments has its own large search in its
            * heading, and both are bound to the same query, so showing this one
            * there too would be two boxes for one search. The slot is kept
            * either way so the brand and the account buttons do not jump when
            * the view changes.
          */}
          <div className="home-topbar__search">
            {view === 'home' && <div className="home-search home-search--bar">
              <Search size={17} strokeWidth={1.9} aria-hidden />
              <input type="search" aria-label="Search programs, services and departments"
                placeholder="Search programs, services or departmentsโ€ฆ"
                value={query} onChange={(event) => setQuery(event.target.value)} />
              {query && <button aria-label="Clear search" onClick={() => setQuery('')}><X size={16} aria-hidden /></button>}
            </div>}
          </div>
          <div className="home-account">
            <button className="home-notifications" aria-label={chatLabel} onClick={() => showChat()}>
              <GoldIcon kind="chat" />
              {unreadMessages > 0 && <span className="home-badge">{unreadMessages > 99 ? '99+' : unreadMessages}</span>}
            </button>
            <button className="home-notifications" aria-label="Notifications" title={`${notificationCount} notifications`} onClick={() => setPanel('notifications')}>
              <GoldIcon kind="notification" />
              {notificationCount > 0 && <span className="home-badge">{notificationCount > 99 ? '99+' : notificationCount}</span>}
            </button>
            <details className="home-profile" ref={profileMenu}>
              {/* No name in the bar: the signed-in card on the home view carries it. */}
              <summary aria-label={`Account menu${authSession?.user.name ? ` for ${authSession.user.name}` : ''}`}><span className="home-avatar"><EmployeePhoto id={authSession?.user.id ?? ""} fallback={<GoldIcon kind="profile" />} /><i className={`home-presence-light is-${presence}`} aria-hidden /></span><ChevronDown size={16} aria-hidden /></summary>
              <div className="home-profile__menu">
                <button type="button" className="home-profile__name" onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setOwnProfileOpen(true) }} aria-label={`View profile for ${authSession?.user.name}`}>{authSession?.user.name}</button>
                <div className="home-profile__identity">
                  <span>{employeeId}</span>
                  <label className={`home-presence-select is-${presence}`}>
                    <i className="home-presence-light" aria-hidden />
                    <select
                      aria-label="Presence status"
                      value={preference}
                      onChange={(event) => selectPresence(event.target.value as PresenceStatus)}
                    >
                      {PRESENCE_OPTIONS.map((option) => (
                        <option value={option.value} key={option.value}>{option.label}</option>
                      ))}
                    </select>
                    <ChevronDown size={13} aria-hidden />
                  </label>
                </div>
                <div className="home-profile__settings-label"><Settings size={15} aria-hidden />Settings</div>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setVpnSettingsOpen(true) }}><ShieldCheck size={18} aria-hidden />TCF VPN</button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setLoginSettingsOpen(true) }}><ShieldCheck size={18} aria-hidden />Automatic sign-in</button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; useNavigation.getState().openModule('network-monitor') }}><Monitor size={18} aria-hidden />Network Monitor</button>
              <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setSupportOpen(true) }}><Monitor size={18} aria-hidden />Remote Desktop</button>
                <button className="home-sound" data-sound-toggle aria-label={soundEnabled ? 'Mute interface sounds' : 'Enable interface sounds'} aria-pressed={soundEnabled} onClick={toggleSound}>{soundEnabled ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}<span>Interface sounds</span><small>{soundEnabled ? 'On' : 'Off'}</small></button>
                <button onClick={() => { if (profileMenu.current) profileMenu.current.open = false; setSoundSettingsOpen(true) }}><SlidersHorizontal size={18} aria-hidden />Choose sounds &amp; hours</button>
                <button onClick={() => { useSession.getState().goTo('settings'); openModule('attendance-mail-sender') }}><Mail size={18} aria-hidden />Email settings</button>
                <button className="home-profile__signout" onClick={() => void logout()} disabled={logoutBlocked}
                  title={logoutBlocked ? 'Finish the email run and save its report before signing out.' : 'Sign out'}>
                  <LogOut size={16} aria-hidden /> Sign out
                </button>
                {logoutBlocked && <small>Finish the email run and save its report before signing out.</small>}
              </div>
            </details>
          </div>
        </div>
      </header>

      {ownProfileOpen ? <OwnProfileDialog onClose={() => setOwnProfileOpen(false)} /> : null}
      {loginSettingsOpen && authSession ? <AutomaticLoginDialog employeeId={authSession.user.employeeId} onClose={() => setLoginSettingsOpen(false)} /> : null}
      {vpnSettingsOpen ? <VpnSettingsDialog onClose={() => setVpnSettingsOpen(false)} /> : null}
      {supportOpen && <RemoteSupportDialog onClose={() => setSupportOpen(false)} />}
      <SoundSettingsDialog open={soundSettingsOpen} onClose={() => setSoundSettingsOpen(false)} />

      {view === 'home' ? <><RunningElsewhere /><DailyHome key={authSession?.user.id} userId={authSession?.user.id || 'guest'} name={authSession?.user.name || ''} session={authSession} query={query} onDepartments={() => navigateTo('departments')} onContact={setContact} onUseServices={(department, card) => void choose(department, card)} requestFocus={requestFocus} /></> : <main className="home-main">
        <header className="home__head">
          <p className="home__eyebrow">Department Services</p>
          <h1 className="home__title">Choose the department you need</h1>
          <p className="home__lede">Access services and connect with your team, all in one place.</p>
          <div className="home-search">
            <Search size={24} strokeWidth={1.8} aria-hidden />
            <input ref={searchInput} type="search" aria-label="Search departments or services" placeholder="Search departments or services..." value={query} onChange={(event) => setQuery(event.target.value)} />
            {query && <button aria-label="Clear search" onClick={() => { setQuery(''); searchInput.current?.focus() }}><X size={19} aria-hidden /></button>}
          </div>
        </header>
        <RunningElsewhere />
        <div className="home__grid" aria-label="Departments">
          {filtered.map((department) => (
            <article className="dept" key={department.id} aria-labelledby={`department-${department.id}`}>
              <img className="dept__badge" src={DEPARTMENT_BADGE[department.id]} alt="" draggable={false} />
              <div className="dept__content">
                <h2 className="dept__name" id={`department-${department.id}`}>{department.id === 'ma' ? 'M&A' : department.name}</h2>
                <p className="dept__tagline">{DESCRIPTIONS[department.id]}</p>
                <div className="dept__actions">
                  <button className="dept__service" aria-label={`Use ${department.name} services`} onClick={(event) => {
                    const card = event.currentTarget.closest<HTMLElement>('.dept')
                    if (card) void choose(department, card)
                  }}>Use Services <ArrowRight size={18} aria-hidden /></button>
                  <button className="dept__contact" aria-label={`Contact ${department.name}`} onClick={() => setContact(department)}>Contact</button>
                </div>
              </div>
            </article>
          ))}
          {filtered.length === 0 && <div className="home-empty" role="status"><Search size={30} aria-hidden /><h2>No departments or services found</h2><p>Try a department name or a service such as attendance.</p><button onClick={() => setQuery('')}>Show all departments</button></div>}
        </div>
        <span className="home-sr-only" role="status">{query ? `${filtered.length} departments found` : ''}</span>
      </main>}

      {view === 'departments' && <><div className="home-motto home-motto--left" aria-hidden>One<br />Team<br />A Brighter<br />Thailand<i /></div>
      <div className="home-motto home-motto--right" aria-hidden>People<br />Services<br />A Stronger<br />Tomorrow<i /></div>
      <div className="home-motto home-motto--bottom-left" aria-hidden>Local<br />Expertise<br />Global<br />Possibilities<i /></div>
      <div className="home-motto home-motto--bottom-right" aria-hidden>People<br />Ideas<br />Partnership<br />Progress<i /></div></>}

      <dialog ref={dialog} className="home-dialog" aria-labelledby="portal-dialog-title" onCancel={() => setPanel(null)} onClick={(event) => { if (event.target === event.currentTarget) setPanel(null) }}>
        <div className="home-dialog__head"><h2 id="portal-dialog-title">{panel === 'services' ? 'My Services' : 'Notifications'}</h2><button aria-label="Close dialog" onClick={() => setPanel(null)}><X size={21} /></button></div>
        {panel === 'services' ? <><p>Explore the services available in TCF Connect.</p><div className="home-service-list">{MODULES.filter((module) => module.placement !== 'profile' && isProgramVisible(module, controls)).map((module) => <button key={module.id} disabled={!isProgramEnabled(module, controls)} onClick={() => openModule(module.id)}><span><strong>{module.name}</strong><small>{isProgramEnabled(module, controls) ? 'Available' : 'Off'}</small></span><ArrowRight size={18} /></button>)}</div></> : <div className="home-notification-list">
        <ServiceNotifications onClose={() => setPanel(null)} />
          {runActive && <p>Attendance Mail Sender is sending. You can return to the service to view progress.</p>}
          {documentRunActive && <p>Document Mail Sender is sending. You can return to the service to view progress.</p>}
          {runUnsaved && <button onClick={() => openModule('attendance-mail-sender')}>Save your Attendance Mail Sender report <ArrowRight size={17} /></button>}
          {documentRunUnsaved && <button onClick={() => openModule('document-mail-sender')}>Save your Document Mail Sender report <ArrowRight size={17} /></button>}
          {dueReminders.map((reminder) => <button key={reminder.id} onClick={() => { setPanel(null); openModule('configuration-reminders') }}>
            Update {reminder.configurationName} for {reminder.programName} <ArrowRight size={17} />
          </button>)}
          {!logoutBlocked && dueReminders.length === 0 && serviceRows === 0 && <p>You're all caught up. No service updates right now.</p>}
        </div>}
      </dialog>
      {contact && <DepartmentContacts department={contact} onClose={() => setContact(null)} />}
      <p className="home__hero-name" ref={heroName} aria-hidden />
      <img className="home__flying" ref={flying} alt="" draggable={false} aria-hidden />
      <p className="home__hero-detail" ref={heroDetail} aria-hidden />
    </div>
  )
}

const DESCRIPTIONS = {
  accounting: 'Accounting, tax and financial reporting',
  audit: 'Audit, assurance and financial review',
  hr: 'People, benefits and development',
  it: 'IT systems, software and support',
  legal: 'Legal matters, contracts and advice',
  ma: 'Mergers and acquisitions'
}

/**
 * A run does not stop because the operator walked away from its screen โ€” the
 * loop is in the main process and the progress events keep arriving. So the
 * home screen says so, rather than looking idle while seventy emails go out.
 */
function RunningElsewhere(): React.JSX.Element | null {
  const runCurrent = useSession((s) => s.runCurrent)
  const runActive = useSession((s) => s.runActive)

  if (!runActive || !runCurrent) return null

  return (
    <p className="home__running" role="status">
      <span className="home__pulse" aria-hidden />
      Attendance Mail Sender is still sending โ€” {runCurrent.index + 1} of {runCurrent.total}.
    </p>
  )
}


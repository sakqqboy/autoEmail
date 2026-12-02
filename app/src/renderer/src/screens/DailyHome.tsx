import { bangkokDateKey, companyDayInfo, COMPANY_HOLIDAY_YEARS } from '@shared/companyCalendar'
import { departmentPrograms, isProgramEnabled, isProgramVisible } from '@shared/appControl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Clock3, LockKeyhole, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { GoldIcon } from '@renderer/components/GoldIcon'
import { ServiceArtwork } from '@renderer/components/ServiceArtwork'
import { ProfileCard } from '@renderer/components/ProfileCard'
import { NewStarterWelcome } from '@renderer/components/NewStarterWelcome'
import { DailyLeaveDialog } from '@renderer/components/DailyLeaveDialog'
import { EmployeeProfileDialog } from '@renderer/components/EmployeeProfileDialog'
import { AttendanceRecord } from './AttendanceRecord'
import { HomeConnections } from './HomeConnections'
import { DEPARTMENTS, findModule, MODULES, type DepartmentDefinition, type DepartmentId, type ModuleId } from '@shared/departments'
import { useNavigation } from '@renderer/state/navigation'
import { useAppControl } from '@renderer/state/appControl'
import { useNetworkAlarm } from '@renderer/state/networkMonitor'
import * as api from '@renderer/state/assetApi'
import {
  homeTaskDayTone,
  frequentlyUsedProgramIds,
  readHomeData,
  readHomeTaskDetails,
  saveHomeData,
  validHomeTaskTimeRange,
  withProgramUse,
  writeHomeTaskDetails,
  type HomeData,
  type HomeTask,
  type HomeTaskStatus,
  type RequestDraft
} from '@shared/homeData'
import { signedInProfile, type SignedInProfile } from '@shared/signedInProfile'
import { profileFromUser } from '@shared/employeeProfile'
import type { NewStarter } from '@shared/provisioning'
import type { ConfigurationReminder } from '@shared/configurationReminders'
import type { AuthSession } from '@shared/auth'
import type { WorkforcePresenceSummary } from '@shared/workforcePresence'
import { overtimeDuration } from '@shared/attendance'
import {resetAttendanceDay,watchAttendanceDay} from '@shared/attendanceDay'
import infinityGlobeVideo from '@renderer/assets/infinity-globe-rotation-4K.mp4'
import './DailyHome.css'
import './AttendanceRecord.css'

/**
 * The workspace screen, laid out to the customer's mock-up.
 *
 * ── The globe has no box around it ───────────────────────────────────────
 *
 * The logo is an H.264 video, and H.264 has no alpha channel: every frame is
 * the globe on a navy ground of its own — rgb(0, 17, 43) at the median, from
 * rgb(0, 14, 39) to rgb(0, 18, 46) at the corners, measured off frames that
 * Chromium decoded rather than read off the picture. That ground is not the
 * page's, so the video showed as a lighter rectangle behind the heading.
 *
 * `mix-blend-mode: screen` looks as though it lifts a dark ground, and here it
 * does not: `.daily` and `.daily-cosmic-logo` each carry a z-index, so each is
 * its own stacking context, and a blend sees only its own context — the halo
 * drawn behind the video, never the page behind that. Measured, not assumed:
 * with the ground filtered down to pure black, `screen` left a black box; with
 * both z-indexes set to `auto`, the same frame vanished into the page. That
 * is not the fix either — a transform, opacity or filter on any ancestor, the
 * department transition included, would isolate it again.
 *
 * So the ground is taken out of the pixels by the SVG filter beside the video,
 * which works whatever sits above it. Each pixel loses the ground,
 * c′ = (c − g) / (1 − g), and becomes as opaque as the sum of what is left.
 * SVG has no division, which a colour key needs; `feComposite`'s arithmetic
 * mode works on premultiplied values instead, and premultiplied (c′, a) is
 * exactly a lit pixel over nothing. It is fed the *inverse* of c′ because that
 * image's alpha of 1 is what `k4` cancels — which is also why the frame is
 * laid over black first. `object-fit: contain` leaves transparent bars either
 * side of the picture, a transparent pixel has no alpha of 1 to cancel, and
 * the first build of this filter painted both bars white.
 *
 * Replace the video and measure its ground again. A ground lighter than
 * `COSMIC_GROUND` comes back as a faint box; a darker one costs only the
 * faintest haze.
 *
 * ── …and nothing lights it from behind ───────────────────────────────────
 *
 * Keyed, most of the globe's ocean has a coverage of 0.1 to 0.3 — it is
 * largely see-through. The halo behind the video showed through it and
 * `screen` brightened it against that halo, so the globe read as washed out
 * and soft. The halo now has a hole exactly where the globe is (the geometry
 * is in the stylesheet). With it the globe's mean luma fell from 87 to 64 and
 * its edge detail rose, while the haze around it kept 93% of its light.
 *
 * The latest visual brief deliberately reduces that aura: the added halo is
 * now disabled, compositing is normal, and brightness is .82 after a modest
 * contrast grade. The key and masks stay unchanged so the navy rectangle does
 * not return. Do not raise ocean coverage to reduce haze: an earlier trial
 * left a dark cloud because the ocean and haze share the same coverage.
 */

/** The logo video's ground in sRGB, 0–1, a few levels above the lightest of it. */
const COSMIC_GROUND = { r: 0.02, g: 0.085, b: 0.2 }
const unground = (ground: number): { slope: number; intercept: number } =>
  ({ slope: -1 / (1 - ground), intercept: 1 / (1 - ground) })

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const HERO_WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Asia/Bangkok' })
const dateKey = (year: number, month: number, day: number): string =>
  `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
const readableDate = (date: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
    .format(new Date(`${date}T12:00:00`))
const readableUpdated = (date: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(date))

type TaskEditorState = Pick<HomeTask, 'date' | 'title' | 'details' | 'status'> & {
  taskId?: string
  startTime: string
  endTime: string
}
type ArrivalNotice = { id: string; name: string; key: string }

const ArrivalNotification = ({ notice }: { notice: ArrivalNotice }): React.JSX.Element => {
  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const notification = element.current
    if (!notification) return
    try {
      notification.showPopover()
    } catch {
      // A renderer shutting down can detach the element between commit and effect.
    }
    return () => {
      if (notification.matches(':popover-open')) notification.hidePopover()
    }
  }, [])
  return <div ref={element} popover="manual" className="daily-arrival-notice" role="status" aria-live="polite">
    <Sparkles size={18} aria-hidden />
    <span>{notice.name} has arrived at the office.</span>
  </div>
}

const TASK_STATUS_LABEL: Record<HomeTaskStatus, string> = {
  'in-progress': 'In progress',
  'completed-on-time': 'Completed on time',
  'completed-late': 'Completed late'
}

interface HomeService {
  id: string
  name: string
  summary: string
  department: DepartmentId
  status?: 'ready' | 'planned'
}

const SERVICES: readonly HomeService[] = [
  { id: 'attendance', name: 'Attendance Record', summary: 'View clock-in and clock-out history', department: 'hr' },
  { id: 'documents', name: 'Document Request', summary: 'Draft a request for a certificate or document', department: 'hr' },
  { id: 'it-support', name: 'IT Support', summary: 'Draft an issue report for the IT team', department: 'it' },
  ...MODULES.filter((module) => module.placement !== 'profile').map((module) => ({
    id: module.id, name: module.name, summary: module.summary, department: module.department,
    status: module.status
  }))
]

const SEARCH_ALIASES: Record<string, string> = {
  attendance: 'เรียกดูเวลาเข้างาน เวลาเข้างาน', documents: 'ขอเอกสารออนไลน์ หนังสือรับรอง',
  'it-support': 'แจ้งปัญหาไอที ช่วยเหลือ', 'employee-directory': 'ทะเบียนพนักงาน รายชื่อพนักงาน',
  'time-attendance': 'เครื่องสแกนนิ้ว บันทึกเวลา ลงเวลา เข้างาน finger scan time attendance',
  'attendance-mail-sender': 'ส่งอีเมลเวลาเข้างาน', 'document-mail-sender': 'ส่งเอกสาร อีเมล',
  'asset-accounting': 'คลังอุปกรณ์ บัญชี เบิกของ', 'asset-hr': 'คลังอุปกรณ์ บุคคล เบิกของ',
  'asset-it': 'คลังอุปกรณ์ ไอที เบิกของ', 'asset-legal': 'คลังอุปกรณ์ กฎหมาย เบิกของ',
  'asset-ma': 'คลังอุปกรณ์ ควบรวม เบิกของ',
  'email-signature': 'ลายเซ็นอีเมล เทมเพลตอีเมล',
  'it-issue-report': 'แจ้งปัญหาไอที แจ้งซ่อม เคส',
  'new-employee-email': 'ขออีเมลพนักงานใหม่ เปิดอีเมล',
  'announcement-accounting': 'ประกาศ บัญชี', 'announcement-hr': 'ประกาศ บุคคล',
  'announcement-it': 'ประกาศ ไอที', 'announcement-legal': 'ประกาศ กฎหมาย',
  'announcement-ma': 'ประกาศ ควบรวม',
  accounting: 'บัญชี การเงิน ภาษี', hr: 'บุคคล ทรัพยากรบุคคล', it: 'ไอที เทคโนโลยีสารสนเทศ',
  legal: 'กฎหมาย สัญญา', ma: 'ควบรวม ซื้อกิจการ'
}

function AllProgramsDialog({ open, services, canOpen, onClose, onOpen, onDepartments }: {
  open: boolean
  services: readonly HomeService[]
  canOpen: (service: HomeService) => boolean
  onClose: () => void
  onOpen: (service: HomeService) => void
  onDepartments: () => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const available = services.filter(canOpen).length
  const networkAlarm = useNetworkAlarm()

  useEffect(() => {
    const current = dialog.current
    if (!current) return
    if (open && !current.open) current.showModal()
    else if (!open && current.open) current.close()
  }, [open])

  return <dialog ref={dialog} className="home-dialog daily-programs-dialog"
    aria-labelledby="daily-programs-title" onCancel={onClose} onClose={onClose}>
    <header className="daily-programs-dialog__head">
      <div>
        <span>TCF Connect directory</span>
        <h2 id="daily-programs-title">All programs</h2>
        <p>{services.length} programs across all departments · {available} available with your access</p>
        <button className="daily-link" type="button" onClick={onDepartments}>View all departments</button>
      </div>
      <button type="button" aria-label="Close all programs" onClick={onClose}><X size={20} aria-hidden /></button>
    </header>
    <div className="daily-programs-dialog__groups">
      {DEPARTMENTS.map((department) => {
        const departmentServices = services.filter((service) => service.department === department.id)
        if (departmentServices.length === 0) return null
        return <section className="daily-programs-dialog__group" key={department.id}>
          <h3><span />{department.fullName}<b>{departmentServices.length}</b></h3>
          <div className="daily-programs-dialog__list">
            {departmentServices.map((service) => {
              const allowed = canOpen(service)
              const module = findModule(service.id as ModuleId)
              return <button type="button" key={service.id}
                className={`daily-program-card daily-program-card--${module?.audience ?? 'service'}${allowed && networkAlarm && service.id === 'network-monitor' ? ' network-alarm' : ''}${allowed ? '' : ' is-locked'}`}
                disabled={!allowed}
                aria-label={allowed ? `Open ${service.name}` : `${service.name} is restricted to ${department.name}`}
                onClick={() => { onClose(); onOpen(service) }}>
                <span className="daily-program-card__art" aria-hidden><ServiceArtwork service={service.id} /></span>
                <span className="daily-program-card__copy">
                  <span className="daily-program-card__title">
                    <strong>{service.name}</strong>
                    {allowed && networkAlarm && service.id === 'network-monitor' ? <span className="network-program-warning">Device alert</span> : null}
                    {!allowed ? <i><LockKeyhole size={10} aria-hidden />Restricted</i> : null}
                  </span>
                  <small>{service.summary}</small>
                </span>
                <ChevronRight size={18} aria-hidden />
              </button>
            })}
          </div>
        </section>
      })}
    </div>
  </dialog>
}

export function DailyHome({ userId, name, session, query, onDepartments, onContact, onChat, onUseServices }: {
  userId: string; name: string
  /** Whose sign-in this is. The heading is their name — see `@shared/signedInProfile`. */
  session: AuthSession | null
  /** The search itself lives in the top bar now (`HomeScreen`); this only filters by it. */
  query: string
  onDepartments: () => void; onContact: (department: DepartmentDefinition) => void
  onChat: () => void
  onUseServices: (department: DepartmentDefinition, entry: HTMLElement) => void
}): React.JSX.Element {
  const openModule = useNavigation((state) => state.openModule)
  const controls = useAppControl()
  const networkAlarm = useNetworkAlarm()
  const [data, setData] = useState<HomeData>(() => readHomeData(localStorage, userId))
  const [notice, setNotice] = useState('')
  const [allProgramsOpen, setAllProgramsOpen] = useState(false)
  const [servicePage, setServicePage] = useState(0)
  const [editor, setEditor] = useState<RequestDraft | null>(null)
  const [taskEditor, setTaskEditor] = useState<TaskEditorState | null>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendarDate, setCalendarDate] = useState(() => {
    const [year, month] = bangkokDateKey().split('-').map(Number)
    return { year: year!, month: month! - 1 }
  })
  const [draftList, setDraftList] = useState<{ department: DepartmentId; title: string } | null>(null)
  const [attendance, setAttendance] = useState(false)
  const [todayKey, setTodayKey] = useState(bangkokDateKey)
  const [newStarters, setNewStarters] = useState<NewStarter[]>([])
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [configurationReminders, setConfigurationReminders] = useState<ConfigurationReminder[]>([])
  const [workforce, setWorkforce] = useState<WorkforcePresenceSummary | null>(null)
  const [workforceLoading, setWorkforceLoading] = useState(false)
  const [workforceError, setWorkforceError] = useState('')
  const [workforceOpen, setWorkforceOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [personalSection, setPersonalSection] = useState<'attendance' | 'leave' | null>(null)
  const [leaveCount, setLeaveCount] = useState<number | null>(null)
  const [leaveMessage, setLeaveMessage] = useState('Loading today\'s leave')
  const [arrivalQueue, setArrivalQueue] = useState<ArrivalNotice[]>([])
  const [arrivalNotice, setArrivalNotice] = useState<ArrivalNotice | null>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const localHomeRevision = useRef(0)
  const centralHomeSaves = useRef<Promise<void>>(Promise.resolve())

  const queueCentralHomeSave = useCallback((next: HomeData, showFailure: boolean): void => {
    // Keep saves from this window in order. Without this queue, a slower older
    // PUT could arrive after the newest task edit and replace it centrally.
    centralHomeSaves.current = centralHomeSaves.current
      .catch(() => undefined)
      .then(async () => {
        const result = await api.saveSharedHome(next)
        if (!result.ok && showFailure) {
          setNotice('Saved on this computer. The central workspace will be updated when the server is available.')
        }
      })
  }, [])

  useEffect(() => {
    let live = true
    const local = readHomeData(localStorage, userId)
    const revision = localHomeRevision.current
    void api.sharedHome().then((result) => {
      if (!live || !result.ok || localHomeRevision.current !== revision) return
      if (result.value.rowVersion > 0) {
        saveHomeData(localStorage, userId, result.value.data)
        setData(result.value.data)
      } else if (local.drafts.length || local.tasks.length || Object.keys(local.programUsage).length) {
        // First central run: preserve what was already on this workstation.
        queueCentralHomeSave(local, false)
      }
    })
    return () => { live = false }
  }, [queueCentralHomeSave, userId])
  const seenArrivals = useRef<{ day: string; employeeIds: Set<string> } | null>(null)

  useEffect(() => {
    let cancelled = false
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
    const seenKey = `tcf-new-starter-welcome:${userId}:${day}`
    void api.newStartersToday().then((result) => {
      if (cancelled || !result.ok) return
      setNewStarters(result.value)
      if (result.value.length && !localStorage.getItem(seenKey)) {
        localStorage.setItem(seenKey, 'shown')
        setWelcomeOpen(true)
      }
    })
    return () => { cancelled = true }
  }, [userId])

  useEffect(() => {
    let cancelled = false
    void api.configurationRemindersForMe().then((result) => {
      if (!cancelled && result.ok) setConfigurationReminders(result.value)
    })
    return () => { cancelled = true }
  }, [userId])

  const workforcePending = useRef(false)
  const workforceRefreshQueued = useRef(false)
  const attendanceDay = useRef('')
  const loadWorkforce = useCallback(async (force = false): Promise<void> => {
    const read = window.api.organization?.workforcePresence
    if (!read) return
    const day = bangkokDateKey()
    if (attendanceDay.current !== day) {
      attendanceDay.current = day
      setWorkforce(previous=>resetAttendanceDay(previous,day))
      setWorkforceError('')
      seenArrivals.current = null
      setArrivalQueue([])
      setArrivalNotice(null)
    }
    if (workforcePending.current) { if(force)workforceRefreshQueued.current=true; return }
    workforcePending.current = true
    setWorkforceLoading(true)
    try {
      const result = await read(force)
      // A read started yesterday must never restore yesterday's counter after midnight.
      if(day!==bangkokDateKey()){workforceRefreshQueued.current=true;return}
      if (result.ok) {
        if(result.value.workDate&&result.value.workDate!==day)return
        const previous = seenArrivals.current
        if (!previous) {
          seenArrivals.current = {
            day,
            employeeIds: new Set(result.value.arrivals.map((arrival) => arrival.employeeId))
          }
        } else {
          if (previous.day !== day) {
            previous.day = day
            previous.employeeIds.clear()
          }
          const newlyArrived = result.value.arrivals.filter((arrival) =>
            !previous.employeeIds.has(arrival.employeeId))
          for (const arrival of newlyArrived) previous.employeeIds.add(arrival.employeeId)
          if (newlyArrived.length > 0) {
            const stamp = Date.now()
            setArrivalQueue((queue) => [
              ...queue,
              ...newlyArrived.map((arrival, index) => ({
                id: arrival.employeeId,
                name: arrival.fullName,
                key: `${day}-${arrival.employeeId}-${stamp + index}`
              }))
            ])
          }
        }
        setWorkforce(result.value)
        setWorkforceError('')
      } else {
        setWorkforceError(result.error.detail || result.error.message)
      }
    } catch {
      setWorkforceError('Today\'s workforce attendance could not be loaded.')
    } finally {
      workforcePending.current = false
      setWorkforceLoading(false)
      if(workforceRefreshQueued.current){workforceRefreshQueued.current=false;void loadWorkforce(true)}
    }
  }, [])

  useEffect(() => {
    const unsubscribe=window.api.organization?.onWorkforceChanged?.(()=>{void loadWorkforce(true)})
    const boundary=watchAttendanceDay(()=>{
      setTodayKey(bangkokDateKey())
      void loadWorkforce(true)
    })
    const resume=()=>boundary.check()
    window.addEventListener('focus',resume)
    document.addEventListener('visibilitychange',resume)
    void loadWorkforce()
    const refresh = window.setInterval(() => { void loadWorkforce() }, 60 * 1000)
    return () => {window.clearInterval(refresh);unsubscribe?.();boundary.stop();window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume)}
  }, [loadWorkforce, userId])

  useEffect(() => {
    let cancelled = false
    let pending = false
    setLeaveCount(null)
    setLeaveMessage('Loading today\'s leave')
    const refresh = async (): Promise<void> => {
      if (pending) return
      pending = true
      try {
        // Use the same approved daily status as Department Members, including
        // its clock-in precedence. An unavailable source is never zero leave.
        const result = await api.departmentMemberStatuses()
        if (cancelled) return
        if (result.ok && (result.value.leaveAvailable??result.value.attendanceAvailable)) {
          setLeaveCount(result.value.members.filter((member) => member.attendanceStatus === 'leave').length)
          setLeaveMessage('Employees on leave today · TCG Workspace')
        } else {
          setLeaveCount(null)
          setLeaveMessage('Today\'s leave data is unavailable')
        }
      } catch {
        if (!cancelled) {
          setLeaveCount(null)
          setLeaveMessage('Today\'s leave data is unavailable')
        }
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 60 * 1000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [userId])

  useEffect(() => {
    if (arrivalNotice || arrivalQueue.length === 0) return
    setArrivalNotice(arrivalQueue[0])
    setArrivalQueue((queue) => queue.slice(1))
  }, [arrivalNotice, arrivalQueue])

  useEffect(() => {
    if (!arrivalNotice) return
    const timer = window.setTimeout(() => setArrivalNotice(null), 2100)
    return () => window.clearTimeout(timer)
  }, [arrivalNotice])
  const cosmicLogo = useRef<HTMLVideoElement>(null)
  const cosmicFrame = useRef<HTMLDivElement>(null)
  const orbitAnchor = useRef<HTMLSpanElement>(null)
  const search = query.trim().toLocaleLowerCase()
  const matches = (text: string): boolean => text.toLocaleLowerCase().includes(search)
  const fullName = (id: DepartmentId): string =>
    DEPARTMENTS.find((department) => department.id === id)?.fullName ?? id
  const label = (department: DepartmentDefinition): string => (department.id === 'ma' ? 'M&A' : department.name)

  /*
   * Who is signed in, under the eyebrow: their name, then their job title,
   * department and team.
   *
   * Two passes, and the first one is why there is no spinner here. The sign-in
   * itself carries the name and the job title, so those are on screen in the
   * first paint. The department and the team are not in the sign-in at all —
   * they live in the synced employee directory — so the effect below goes and
   * gets them and fills in what it finds. A machine that has never synced the
   * directory simply keeps the shorter line; see `@shared/signedInProfile` for
   * why nothing is ever guessed to fill it.
   */
  const [profile, setProfile] = useState<SignedInProfile | null>(() =>
    session ? signedInProfile(session.user) : null)

  useEffect(() => {
    if (!session) return setProfile(null)
    setProfile(signedInProfile(session.user))
    // Read through the object rather than off it: the browser preview's
    // `window.api` is a subset, and `api.organization.employees` on a build
    // that has no directory throws where no `.catch` can see it.
    const directory = window.api.organization
    if (!directory?.employees || !directory.catalog) return
    let live = true
    void Promise.all([directory.employees(), directory.catalog()])
      .then(([people, catalog]) => {
        if (!live || !people.ok || !catalog.ok) return
        setProfile(signedInProfile(session.user, people.value, catalog.value.units))
      })
      .catch(() => undefined)
    return () => { live = false }
  }, [session])

  const canUseService = (service: HomeService): boolean => {
    const module = findModule(service.id as ModuleId)
    if (module?.id === 'network-monitor') return isProgramVisible(module, controls)
    return !module || isProgramVisible(module, controls)
  }
  const accessibleServices = SERVICES.filter(canUseService)
  const services = accessibleServices.filter((service) =>
      matches(`${service.name} ${service.summary} ${service.department} ${fullName(service.department as DepartmentId)} ${SEARCH_ALIASES[service.id]} ${SEARCH_ALIASES[service.department]}`)
  )
  const departments = DEPARTMENTS.filter((department) =>
    matches(`${department.name} ${department.fullName} ${department.tagline} ${SEARCH_ALIASES[department.id]}`))
  const ownDepartment = controls.department ?? profile?.departmentId
  const departmentProgramsByOwner = new Map(controls.catalog.map((group) => [group.moduleId, group.ownerDepartment]))
  const ownPrograms = controls.loaded && ownDepartment
    ? departmentPrograms(ownDepartment, controls).filter((module) =>
      (departmentProgramsByOwner.get(module.id) ?? module.department) === ownDepartment)
    : []
  const frequentIds = frequentlyUsedProgramIds(
    ownPrograms.map((program) => program.id), data.programUsage
  )
  const visibleServices = search
    ? services
    : frequentIds.flatMap((id) => ownPrograms.filter((program) => program.id === id))
  const expiringConfigurations = configurationReminders.filter((reminder): reminder is ConfigurationReminder & {
    remindOn: string
    expiresOn: string
  } => reminder.kind === 'EXPIRING' && Boolean(reminder.remindOn && reminder.expiresOn))
  const servicePages = Math.max(1, Math.ceil(visibleServices.length / 3))
  const activeServicePage = Math.min(servicePage, servicePages - 1)
  const calendarYear = calendarDate.year
  const calendarMonth = calendarDate.month
  const monthTitle = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
    .format(new Date(calendarYear, calendarMonth, 1))
  const monthKey = dateKey(calendarYear, calendarMonth, 1).slice(0, 7)
  const leadingDays = new Date(calendarYear, calendarMonth, 1).getDay()
  const monthDays = new Date(calendarYear, calendarMonth + 1, 0).getDate()
  const calendarCells = [
    ...Array.from({ length: leadingDays }, () => null),
    ...Array.from({ length: monthDays }, (_, index) => index + 1)
  ]
  const reminderTasks: HomeTask[] = expiringConfigurations.map((reminder) => ({
    id: `configuration-reminder-${reminder.id}`,
    title: `Update ${reminder.configurationName}`,
    details: `${reminder.programName} · Expires ${readableDate(reminder.expiresOn)}${reminder.details ? ` · ${reminder.details}` : ''}`,
    status: 'in-progress',
    date: reminder.remindOn,
    createdAt: reminder.createdAt
  }))
  const allTasks = [...data.tasks, ...reminderTasks]
  const calendarTaskCount = allTasks.filter((task) => task.date.startsWith(`${monthKey}-`)).length
  const agenda = data.tasks
    .filter((task) => task.date === todayKey)
    .map((task) => ({ task, ...readHomeTaskDetails(task.details) }))
    .sort((left, right) => (left.startTime || '24:00').localeCompare(right.startTime || '24:00'))
  const validTaskTime = !taskEditor || validHomeTaskTimeRange(taskEditor.startTime, taskEditor.endTime)
  const editorTasks = taskEditor ? data.tasks.filter((task) => task.date === taskEditor.date) : []
  const tasksByDate = allTasks.reduce<Map<string, HomeTask[]>>((tasks, task) => {
    tasks.set(task.date, [...(tasks.get(task.date) ?? []), task])
    return tasks
  }, new Map())
  const moveCalendar = (offset: number): void => {
    const target = new Date(calendarYear, calendarMonth + offset, 1)
    setCalendarDate({ year: target.getFullYear(), month: target.getMonth() })
  }
  const showCurrentMonth = (): void => {
    const [year, month] = todayKey.split('-').map(Number)
    setCalendarDate({ year: year!, month: month! - 1 })
  }
  useEffect(() => { setServicePage(0) }, [query])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (calendarOpen || taskEditor || draftList || editor || attendance || workforceOpen) modal.current?.showModal()
    else modal.current?.close()
  }, [calendarOpen, taskEditor, draftList, editor, attendance, workforceOpen])

  useEffect(() => {
    const video = cosmicLogo.current
    if (!video) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const syncPlayback = (): void => {
      if (reducedMotion.matches || document.hidden) {
        video.pause()
        return
      }
      void video.play().catch(() => undefined)
    }

    syncPlayback()
    reducedMotion.addEventListener('change', syncPlayback)
    document.addEventListener('visibilitychange', syncPlayback)
    return () => {
      video.pause()
      reducedMotion.removeEventListener('change', syncPlayback)
      document.removeEventListener('visibilitychange', syncPlayback)
    }
  }, [])

  useEffect(() => {
    const frame = cosmicFrame.current
    const anchor = orbitAnchor.current
    const hero = frame?.parentElement
    if (!frame || !anchor || !hero) return
    let active = true
    const alignOrbit = (): void => {
      if (!active) return
      // H.264 frame is 3840 x 1950. Its outer orbit reaches 97.5% of
      // the visible frame width; object-fit adds equal bars on either side.
      const bounds = frame.getBoundingClientRect()
      const heroBounds = hero.getBoundingClientRect()
      const pictureWidth = Math.min(bounds.width, bounds.height * 3840 / 1950)
      const target = anchor.getBoundingClientRect()
      const targetX = target.left + target.width / 2 - heroBounds.left
      const left = targetX - (bounds.width - pictureWidth) / 2 - pictureWidth * .975
      frame.style.right = `${heroBounds.width - left - bounds.width}px`
    }
    const observer = new ResizeObserver(alignOrbit)
    observer.observe(hero)
    observer.observe(frame)
    observer.observe(anchor.parentElement!)
    alignOrbit()
    void document.fonts.ready.then(alignOrbit)
    return () => { active = false; observer.disconnect() }
  }, [])

  const persist = (next: HomeData): boolean => {
    if (!saveHomeData(localStorage, userId, next)) { setNotice('Could not save on this computer. Please try again.'); return false }
    localHomeRevision.current += 1
    setData(next)
    queueCentralHomeSave(next, true)
    return true
  }
  const createDraft = (department: DepartmentId, title: string): void => {
    setDraftList(null)
    setEditor({ id: crypto.randomUUID(), department, title, details: '', updatedAt: new Date().toISOString(), status: 'draft' })
  }
  const openDrafts = (department: DepartmentId, title: string): void => {
    if (data.drafts.length > 0) setDraftList({ department, title })
    else createDraft(department, title)
  }
  const close = (): void => {
    setCalendarOpen(false)
    setTaskEditor(null)
    setDraftList(null)
    setEditor(null)
    setAttendance(false)
    setWorkforceOpen(false)
  }
  const openTaskEditor = (date: string, task?: HomeTask): void => {
    setCalendarOpen(false)
    setTaskEditor(task
      ? { taskId: task.id, date, title: task.title, status: task.status, ...readHomeTaskDetails(task.details) }
      : { date, title: '', details: '', status: 'in-progress', startTime: '', endTime: '' })
  }
  const contact = (id: DepartmentId): void => { close(); onContact(DEPARTMENTS.find((department) => department.id === id)!) }
  const launch = (id: string): void => {
    const module = findModule(id as ModuleId)
    if (module && !isProgramEnabled(module, controls)) return
    if (!findModule(id as ModuleId)) persist(withProgramUse(data, id))
    if (id === 'attendance') setAttendance(true)
    else if (id === 'documents') openDrafts('hr', 'Document request')
    else if (id === 'it-support') openDrafts('it', 'IT issue')
    else openModule(id as ModuleId)
  }

  const calendar = (
    <div className="daily-calendar">
      <div className="daily-calendar__head">
        <div className="daily-calendar__heading">
          <div className="daily-calendar__month-nav">
            <button type="button" aria-label="Previous month" title="Previous month"
              onClick={() => moveCalendar(-1)}><ChevronLeft size={16} aria-hidden /></button>
            <select aria-label="Calendar year" value={calendarYear} onChange={event => setCalendarDate({ year: Number(event.target.value), month: calendarMonth })}>{[...new Set([...COMPANY_HOLIDAY_YEARS, calendarYear])].sort().map(year => <option key={year} value={year}>{year}</option>)}</select>
            <button type="button" aria-label="Next month" title="Next month"
              onClick={() => moveCalendar(1)}><ChevronRight size={16} aria-hidden /></button>
            <button type="button" className="daily-calendar__jump" onClick={showCurrentMonth}>Today</button>
          </div>
        </div>
        <small>{calendarTaskCount} {calendarTaskCount === 1 ? 'task' : 'tasks'} scheduled this month</small>
      </div>
      <div className="daily-calendar__weekdays" aria-hidden="true">
        {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
      </div>
      <div className="daily-calendar__grid" role="grid" aria-label={`${monthTitle} company calendar`}>
        {calendarCells.map((day, index) => {
          if (day === null) return <span className="daily-calendar__blank" key={`blank-${index}`} aria-hidden="true" />
          const key = dateKey(calendarYear, calendarMonth, day)
          const dayTasks = tasksByDate.get(key) ?? []
          const count = dayTasks.length
          const isToday = key === todayKey
          const dayInfo = companyDayInfo(key)
          const holidayLabel = [...dayInfo.holidays.map(holiday => holiday.name), ...(dayInfo.weeklyDayOff ? ['Company weekly day off'] : [])].join('; ')
          const tone = homeTaskDayTone(dayTasks, key, todayKey)
          return <button key={key} role="gridcell" data-date={key} title={holidayLabel || undefined}
            className={`daily-calendar__day${dayInfo.isDayOff ? ' is-company-day-off' : ''}${isToday ? ' is-today' : ''}${tone ? ` has-tasks is-${tone}` : ''}`}
            aria-label={`${readableDate(key)}${holidayLabel ? `, ${holidayLabel}` : ''}${isToday ? ', today' : ''}${count ? `, ${count} ${count === 1 ? 'task' : 'tasks'}` : ', no tasks'}`}
            onClick={() => openTaskEditor(key)}>
            <span className="daily-calendar__number">{day}</span>
            {isToday && <span className="daily-calendar__today" title="Today"><Sparkles size={13} aria-hidden /></span>}
            {count > 0 && <span className="daily-calendar__count">{count}</span>}
            {dayInfo.holidays[0] && <span className="daily-calendar__holiday-name">{dayInfo.holidays[0].name}</span>}
          </button>
        })}
      </div>
      <div className="daily-calendar__legend" aria-label="Calendar legend">
        <span><i className="daily-calendar__legend-today" aria-hidden />Today</span>
        <span><i className="daily-calendar__legend-holiday" aria-hidden />Company day off</span>
        <span><i className="daily-calendar__legend-task" aria-hidden />Scheduled task</span>
      </div>
      {!COMPANY_HOLIDAY_YEARS.some(year => year === calendarYear) && <p className="daily-calendar__hint">The annual company holiday schedule is not available for {calendarYear}.</p>}
    </div>
  )

  return <main className="daily">
    <header className="daily-hero">
      <div className="daily-cosmic-logo" ref={cosmicFrame} aria-hidden="true">
        <svg className="daily-cosmic-key" focusable="false">
          <filter id="daily-cosmic-key" colorInterpolationFilters="sRGB">
            <feFlood result="black" />
            <feComposite in="SourceGraphic" in2="black" operator="over" />
            <feComponentTransfer result="inverse">
              <feFuncR type="linear" {...unground(COSMIC_GROUND.r)} />
              <feFuncG type="linear" {...unground(COSMIC_GROUND.g)} />
              <feFuncB type="linear" {...unground(COSMIC_GROUND.b)} />
            </feComponentTransfer>
            <feColorMatrix in="inverse" result="coverage" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -1 -1 -1 0 3" />
            <feComposite in="inverse" in2="coverage" operator="arithmetic" k1={0} k2={-1} k3={1} k4={1} />
          </filter>
        </svg>
        <video ref={cosmicLogo} src={infinityGlobeVideo} autoPlay loop muted playsInline preload="auto" disablePictureInPicture />
      </div>
      <ProfileCard profile={profile} fallbackName={name} />
      <time className="daily-hero__date" dateTime={todayKey}>
        <span className="daily-hero__weekday">{HERO_WEEKDAY.format(new Date(todayKey))}</span>{' '}
        <span>{readableDate(todayKey)}</span>
      </time>
      <p className="daily-hero__motto">Together<br />For a brigh<span ref={orbitAnchor}>t</span>er<br />Tomorrow<i aria-hidden="true" /></p>
    </header>

    <div className="daily-shortcuts">
      <nav className="daily-departments" aria-label="Departments">
        {departments.map((department) => (
          <div className="daily-department" key={department.id}>
            <button type="button" className="daily-department__open" title={department.tagline}
              onClick={(event) => onUseServices(department, event.currentTarget.parentElement ?? event.currentTarget)}>
              {label(department)}
            </button>
          </div>
        ))}
        {departments.length === 0 && <span>No matching departments</span>}
      </nav>
      <div className="daily-shortcuts__actions">
        {session && <div className="daily-personal" aria-label="Personal records" role="group">
          <button type="button" className="daily-personal__button" aria-haspopup="dialog" onClick={() => setPersonalSection('attendance')}>
            <span className="daily-personal__icon"><Clock3 size={21} aria-hidden /></span>
            <small>My attendance</small>
          </button>
          <button type="button" className="daily-personal__button" aria-haspopup="dialog" onClick={() => setPersonalSection('leave')}>
            <span className="daily-personal__icon"><CalendarDays size={21} aria-hidden /></span>
            <small>My leave</small>
          </button>
        </div>}
        <div className={`daily-workforce${workforce ? ` is-${workforce.status}` : ''}${workforceLoading ? ' is-loading' : ''}`}
          aria-live="polite"
          aria-label={`${workforce?.present ?? 'Unknown'} employees at the office today, ${leaveCount ?? 'unknown'} on leave, out of ${workforce?.total ?? 'unknown'} ${(workforce?.coverage?.excludedEmployees??0)>0?'TCF employees covered by attendance sources':'total employees'}`}
          title={workforceError || workforce?.message || (workforce?.updatedAt
            ? `Updated ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(workforce.updatedAt))}`
            : 'Loading today\'s attendance')}>
          <div className="daily-workforce__item">
            <button className="daily-workforce__metric daily-workforce__metric--present" type="button"
              aria-label={`${workforce?.present ?? 'Unknown'} employees at the office today. Open arrival list.`}
              onClick={() => {
                setWorkforceOpen(true)
                void loadWorkforce()
              }}>
              <i className="daily-workforce__status" aria-hidden="true" />
              <strong>{workforce?.present ?? '—'}</strong>
            </button>
            <small>At office</small>
          </div>
          <div className="daily-workforce__item" title={leaveMessage}>
            <button type="button" className="daily-workforce__metric daily-workforce__metric--leave"
              aria-haspopup="dialog" onClick={() => setLeaveOpen(true)}
              aria-label={`${leaveCount === null ? leaveMessage : `${leaveCount} employees on leave today`}. Open leave details.`}>
              <strong>{leaveCount ?? '—'}</strong>
            </button>
            <small>Leave</small>
          </div>
          <div className="daily-workforce__item" title={(workforce?.coverage?.excludedEmployees??0)>0?`TCF attendance scope: ${workforce!.coverage!.includedEmployees} employees covered; ${workforce!.coverage!.excludedEmployees} employees from paused sources excluded.`:'All employees'}>
            <div className="daily-workforce__metric daily-workforce__metric--all"
              aria-label={`${workforce?.total ?? 'Unknown'} ${(workforce?.coverage?.excludedEmployees??0)>0?'TCF employees covered by attendance sources':'total employees'}`}>
              <strong>{workforce?.total ?? '—'}</strong>
            </div>
            <small>{(workforce?.coverage?.excludedEmployees??0)>0?'Covered':'All'}</small>
          </div>
        </div>
      </div>
    </div>

    <section className="daily-agenda" aria-labelledby="daily-agenda-title">
      <h2 id="daily-agenda-title"><Clock3 size={18} aria-hidden />Today agenda</h2>
      {agenda.length > 0 ? (
        <ul className="daily-agenda__items" aria-label="Today's scheduled tasks">
          {agenda.map(({ task, startTime, endTime }) => (
            <li key={task.id}>
              <button type="button" className="daily-agenda__task" title={task.title} onClick={() => openTaskEditor(todayKey, task)}>
                <span>{startTime ? `${startTime}–${endTime}` : 'No time set'}</span>
                <strong>{task.title}</strong>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="daily-agenda__empty">
          <span>No tasks scheduled today.</span>
          <button type="button" className="daily-link" onClick={() => openTaskEditor(todayKey)}>
            <Plus size={16} aria-hidden />Add a task
          </button>
        </div>
      )}
      <button type="button" className="daily-agenda__calendar" aria-haspopup="dialog" onClick={() => setCalendarOpen(true)}>
        View calendar<ArrowRight size={16} aria-hidden />
      </button>
    </section>

    <section className="daily-block daily-block--tools" aria-labelledby="daily-tools">
      <div className="daily-block__head">
        <h2 id="daily-tools"><GoldIcon kind="bookmark" />{search ? 'Search results' : 'Frequently used'}</h2>
        {servicePages > 1 && <div className="daily-pagination"><button aria-label="Previous programs" disabled={!activeServicePage} onClick={() => setServicePage(activeServicePage - 1)}><ArrowLeft size={14} /></button><span>{activeServicePage + 1} / {servicePages}</span><button aria-label="Next programs" disabled={activeServicePage === servicePages - 1} onClick={() => setServicePage(activeServicePage + 1)}><ArrowRight size={14} /></button></div>}
        <button className="daily-link" onClick={() => setAllProgramsOpen(true)}>
          View all<ArrowRight size={16} aria-hidden />
        </button>
      </div>
      {visibleServices.length ? (
        <div className={search ? 'daily-tools' : 'daily-tools daily-tools--ranked'}>
          {visibleServices.slice(activeServicePage * 3, activeServicePage * 3 + 3).map((service) => (
            <article className={`daily-tool${networkAlarm && service.id === 'network-monitor' ? ' network-alarm' : ''}`} key={service.id}>
              <button className="daily-tool__open"
                aria-label={`Open ${service.name}`}
                onClick={() => launch(service.id)} title={service.summary}>
                <span className="daily-tool__art" aria-hidden><ServiceArtwork service={service.id} /></span>
                <div className="daily-card__copy"><h3>{service.name}</h3>{networkAlarm && service.id === 'network-monitor' ? <span className="network-program-warning">Device alert</span> : null}<small>{service.summary}</small></div>
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="daily-empty">
          {search ? 'No program or service matches that search.' : !controls.loaded ? 'Checking program access…' : !ownDepartment ? 'Your department is unavailable.' : 'No program is available in your department with your access.'}
        </div>
      )}
    </section>

    <HomeConnections onChat={onChat} onContact={onContact} />

    {arrivalNotice && <ArrivalNotification key={arrivalNotice.key} notice={arrivalNotice} />}

    <p className="daily-feedback" role="status">{notice}</p>
    <span className="home-sr-only" role="status">
      {search ? `${services.length} programs and services, ${departments.length} departments found` : ''}
    </span>

    <AllProgramsDialog open={allProgramsOpen} services={SERVICES.filter((service) => {
      const module = findModule(service.id as ModuleId)
      return !module || isProgramVisible(module, controls)
    })} canOpen={canUseService}
      onClose={() => setAllProgramsOpen(false)} onOpen={(service) => launch(service.id)}
      onDepartments={() => { setAllProgramsOpen(false); onDepartments() }} />

    {leaveOpen && <DailyLeaveDialog onClose={() => setLeaveOpen(false)} />}
    {session && personalSection && <EmployeeProfileDialog subject={profileFromUser(session.user)}
      section={personalSection} onClose={() => setPersonalSection(null)} />}
    <dialog ref={modal} className={`home-dialog daily-dialog${calendarOpen ? ' daily-dialog--calendar' : ''}${attendance ? ' daily-dialog--attendance' : ''}${workforceOpen ? ' daily-dialog--workforce' : ''}`} aria-labelledby="daily-dialog-title" onCancel={close}>
      <div className="home-dialog__head">
        <h2 id="daily-dialog-title" aria-live={calendarOpen ? 'polite' : undefined}>{calendarOpen ? monthTitle : taskEditor ? `Calendar · ${readableDate(taskEditor.date)}` : draftList ? 'Saved request drafts' : editor ? 'Request draft' : attendance ? 'Attendance record' : 'At office today'}</h2>
        <button aria-label="Close dialog" onClick={close}><X size={21} /></button>
      </div>
      {calendarOpen ? calendar : draftList ? (
        <div className="daily-request-list">
          <button type="button" className="daily-link" onClick={() => createDraft(draftList.department, draftList.title)}>
            <Plus size={16} aria-hidden /> New draft
          </button>
          {data.drafts.map((draft) => (
            <article key={draft.id}>
              <div>
                <strong>{draft.title || 'Untitled request'}</strong>
                <span>{fullName(draft.department)} · Draft · Updated {readableUpdated(draft.updatedAt)}</span>
                {draft.details && <p>{draft.details}</p>}
              </div>
              <button type="button" onClick={() => {
                setDraftList(null)
                setEditor(draft)
              }}>Open</button>
            </article>
          ))}
        </div>
      ) : taskEditor ? (
        <form className="daily-task-editor" onSubmit={(event) => {
          event.preventDefault()
          const title = taskEditor.title.trim()
          if (!title || !validTaskTime) return
          const previous = data.tasks.find((task) => task.id === taskEditor.taskId)
          if (taskEditor.taskId && !previous) return
          const task: HomeTask = {
            id: previous?.id ?? crypto.randomUUID(),
            title,
            details: writeHomeTaskDetails(taskEditor.details.trim(), taskEditor.startTime, taskEditor.endTime),
            status: taskEditor.status,
            date: taskEditor.date,
            createdAt: previous?.createdAt ?? new Date().toISOString()
          }
          if (persist({
            ...data,
            tasks: previous ? data.tasks.map((entry) => entry.id === previous.id ? task : entry) : [...data.tasks, task]
          })) {
            openTaskEditor(task.date)
            setNotice(previous ? 'Task updated.' : 'Task added to Calendar.')
          }
        }}>
          {companyDayInfo(taskEditor.date).isDayOff && <section className="daily-calendar-details" aria-label="Company holiday details">
            <h3>Company day off</h3>
            {companyDayInfo(taskEditor.date).holidays.map(holiday => <article key={holiday.date}>
              <strong>{holiday.name}</strong>
              {holiday.details && <p>{holiday.details}</p>}
              <small>Company holiday calendar · {holiday.sourceYear}</small>
            </article>)}
            {companyDayInfo(taskEditor.date).weeklyDayOff && <p>Weekly company day off · {new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${taskEditor.date}T00:00:00Z`))}</p>}
          </section>}
          <div className="daily-task-list">
            {expiringConfigurations.filter((reminder) => reminder.remindOn === taskEditor.date).map((reminder) => (
              <div className={`daily-task-item is-in-progress is-shared`} key={`configuration-reminder-${reminder.id}`}>
                <div className="daily-task-item__copy">
                  <strong>Update {reminder.configurationName}</strong>
                  <p>{reminder.programName} · Expires {readableDate(reminder.expiresOn)}{reminder.details ? ` · ${reminder.details}` : ''}</p>
                  <small>Shared with everyone in IT</small>
                </div>
              </div>
            ))}
            {editorTasks.length ?
              editorTasks.map((task) => {
                const { details, startTime, endTime } = readHomeTaskDetails(task.details)
                return (
                  <div className={`daily-task-item is-${task.status}`} key={task.id}>
                    <div className="daily-task-item__copy">
                      <button type="button" className="daily-task-item__edit" aria-label={`Edit ${task.title}`}
                        onClick={() => openTaskEditor(task.date, task)}><strong>{task.title}</strong><Pencil size={13} aria-hidden /></button>
                      {startTime && <small className="daily-task-item__time">{startTime}–{endTime}</small>}
                      {details && <p>{details}</p>}
                    </div>
                    <select value={task.status} aria-label={`Status for ${task.title}`}
                      onChange={(event) => {
                        const status = event.target.value as HomeTaskStatus
                        if (persist({
                          ...data,
                          tasks: data.tasks.map((candidate) => candidate.id === task.id ? { ...candidate, status } : candidate)
                        })) setNotice('Task status updated.')
                      }}>
                      {Object.entries(TASK_STATUS_LABEL).map(([status, text]) =>
                        <option key={status} value={status}>{text}</option>)}
                    </select>
                    <button type="button" aria-label={`Delete ${task.title}`} onClick={() => {
                      if (persist({ ...data, tasks: data.tasks.filter((candidate) => candidate.id !== task.id) })) {
                        if (taskEditor.taskId === task.id) openTaskEditor(taskEditor.date)
                        setNotice('Task removed from Calendar.')
                      }
                    }}><Trash2 size={16} aria-hidden /></button>
                  </div>
                )
              }) : expiringConfigurations.some((reminder) => reminder.remindOn === taskEditor.date)
                ? null
                : <p>No tasks scheduled for this date.</p>}
          </div>
          <label>Title
            <input autoFocus required maxLength={120} value={taskEditor.title}
              onChange={(event) => setTaskEditor({ ...taskEditor, title: event.target.value })}
              placeholder="What needs to be done?" />
          </label>
          <div className="daily-task-editor__schedule">
            <label>Task date
              <input type="date" required value={taskEditor.date} onChange={(event) => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value)) setTaskEditor({ ...taskEditor, date: event.target.value })
              }} />
            </label>
            <label>Start time
              <input type="time" value={taskEditor.startTime}
                onChange={(event) => setTaskEditor({ ...taskEditor, startTime: event.target.value })} />
            </label>
            <label>End time
              <input type="time" value={taskEditor.endTime}
                onChange={(event) => setTaskEditor({ ...taskEditor, endTime: event.target.value })} />
            </label>
          </div>
          {!validTaskTime && <p role="alert">Enter both times, with the end after the start.</p>}
          <label>Details
            <textarea rows={3} maxLength={1000} value={taskEditor.details}
              onChange={(event) => setTaskEditor({ ...taskEditor, details: event.target.value })}
              placeholder="Add the task details." />
          </label>
          <label>Status
            <select value={taskEditor.status}
              onChange={(event) => setTaskEditor({ ...taskEditor, status: event.target.value as HomeTaskStatus })}>
              {Object.entries(TASK_STATUS_LABEL).map(([status, text]) =>
                <option key={status} value={status}>{text}</option>)}
            </select>
          </label>
          <div className="daily-form-actions">
            <button type="button" className="daily-link" onClick={close}>Cancel</button>
            <button type="submit" className="daily-primary"
              disabled={!taskEditor.title.trim() || !validTaskTime}>
              {taskEditor.taskId ? 'Save changes' : <><Plus size={17} aria-hidden />Add task</>}
            </button>
          </div>
        </form>
      ) : editor ? (
        <form onSubmit={(event) => {
          event.preventDefault()
          if (!editor.title.trim() || !editor.details.trim()) return
          const saved = { ...editor, title: editor.title.trim(), details: editor.details.trim(), updatedAt: new Date().toISOString() }
          if (persist({ ...data, drafts: [saved, ...data.drafts.filter((draft) => draft.id !== saved.id)] })) {
            close()
            setNotice('Draft saved. It has not been sent to a department.')
          }
        }}>
          <p>Saved here so you can come back to it on this computer. Sending a request, and tracking its status with a department, is not built yet.</p>
          <label>Department
            <select value={editor.department} onChange={(event) => setEditor({ ...editor, department: event.target.value as DepartmentId })}>
              {DEPARTMENTS.map((department) => <option key={department.id} value={department.id}>{department.fullName}</option>)}
            </select>
          </label>
          <label>Subject
            <input autoFocus required maxLength={120} value={editor.title}
              onChange={(event) => setEditor({ ...editor, title: event.target.value })}
              placeholder="What do you need help with?" />
          </label>
          <label>Details
            <textarea required maxLength={4000} rows={5} value={editor.details}
              onChange={(event) => setEditor({ ...editor, details: event.target.value })}
              placeholder="Describe what you need." />
          </label>
          <div className="daily-form-actions">
            <button type="button" className="daily-link" disabled={!editor.title.trim() || !editor.details.trim()} onClick={() => {
              if (editor.title.trim() && persist({
                ...data,
                drafts: [{ ...editor, title: editor.title.trim(), updatedAt: new Date().toISOString() },
                  ...data.drafts.filter((draft) => draft.id !== editor.id)]
              })) contact(editor.department)
            }}>Save and see contacts</button>
            <button type="submit" className="daily-primary" disabled={!editor.title.trim() || !editor.details.trim()}>Save draft</button>
          </div>
          <p role="status">{notice}</p>
        </form>
      ) : attendance ? (
        <AttendanceRecord session={session} />
      ) : workforceOpen ? (
        <div className="daily-arrival-list">
          <div className="daily-arrival-list__summary">
            <p>{workforce?.present == null ? (workforceLoading ? 'Reading today’s scans…' : 'Today’s attendance count is unavailable.') : `${workforce.present} at office · ${workforce.departures?.length??0} checked out today.`}</p>
            <button type="button" disabled={workforceLoading} onClick={() => { void loadWorkforce(true) }}>
              {workforceLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {workforce?.sources.length ? (
            <div className="daily-arrival-list__sources" aria-label="Finger scanner connections">
              {workforce.sources.map((source) => (
                <span className={`is-${source.status}`} key={source.id} title={source.message ?? undefined}>
                  <i aria-hidden />{source.name}{source.enabled===false?' · Paused':''}
                </span>
              ))}
            </div>
          ) : null}
          {(workforceError || workforce?.message) && (
            <p className="daily-arrival-list__message">{workforceError || workforce?.message}</p>
          )}
          {workforce?.arrivals.length ? workforce.arrivals.map((arrival) => (
            <article key={arrival.employeeId}>
              <span className={`daily-arrival-list__rank${arrival.rank <= 3 ? ' is-scoring' : ''}`}>{arrival.rank}</span>
              <div>
                <strong>{arrival.fullName}</strong>
                <small>{[arrival.employeeCode, arrival.sourceName].filter(Boolean).join(' · ')}</small>
              </div>
              <time dateTime={arrival.firstScanAt}>
                {new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }).format(new Date(arrival.firstScanAt))}
              </time>
              <span className="daily-arrival-list__points">{arrival.points ? `+${arrival.points} pts` : '0 pts'}</span>
            </article>
          )) : <p className="daily-arrival-list__empty">
            {workforceLoading ? 'Reading the finger scanner…' : workforce?.present === 0 ? 'No employees are currently marked at office.' : 'No verified arrival list is available yet.'}
          </p>}
          {!!workforce?.pendingReviews?.length&&<>
            <h3>Pending review · early scans</h3>
            <p>These scans do not count as new arrivals. Review them in Attendance record.</p>
            {workforce.pendingReviews.map(row=><article key={`${row.employeeId}:${row.scannedAt}`}>
              <div><strong>{row.fullName}</strong><small>{row.employeeCode}</small></div>
              <time dateTime={row.scannedAt}>{new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit'}).format(new Date(row.scannedAt))}</time>
              <span>Pending review</span>
            </article>)}
          </>}
          {!!workforce?.departures?.length&&<>
            <h3>Checked out · from 17:30</h3>
            {workforce.departures.map(row=><article className="is-departure" key={row.employeeId}>
              <div><strong>{row.fullName}</strong><small>{[row.employeeCode,row.sourceName].filter(Boolean).join(' · ')}</small></div>
              <time dateTime={row.clockOutAt}>{new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit'}).format(new Date(row.clockOutAt))}</time>
              <span className="daily-arrival-list__points">OT {overtimeDuration(row.overtimeSeconds)}</span>
            </article>)}
          </>}
        </div>
      ) : null}
    </dialog>
    {welcomeOpen && newStarters.length ? <NewStarterWelcome starters={newStarters} viewerId={userId}
      onClose={() => setWelcomeOpen(false)} /> : null}
  </main>
}

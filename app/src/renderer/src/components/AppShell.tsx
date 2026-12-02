import type { ReactNode } from 'react'
import { Check, Settings as SettingsIcon } from 'lucide-react'
import { canEnterStep, isStepDone } from '@shared/steps'
import { PROGRAM_ARTWORK } from '@renderer/assets/departments'
import { useModuleBackLabel, useNavigation } from '@renderer/state/navigation'
import { useToolShell } from '@renderer/components/ToolShell'
import { BackButton } from '@renderer/components/BackButton'
import './AppShell.css'

/**
 * The frame every screen inside a tool sits in: the navy rail on the left
 * carrying that tool's seven steps, and a slim header above the content.
 *
 * The rail is never hidden. It is the answer to "which step am I on", which
 * §32 of the brief makes a requirement rather than a nicety. TCF Connect's own
 * screens wear `PageFrame` instead — they have no steps to show.
 */
export function AppShell({
  title,
  subtitle,
  actions,
  stepBack,
  hideHeader = false,
  children
}: {
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  stepBack?: {label:string;onClick:()=>void}
  hideHeader?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="shell">
      <div className="shell__inner">
        <Sidebar />
        <div className="shell__main">
          {!hideHeader ? <header className="topbar">
            {stepBack?<BackButton priority={10} className="topbar__back portal-back-position" {...stepBack}/>:null}
            <div className="topbar__heading">
              <h1 className="topbar__title">{title}</h1>
              {subtitle ? <span className="topbar__subtitle">{subtitle}</span> : null}
            </div>
            {actions ? <div className="topbar__actions">{actions}</div> : null}
          </header> : null}
          <main className="content">{children}</main>
        </div>
      </div>
    </div>
  )
}

/**
 * The way back out of the tool, to the department it was opened from.
 *
 * It asks nothing before leaving, and it does not have to: the session store
 * and the main process's record of who has already been sent both live as long
 * as the window does, so coming back finds the run exactly where it was — see
 * the note in `state/navigation.ts`. The departure that costs something is
 * closing the window, and `main/index.ts` guards that one.
 */
function LeaveModule(): React.JSX.Element {
  const closeModule = useNavigation((s) => s.closeModule)
  const label = useModuleBackLabel()

  return <BackButton className="leave portal-back-position" label={label} onClick={closeModule} />
}

function Sidebar(): React.JSX.Element {
  const { name, steps, progress, screen, goTo, detailFor } = useToolShell()
  const route = useNavigation((state) => state.route)
  const artwork = route.kind === 'module' ? PROGRAM_ARTWORK[route.module] : undefined

  return (
    <aside className="sidebar">
      <div className="brand">
        <LeaveModule />
        {artwork ? <img className="brand__artwork" src={artwork} alt="" draggable={false} /> : <AttendanceMailMark />}
        <span className="brand__text">
          <span className="brand__name">{name}</span>
          <span className="brand__org mono">TCF CONNECT · HR</span>
        </span>
      </div>

      <p className="sidebar__heading">Workflow</p>

      <nav className="steps" aria-label="Workflow steps">
        {steps.map((step) => {
          const done = isStepDone(step.id, progress)
          const active = screen === step.id
          const enabled = canEnterStep(step.id, progress)
          const detail = detailFor(step.id)

          return (
            <button
              key={step.id}
              type="button"
              className={[
                'step',
                active ? 'step--active' : '',
                done ? 'step--done' : '',
                enabled ? '' : 'step--locked'
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => goTo(step.id)}
              disabled={!enabled}
              aria-current={active ? 'step' : undefined}
            >
              <span className="step__marker">
                {done && !active ? <Check size={12} strokeWidth={3} aria-hidden /> : step.number}
              </span>
              <span className="step__text">
                <span className="step__label">{step.label}</span>
                {detail ? <span className="step__detail mono truncate">{detail}</span> : null}
              </span>
            </button>
          )
        })}
      </nav>

      <div className="sidebar__spacer" />

      <SettingsLink />
    </aside>
  )
}

function AttendanceMailMark(): React.JSX.Element {
  return <svg className="brand__artwork brand__artwork--fallback" viewBox="0 0 36 36" fill="none" aria-hidden>
    <rect x="3.5" y="5.5" width="29" height="25" rx="4" />
    <path d="M8 12.5h20v13H8z" />
    <path d="m8.5 13 9.5 7 9.5-7" />
  </svg>
}

/**
 * The mail-server settings, which both tools use and either can open.
 *
 * It lives in Attendance Mail Sender's screen list for historical reasons and
 * is reached from there; a tool that has no settings screen of its own simply
 * does not show the link.
 */
function SettingsLink(): React.JSX.Element | null {
  const { screen, goTo, hasSettings } = useToolShell()
  if (!hasSettings) return null

  return (
    <button
      type="button"
      className={['settings-link', screen === 'settings' ? 'settings-link--active' : '']
        .filter(Boolean)
        .join(' ')}
      onClick={() => goTo('settings')}
    >
      <SettingsIcon size={15} strokeWidth={1.8} aria-hidden />
      Settings
    </button>
  )
}

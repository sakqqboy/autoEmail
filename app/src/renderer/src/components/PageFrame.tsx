import type { ReactNode, RefObject } from 'react'
import { PROGRAM_ARTWORK } from '@renderer/assets/departments'
import { useNavigation } from '@renderer/state/navigation'
import { BackButton } from './BackButton'
import './PageFrame.css'

/**
 * The frame the shell's own screens sit inside: a navy field, one way back,
 * and a heading.
 *
 * This is not `AppShell`. `AppShell` is the frame a *tool* wears — it carries
 * the seven-step rail, which only means something once a tool has been opened.
 * Everything above that level (the departments, and a tool that has not been
 * built yet) wears this instead, so the two never have to pretend to be each
 * other.
 */
export function PageFrame({
  back,
  badge,
  title,
  lede,
  meta,
  arriving = false,
  children
}: {
  /** Where the back button goes, and what it is called. */
  back: { label: string; onClick: () => void }
  /**
   * Department artwork, when the page is about a department. `imageRef` is
   * how `DepartmentScreen` gets hold of the picture it has to catch — see
   * `state/departmentTransition.ts`.
   */
  badge?: { src: string; imageRef?: RefObject<HTMLImageElement | null> }
  title: string
  lede?: ReactNode
  /** Optional third line kept inside the page heading, beneath its detail. */
  meta?: ReactNode
  /**
   * Whether this page is being arrived at from the home screen, rather than
   * simply appearing. It brings the words and the tools in under the badge
   * that is flying into the heading; the badge itself is left alone, because
   * it is mid-movement and already exactly where it should be.
   */
  arriving?: boolean
  children: ReactNode
}): React.JSX.Element {
  const route = useNavigation((state) => state.route)
  const programBadge = route.kind === 'module' ? PROGRAM_ARTWORK[route.module] : undefined
  const resolvedBadge = badge ?? (programBadge ? { src: programBadge } : undefined)
  const programPage = route.kind === 'module'
  return (
    <div className={`page${arriving ? ' page--arriving' : ''}${programPage ? ' page--program' : ''}`}>
      <div className="page__inner">
        <header className="page__head">
          <BackButton className="page__back portal-back-position" label={back.label} onClick={back.onClick} />
          {resolvedBadge ? (
            <img
              className="page__badge"
              ref={resolvedBadge.imageRef}
              src={resolvedBadge.src}
              alt=""
              draggable={false}
            />
          ) : null}
          <div className="page__heading">
            <h1 className="page__title">{title}</h1>
            {lede ? <p className="page__lede">{lede}</p> : null}
            {meta ? <div className="page__meta">{meta}</div> : null}
          </div>
        </header>

        {children}
      </div>
    </div>
  )
}

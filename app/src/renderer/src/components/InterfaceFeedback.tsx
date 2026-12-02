import { useEffect, useLayoutEffect, useRef } from 'react'
import { useNavigation } from '@renderer/state/navigation'
import { useSession } from '@renderer/state/session'
import { useDocuments } from '@renderer/state/documents'
import { playInterfaceClick } from '@renderer/state/interactionFeedback'
import './InterfaceFeedback.css'

/** A persistent overlay, so a page transition never remounts a running workflow. */
export function InterfaceFeedback(): React.JSX.Element {
  const route = useNavigation((state) => state.route)
  const attendanceScreen = useSession((state) => state.screen)
  const documentScreen = useDocuments((state) => state.screen)
  const overlay = useRef<HTMLDivElement>(null)
  const key = route.kind === 'module' ? `${route.module}:${route.module === 'document-mail-sender' ? documentScreen : attendanceScreen}`
    : route.kind === 'department' ? `department:${route.department}` : 'home'

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const animation = overlay.current?.animate([
      { opacity: .9, transform: 'scaleX(.04)' },
      { opacity: .65, transform: 'scaleX(1)', offset: .45 },
      { opacity: 0, transform: 'scaleX(1)' }
    ], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' })
    return () => animation?.cancel()
  }, [key])

  useEffect(() => {
    const click = (event: MouseEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      if (!target || target.closest(':disabled, [aria-disabled="true"], [data-sound-toggle], [data-sound-preview]')) return
      playInterfaceClick()
    }
    document.addEventListener('click', click, true)
    return () => document.removeEventListener('click', click, true)
  }, [])

  return <div ref={overlay} className="interface-scan" aria-hidden="true" />
}

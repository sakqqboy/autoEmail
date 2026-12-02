import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import './BackButton.css'

// One viewport anchor for all screens. A detail/modal back temporarily takes
// precedence over the parent page's destination, without moving the control.
const destinations = new Map<string, { priority: number; order: number }>()
const listeners = new Set<() => void>()
let order = 0
let activeId = ''
function publish() {
  activeId = [...destinations].sort((a, b) => b[1].priority - a[1].priority || b[1].order - a[1].order)[0]?.[0] ?? ''
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function BackButton({ label, className, disabled = false, priority = 0, onClick }: {
  label: string; className?: string; disabled?: boolean; priority?: number; onClick: () => void
}): React.JSX.Element {
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const active = useSyncExternalStore(subscribe, () => activeId)
  useLayoutEffect(() => {
    // A modal's button must stay in its top layer so it remains keyboard and
    // pointer accessible. Both hosts use the same fixed viewport coordinates.
    setHost(anchor.current?.closest('dialog') ?? document.body)
    destinations.set(id, { priority, order: ++order }); publish()
    return () => { destinations.delete(id); publish() }
  }, [id, priority])
  return <><span ref={anchor} hidden aria-hidden="true" />{active === id && host ? createPortal(
    <button type="button" className={`plate-back portal-back-position${className ? ` ${className}` : ''}`}
      aria-label={`Back to ${label}`} title={`Back to ${label}`} onClick={onClick} disabled={disabled}>
      <svg className="plate-back__arrow" viewBox="0 0 24 24" width="18" height="18" aria-hidden>
        <path className="plate-back__stem" d="M12 4.6 4.5 12H20" />
        <path className="plate-back__barb" d="M4.5 12 12 19.4" />
      </svg>
    </button>, host) : null}</>
}

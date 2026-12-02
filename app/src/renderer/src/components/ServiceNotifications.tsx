import { useNotifications } from '@renderer/state/notifications'
import './ServiceNotifications.css'

/** Shared by the home header and every department/program header. */
export function ServiceNotifications({ onClose }: { onClose(): void }): React.JSX.Element {
  const { rows, read, markRead } = useNotifications()
  return <div className="service-notifications">
    {rows.some(row => !read.includes(row.id)) ? <button className="service-notifications__read" onClick={() => markRead(rows.map(row => row.id))}>Mark all updates as read</button> : null}
    {rows.map(row => <button key={row.id} className={`service-notifications__item${read.includes(row.id) ? ' is-read' : ''}`}
      onClick={() => { markRead([row.id]); if (row.open) { onClose(); row.open() } }}>
      <span><strong>{row.title}</strong><small>{row.message}</small></span>
      {!read.includes(row.id) ? <i aria-label="Unread notification" /> : null}
    </button>)}
  </div>
}

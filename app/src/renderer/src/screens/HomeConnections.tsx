import { useEffect, useState } from 'react'
import { ChevronDown, MessageCircle, Users } from 'lucide-react'
import { GoldIcon } from '@renderer/components/GoldIcon'
import { announcementsForMe } from '@renderer/state/assetApi'
import type { Announcement } from '@shared/announcements'
import { DEPARTMENTS, type DepartmentDefinition } from '@shared/departments'

const announcementDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok'
})

export function HomeConnections({ onChat, onContact }: {
  onChat: () => void
  onContact: (department: DepartmentDefinition) => void
}): React.JSX.Element {
  const [announcements, setAnnouncements] = useState<Announcement[] | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    let active = true
    let pending = false
    const refresh = async (): Promise<void> => {
      if (pending) return
      pending = true
      try {
        const result = await announcementsForMe()
        if (!active) return
        if (!result.ok) {
          setUnavailable(true)
          return
        }
        const now = Date.now()
        setAnnouncements(result.value
          .filter((item) => Date.parse(item.startsAt) <= now && Date.parse(item.endsAt) > now)
          .sort((left, right) => Date.parse(right.postedAt) - Date.parse(left.postedAt) || right.id - left.id))
        setUnavailable(false)
      } catch {
        if (active) setUnavailable(true)
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 60_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  return (
    <div className="home-connections">
      <section className="home-connections__panel" aria-labelledby="home-announcements-title">
        <h2 id="home-announcements-title"><GoldIcon kind="announcement-line" />Announcements</h2>
        {unavailable ? <p role="status">Announcements are unavailable right now.</p>
          : announcements === null ? <p role="status">Loading announcements…</p>
            : announcements.length === 0 ? <p>No active announcements.</p>
              : <div className="home-connections__announcements">
                {announcements.map((item) => (
                  <details key={item.id}>
                    <summary>
                      <span><strong>{item.title}</strong><small>{item.fromDepartmentName} · {announcementDate.format(new Date(item.postedAt))}</small></span>
                      <ChevronDown size={16} aria-hidden />
                    </summary>
                    <p>{item.body}</p>
                  </details>
                ))}
              </div>}
      </section>
      <section className="home-connections__panel" aria-labelledby="home-quick-connect-title">
        <h2 id="home-quick-connect-title"><Users size={21} aria-hidden />Quick Connect</h2>
        <div className="home-connections__links">
          <button type="button" onClick={onChat}><MessageCircle size={15} aria-hidden />Chat</button>
          {DEPARTMENTS.map((department) => (
            <button key={department.id} type="button" onClick={() => onContact(department)} aria-label={`Contact ${department.name}`}>
              {department.id === 'ma' ? 'M&A' : department.name}
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

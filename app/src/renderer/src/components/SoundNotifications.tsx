import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { workdayReminderKey } from '@shared/soundPreferences'
import * as api from '@renderer/state/assetApi'
import { playInterfaceSound, useInterfaceSound } from '@renderer/state/interactionFeedback'
import { useNotifications } from '@renderer/state/notifications'
import { notifySystem } from '@renderer/state/systemNotifications'
import './SoundNotifications.css'

type RequestScope = 'mine' | 'to-approve' | 'to-issue'
const requestScopes: RequestScope[] = ['mine', 'to-approve', 'to-issue']

export function SoundNotifications({ employeeId }: { employeeId: string }): React.JSX.Element | null {
  const configuredId = useInterfaceSound((state) => state.employeeId)
  const workday = useInterfaceSound((state) => state.workday)
  const [reminder, setReminder] = useState<string | null>(null)

  useEffect(() => { useInterfaceSound.getState().setEmployee(employeeId) }, [employeeId])

  useEffect(() => {
    if (!employeeId || configuredId !== employeeId) return
    let stopped = false
    let requestBusy = false
    let announcementBusy = false
    let configurationBusy = false
    let announcements: Set<number> | null = null
    let configurations: Set<number> | null = null
    const requests: Record<RequestScope, Map<number, string> | null> = { mine: null, 'to-approve': null, 'to-issue': null }

    const pollRequests = async (): Promise<void> => {
      if (requestBusy) return
      requestBusy = true
      try {
        const results = await Promise.all(requestScopes.map((scope) => api.requisitions({ scope, pageSize: 50 })))
        if (stopped) return
        let changed = false
        results.forEach((result, index) => {
          if (!result.ok) return
          const scope = requestScopes[index]
          const previous = requests[scope]
          const next = new Map(result.value.map((row) => [row.id, row.status]))
          const updates = result.value.filter(row => scope === 'mine'
            ? previous?.has(row.id) && previous.get(row.id) !== row.status
            : true)
          const notices = updates.map(row => ({
            id: `request-${scope}:${row.id}:${row.status}`,
            title: scope === 'mine' ? 'Your request was updated' : scope === 'to-approve' ? 'Request awaiting approval' : 'Request awaiting issue',
            message: `${row.docNo} · ${row.status.replaceAll('_', ' ')} · ${row.purpose}`
          }))
          if (scope === 'mine') notices.forEach(row => useNotifications.getState().add(row))
          else useNotifications.getState().replace(`request-${scope}`, notices)
          if (previous && result.value.some((row) => scope === 'mine'
            ? previous.has(row.id) && previous.get(row.id) !== row.status
            : !previous.has(row.id) || previous.get(row.id) !== row.status)) changed = true
          requests[scope] = next
        })
        if (changed) { playInterfaceSound('request'); notifySystem('request') }
      } catch { /* The next poll can recover. */ } finally { requestBusy = false }
    }

    const pollAnnouncements = async (): Promise<void> => {
      if (announcementBusy) return
      announcementBusy = true
      try {
        const result = await api.announcementsForMe()
        if (stopped || !result.ok) return
        const active = result.value.filter(row => !row.mine && Date.parse(row.startsAt) <= Date.now() && Date.parse(row.endsAt) > Date.now())
        const next = new Set(active.map(row => row.id))
        useNotifications.getState().replace('announcement', active.map(row => ({
          id: `announcement:${row.id}`, title: row.title, message: row.body
        })))
        if (announcements && active.some((row) => !announcements!.has(row.id))) {
          playInterfaceSound('announcement')
          notifySystem('announcement')
        }
        announcements = next
      } catch { /* The next poll can recover. */ } finally { announcementBusy = false }
    }

    const pollConfigurations = async (): Promise<void> => {
      if (configurationBusy) return
      configurationBusy = true
      try {
        const result = await api.configurationRemindersForMe()
        if (stopped || !result.ok) return
        const due = new Set(result.value.filter(row => row.isDue).map(row => row.id))
        if (configurations && [...due].some(id => !configurations!.has(id))) {
          playInterfaceSound('request')
          notifySystem('configuration')
        }
        configurations = due
      } catch { /* The next poll can recover. */ } finally { configurationBusy = false }
    }

    void pollRequests(); void pollAnnouncements(); void pollConfigurations()
    const requestTimer = window.setInterval(() => void pollRequests(), 30_000)
    const announcementTimer = window.setInterval(() => void pollAnnouncements(), 30_000)
    const configurationTimer = window.setInterval(() => void pollConfigurations(), 60_000)
    return () => { stopped = true; window.clearInterval(requestTimer); window.clearInterval(announcementTimer); window.clearInterval(configurationTimer) }
  }, [employeeId, configuredId])

  useEffect(() => {
    if (!employeeId || configuredId !== employeeId) return
    const storageKey = `tcf-connect:workday-alert:${employeeId.toUpperCase().replace(/[^A-Z0-9]/g, '')}`
    let lastKey: string | null = null
    try { lastKey = localStorage.getItem(storageKey) } catch { /* Session reminder still works. */ }
    const check = (): void => {
      const key = workdayReminderKey(new Date(), workday)
      if (!key || key === lastKey) return
      lastKey = key
      try { localStorage.setItem(storageKey, key) } catch { /* Session reminder still works. */ }
      setReminder(workday.end)
      useNotifications.getState().replace('workday', [{ id: `workday:${key}`, title: 'End of workday', message: `Work ends at ${workday.end}. Time to wrap up.` }])
      playInterfaceSound('workday')
      notifySystem('workday')
    }
    check()
    const timer = window.setInterval(check, 15_000)
    return () => window.clearInterval(timer)
  }, [employeeId, configuredId, workday])

  useEffect(() => {
    if (!reminder) return
    const timer = window.setTimeout(() => setReminder(null), 12_000)
    return () => window.clearTimeout(timer)
  }, [reminder])

  return reminder ? <div className="sound-reminder" role="status">
    <span>Work ends at {reminder}. Time to wrap up.</span>
    <button aria-label="Dismiss workday reminder" onClick={() => setReminder(null)}><X size={16} /></button>
  </div> : null
}

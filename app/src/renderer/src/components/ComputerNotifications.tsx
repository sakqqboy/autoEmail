import { useEffect, useRef, useState } from 'react'
import { Monitor, X } from 'lucide-react'
import { newComputerRequests, readyComputerRequests, pickupMessage, type ComputerNotice } from '@shared/computerUpdates'
import * as api from '@renderer/state/assetApi'
import { useComputerUpdates } from '@renderer/state/computerUpdates'
import { playInterfaceSound, useInterfaceSound } from '@renderer/state/interactionFeedback'
import { useNavigation } from '@renderer/state/navigation'
import { useNotifications } from '@renderer/state/notifications'
import './ComputerNotifications.css'

export function ComputerNotifications({ userId, employeeId }: { userId: string; employeeId: string }): React.JSX.Element {
  const [notices, setNotices] = useState<ComputerNotice[]>([])
  const [pickups, setPickups] = useState<ComputerNotice[]>([])
  const [pickupOpen, setPickupOpen] = useState(false)
  const hr = useRef(false)
  const open = (): void => {
    useNotifications.getState().markRead(useNotifications.getState().rows.filter(row => row.id.startsWith('computer:')).map(row => row.id))
    if (hr.current) setPickupOpen(true)
    else useNavigation.getState().openModule('new-employee-computers')
    setNotices([])
  }
  useEffect(() => window.desktopBackground?.onOpenComputers(open), [])
  useEffect(() => {
    let stopped = false
    let revision = ''
    let retry = 1000
    let timer: number | undefined
    const key = `tcf-connect:computer-notifications:${userId}`
    const readyKey = `tcf-connect:computer-pickups:${userId}`
    let seenReady = new Set<number>()
    try { const saved: unknown = JSON.parse(localStorage.getItem(readyKey) ?? '[]'); if (Array.isArray(saved) && saved.every(Number.isSafeInteger)) seenReady = new Set(saved) } catch { /* Pending pickups are shown on the first HR sign-in. */ }
    let seen: Set<number> | null = null
    let previousRows: ComputerNotice[] | null = null
    try { const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null'); if (Array.isArray(saved) && saved.every(Number.isSafeInteger)) seen = new Set(saved) } catch { /* First successful snapshot becomes the baseline. */ }
    useComputerUpdates.setState({ revision: '', connected: false, activity: '', pendingCount: null })
    setNotices([])
    setPickups([]); setPickupOpen(false); hr.current = false
    const listen = async (): Promise<void> => {
      try {
        const result = await api.computerUpdates(revision)
        if (stopped) return
        if (!result.ok || !result.value?.revision || !Array.isArray(result.value.requests)) throw new Error('Computer updates unavailable')
        const update = result.value
        hr.current = Boolean(update.notifyPickup)
        if (update.revision !== revision) {
          const ready = update.notifyPickup ? update.requests.filter(row => row.status === 'READY') : []
          const visible = update.notifyPickup ? ready : update.notify ? update.requests.filter(row => row.status === 'REQUESTED') : []
          useNotifications.getState().replace('computer', visible.map(row => ({
            id: `computer:${row.id}:${row.status}`,
            title: row.status === 'READY' ? 'Computer ready for pickup' : 'New computer request',
            message: row.status === 'READY' ? pickupMessage(row) : `${row.employeeName} · ${row.department} · Request #${row.id}`,
            open
          })))
          setPickups(ready)
          if (update.notifyPickup) setNotices(current => current.filter(row => ready.some(item => item.id === row.id)))
          const picks = previousRows ? update.requests.filter(row => row.pickedBy && previousRows!.some(old => old.id === row.id && !old.pickedBy)) : []
          if (picks.length) useComputerUpdates.setState({ activity: picks.map(row => `Request #${row.id} picked by ${row.pickedBy!.displayName}.`).join(' ') + ' See In progress.' })
          const incoming = update.notifyPickup ? readyComputerRequests(update.requests, seenReady) : update.notify ? newComputerRequests(update.requests, seen) : []
          if (incoming.length) {
            setNotices(current => [...incoming, ...current.filter(old => !incoming.some(row => row.id === old.id))].slice(0, 3))
            useInterfaceSound.getState().setEmployee(employeeId)
            playInterfaceSound('request')
            void window.desktopBackground?.notifyComputers(incoming.map(row => row.id).slice(0, 20)).catch(() => undefined)
          }
          seen = new Set(update.requests.map(row => row.id))
          ready.forEach(row => seenReady.add(row.id))
          previousRows = update.requests
          try { localStorage.setItem(key, JSON.stringify([...seen])); localStorage.setItem(readyKey, JSON.stringify([...seenReady])) } catch { /* Keep the in-memory cursor. */ }
          revision = update.revision
        }
        useComputerUpdates.setState({ revision, connected: true, pendingCount: update.requests.filter(row => ['REQUESTED', 'READY'].includes(row.status)).length })
        retry = 1000
        timer = window.setTimeout(() => void listen(), 150)
      } catch {
        if (stopped) return
        useComputerUpdates.setState({ connected: false })
        timer = window.setTimeout(() => void listen(), retry)
        retry = Math.min(retry * 2, 30_000)
      }
    }
    void listen()
    return () => { stopped = true; window.clearTimeout(timer); useComputerUpdates.setState({ revision: '', connected: false, pendingCount: null }) }
  }, [userId, employeeId])
  return <><div className="computer-notifications" aria-live="polite" aria-label="Computer request notifications">
    {notices.map(notice => <div className="computer-notification" key={notice.id}>
      <button type="button" className="computer-notification__open" onClick={open}><Monitor size={23} aria-hidden />
        <span><small>{notice.status === 'READY' ? 'READY FOR PICKUP' : 'NEW COMPUTER REQUEST'}</small><strong>{notice.employeeName}</strong>
          <span>{notice.status === 'READY' ? pickupMessage(notice) : `${notice.department} · Request #${notice.id}`}</span>
          <em>{notice.status === 'READY' ? 'View pickup details' : 'Open New Employee Computers'}</em></span></button>
      <button type="button" className="computer-notification__close" aria-label={`Dismiss computer request ${notice.id}`} onClick={() => setNotices(rows => rows.filter(row => row.id !== notice.id))}><X size={15} /></button>
    </div>)}
  </div><PickupDialog open={pickupOpen} rows={pickups} onClose={() => setPickupOpen(false)} /></>
}

function PickupDialog({ open, rows, onClose }: { open: boolean; rows: ComputerNotice[]; onClose(): void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) dialog.current?.showModal(); else dialog.current?.close() }, [open])
  return <dialog ref={dialog} className="computer-pickup-dialog" aria-labelledby="computer-pickup-title" onCancel={onClose} onClose={onClose}>
    <header><div><small>HR COLLECTION</small><h2 id="computer-pickup-title">Computers ready for pickup</h2></div>
      <button type="button" aria-label="Close pickup details" onClick={onClose}><X size={20} /></button></header>
    <div className="computer-pickup-dialog__list">
      {rows.length ? rows.map(row => <article key={row.id}><strong>{row.employeeName}</strong><p>{pickupMessage(row)}</p>
        <small>{row.department} · Request #{row.id}{row.pickedBy ? ` · IT owner: ${row.pickedBy.displayName}` : ''}</small></article>)
        : <p>No computers are currently waiting for collection.</p>}
    </div>
    <footer>IT will mark each request Completed after the computer has been collected.</footer>
  </dialog>
}

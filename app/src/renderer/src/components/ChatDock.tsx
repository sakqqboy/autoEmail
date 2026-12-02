import { useChat } from '@renderer/state/chat'
import { EmployeePhoto } from '@renderer/components/EmployeePhoto'
import { useCallback, useEffect, useRef, useState } from 'react'
import { LoaderCircle, Search, Send, X } from 'lucide-react'
import * as api from '@renderer/state/assetApi'
import { GoldIcon } from '@renderer/components/GoldIcon'
import { PRESENCE_OPTIONS, type PresenceStatus } from '@shared/presence'
import './ChatDock.css'

/**
 * The chat list, and the conversation that slides out of it.
 *
 * Two panels side by side, off the left edge of the window. The list comes in
 * first; choosing somebody slides the conversation out from behind it, so the
 * list stays on screen and switching person is one click rather than a
 * round-trip through a back button.
 *
 * ── Why it is hidden by default, and mounted anyway ───────────────────────
 *
 * The customer asked for it closed until the icon is pressed. It is moved off
 * screen with a transform rather than unmounted, because a panel that unmounts
 * has no closing animation — it vanishes — and because the list would be
 * re-fetched every time it was opened. `inert` is what keeps the closed panel
 * out of the tab order while it is still in the document; without it the first
 * Tab from the top bar lands on a chat nobody can see.
 *
 * ── What it does not do ───────────────────────────────────────────────────
 *
 * It cannot start a conversation with somebody who has never written. The
 * person picker for that is on the department page, which is where you go to
 * find a colleague by name; putting a second one here would be two lists of
 * the same people, kept apart by hand.
 */
export function ChatDock({ open, onClose, initialPerson }: {
  open: boolean
  onClose: () => void
  initialPerson: api.ChatSummary | null
}): React.JSX.Element {
  const [rows, setRows] = useState<api.ChatSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [openWith, setOpenWith] = useState<api.ChatSummary | null>(null)
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const revision = useChat((state) => state.revision)
  useEffect(() => { if (open && initialPerson) setOpenWith(initialPerson) }, [open, initialPerson])

  const load = useCallback(async () => {
    const result = await api.chatConversations()
    if (result.ok) {
      setRows(result.value)
      setOpenWith((current) => current
        ? result.value.find((row) => row.tcgUserId === current.tcgUserId) ?? current
        : null)
    } else {
      setRows(current=>current.map(row=>({...row,presenceStatus:'offline'})))
      setOpenWith(current=>current?{...current,presenceStatus:'offline'}:null)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (!open) return
    void load()
    const timer = window.setInterval(() => { void load() }, 15_000)
    return () => window.clearInterval(timer)
  }, [open, load, revision])

  const filteredRows = rows.filter((row) =>
    [row.displayName, row.employeeCode, row.departmentName, row.lastMessage]
      .filter(Boolean).join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  // Escape closes the conversation first, then the list. Two panels, two
  // steps: one key that shuts both would lose the list somebody was mid-way
  // through reading.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (openWith) setOpenWith(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, openWith, onClose])

  const choose = async (row: api.ChatSummary): Promise<void> => { setOpenWith(row) }

  return (
    <>
      <div
        className={`chat-scrim${open ? ' is-open' : ''}`}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={panel}
        className={`chat-dock${open ? ' is-open' : ''}${openWith ? ' has-thread' : ''}`}
        // `inert` keeps a closed panel out of the tab order while it stays in
        // the document. Without it the first Tab out of the top bar lands in a
        // chat nobody can see. React's types take it as a boolean.
        inert={!open}
      >
        <aside className="chat-list" aria-label="Chats">
          <header className="chat-list__head">
            <span className="chat-list__mark"><GoldIcon kind="chat" /></span>
            <span className="chat-list__heading"><small>TCF CONNECT</small><h2>Messages</h2></span>
            <button aria-label="Close chats" onClick={onClose}><X size={18} aria-hidden /></button>
          </header>

          <label className="chat-search">
            <Search size={15} aria-hidden />
            <input value={query} onChange={(event) => setQuery(event.target.value)}
              type="search" placeholder="Search conversations" aria-label="Search conversations" />
          </label>

          {loading ? (
            <p className="chat-empty"><LoaderCircle className="chat-spin" size={15} aria-hidden /> Loading…</p>
          ) : null}
          {!loading && rows.length === 0 ? (
            <p className="chat-empty">
              No conversations yet. Open a colleague from their department page to start one.
            </p>
          ) : null}
          {!loading && rows.length > 0 && filteredRows.length === 0 ? (
            <p className="chat-empty">No conversations match your search.</p>
          ) : null}

          <ul className="chat-people">
            {filteredRows.map((row) => {
              const status = row.presenceStatus ?? 'offline'
              return (
              <li key={row.tcgUserId}>
                <button
                  className={openWith?.tcgUserId === row.tcgUserId ? 'is-open' : ''}
                  onClick={() => void choose(row)}
                >
                  <span className="chat-avatar-wrap">
                    <span className="chat-avatar" aria-hidden><EmployeePhoto id={row.tcgUserId} fallback={initials(row.displayName)} /></span>
                    <i className={`chat-presence is-${status}`} aria-label={presenceLabel(status)} />
                  </span>
                  <span className="chat-person">
                    <span className="chat-person__top"><strong>{row.displayName}</strong><time>{activityTime(row.lastSentAt)}</time></span>
                    <small>{row.lastWasMine ? 'You: ' : ''}{row.lastMessage}</small>
                    <span className={`chat-person__status is-${status}`}>{presenceLabel(status)}</span>
                  </span>
                  {row.unread > 0 ? <span className="chat-unread">{row.unread}</span> : null}
                </button>
              </li>
              )
            })}
          </ul>
        </aside>

        {open && openWith ? (
          <Thread key={openWith.tcgUserId} person={openWith} onClose={() => setOpenWith(null)} onSent={load} />
        ) : null}
      </div>
    </>
  )
}

function Thread({ person, onClose, onSent }: {
  person: api.ChatSummary
  onClose: () => void
  onSent: () => Promise<void>
}): React.JSX.Element {
  const [messages, setMessages] = useState<api.ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const foot = useRef<HTMLDivElement>(null)
  const revision = useChat((state) => state.revision)
  const marked = useRef(0)
  const presence = person.presenceStatus ?? 'offline'

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      const result = await api.chatWith(person.tcgUserId)
      if (cancelled) return
      if (result.ok) {
        setMessages(result.value.messages)
        const newest = result.value.messages.filter((message) => !message.mine).at(-1)
        if (newest && newest.id > marked.current && document.visibilityState === 'visible' && document.hasFocus()) {
          const read = await api.markChatRead(person.tcgUserId, newest.id)
          if (!cancelled && read.ok) marked.current = newest.id
        }
      } else setError(result.error.message)
    }
    void load()
    window.addEventListener('focus', load)
    return () => { cancelled = true; window.removeEventListener('focus', load) }
  }, [person.tcgUserId, revision])

  useEffect(() => {
    foot.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  const send = async (): Promise<void> => {
    const body = draft.trim()
    if (!body) return
    setBusy(true)
    const result = await api.sendChatMessage(person.tcgUserId, body)
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setMessages((current) => current.some((message) => message.id === result.value.id) ? current : [...current, result.value])
    setDraft('')
    setError(null)
    await onSent()
  }

  return (
    <section className="chat-thread" aria-label={`Chat with ${person.displayName}`}>
      <header className="chat-thread__head">
        <span className="chat-avatar-wrap">
          <span className="chat-avatar" aria-hidden><EmployeePhoto id={person.tcgUserId} fallback={initials(person.displayName)} /></span>
          <i className={`chat-presence is-${presence}`} aria-label={presenceLabel(presence)} />
        </span>
        <span className="chat-thread__who">
          <strong>{person.displayName}</strong>
          <small><i className={`chat-presence is-${presence}`} aria-hidden />{presenceLabel(presence)}<b aria-hidden>·</b>{person.departmentName ?? person.employeeCode ?? ''}</small>
        </span>
        <button aria-label="Close conversation" onClick={onClose}><X size={17} aria-hidden /></button>
      </header>

      <div className="chat-thread__body">
        {messages.map((message) => (
          <p key={message.id} className={`chat-bubble${message.mine ? ' is-mine' : ''}`}>
            {message.body}
            <time>{clock(message.sentAt)}</time>
          </p>
        ))}
        {messages.length === 0 && !error ? <p className="chat-empty">No messages yet.</p> : null}
        {error ? <p className="chat-error">{error}</p> : null}
        <div ref={foot} />
      </div>

      <form
        className="chat-compose"
        onSubmit={(event) => { event.preventDefault(); void send() }}
      >
        <input
          value={draft}
          disabled={busy}
          placeholder={`Message ${person.displayName.split(' ')[0]}`}
          aria-label="Message"
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" aria-label="Send" disabled={busy || draft.trim().length === 0}>
          <Send size={16} strokeWidth={1.9} aria-hidden />
        </button>
      </form>
    </section>
  )
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  return `${parts[0]?.[0] ?? ''}${parts.length > 1 ? parts[parts.length - 1]![0] : ''}`.toLocaleUpperCase() || '•'
}

/** Local time: the person reading it is standing in one place. */
function clock(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  return at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function presenceLabel(status: PresenceStatus): string {
  return PRESENCE_OPTIONS.find((option) => option.value === status)?.label ?? 'Offline'
}

function activityTime(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const today = new Date()
  if (at.toDateString() === today.toDateString()) return clock(iso)
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

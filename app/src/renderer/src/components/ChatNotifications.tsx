import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { newUnreadMessages } from '@shared/chatNotifications'
import * as api from '@renderer/state/assetApi'
import { useChat } from '@renderer/state/chat'
import { playInterfaceSound } from '@renderer/state/interactionFeedback'
import { notifySystem } from '@renderer/state/systemNotifications'
import { ChatDock } from './ChatDock'
import { EmployeePhoto } from './EmployeePhoto'
import './ChatNotifications.css'

export function ChatNotifications({ userId }: { userId: string }): React.JSX.Element {
  const chat = useChat()
  const [notices, setNotices] = useState<api.ChatSummary[]>([])
  const timers = useRef(new Set<number>())
  useEffect(() => {
    let stopped = false
    let revision = ''
    let seen: Map<string, number | string> | null = null
    let retry = 1000
    let timer: number | undefined
    useChat.setState({ people: 0, messages: 0, rows: [], revision: 0, open: false, target: null })
    setNotices([])
    const listen = async (): Promise<void> => {
      try {
        const result = await api.chatUpdates(revision)
        if (stopped) return
        if (!result.ok || !result.value?.conversations) throw new Error('Chat update unavailable')
        const update = result.value
        if (update.revision !== revision) {
          const incoming = newUnreadMessages(update.conversations, seen)
          if (seen && incoming.length) {
            setNotices((current) => [...incoming, ...current.filter((old) => !incoming.some((row) => row.tcgUserId === old.tcgUserId))].slice(0, 3))
            playInterfaceSound('message')
            notifySystem('message')
            const keys = incoming.map((row) => `${row.tcgUserId}:${row.lastIncomingId ?? row.lastSentAt}`)
            const expiry = window.setTimeout(() => {
              setNotices((current) => current.filter((row) => !keys.includes(`${row.tcgUserId}:${row.lastIncomingId ?? row.lastSentAt}`)))
              timers.current.delete(expiry)
            }, 10_000)
            timers.current.add(expiry)
          }
          seen = new Map(update.conversations.map((row) => [row.tcgUserId, row.lastIncomingId ?? row.lastSentAt]))
          useChat.setState((state) => ({ rows: update.conversations, people: update.unread.people, messages: update.unread.messages, revision: state.revision + 1 }))
          revision = update.revision
        }
        retry = 1000
        timer = window.setTimeout(() => void listen(), 100)
      } catch {
        if (stopped) return
        // Reconnect after network loss. No chat message is ever resent here.
        timer = window.setTimeout(() => void listen(), retry)
        retry = Math.min(retry * 2, 15_000)
      }
    }
    void listen()
    return () => { stopped = true; window.clearTimeout(timer); timers.current.forEach(window.clearTimeout); timers.current.clear() }
  }, [userId])
  return <>
    <ChatDock open={chat.open} onClose={chat.close} initialPerson={chat.target} />
    <div className="chat-notices" aria-live="polite" aria-label="New messages">
      {notices.map((row) => <div className="chat-notice" key={row.tcgUserId}>
        <button className="chat-notice__message" onClick={() => { chat.show(row); setNotices((all) => all.filter((item) => item.tcgUserId !== row.tcgUserId)) }}>
          <span className="chat-notice__avatar"><EmployeePhoto id={row.tcgUserId} fallback={row.displayName.slice(0, 1)} /></span>
          <span><small>NEW MESSAGE</small><strong>{row.displayName}</strong><p>{row.lastIncomingMessage ?? row.lastMessage}</p></span>
        </button>
        <button className="chat-notice__close" aria-label={`Dismiss message from ${row.displayName}`} onClick={() => setNotices((all) => all.filter((item) => item.tcgUserId !== row.tcgUserId))}><X size={15} /></button>
      </div>)}
    </div>
  </>
}

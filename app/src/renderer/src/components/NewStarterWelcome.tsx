import { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { NewStarter } from '@shared/provisioning'
import { EmployeePhoto } from './EmployeePhoto'
import { useChat } from '@renderer/state/chat'
import './NewStarterWelcome.css'

export function NewStarterWelcome({ starters, viewerId, onClose }: {
  starters: NewStarter[]
  viewerId: string
  onClose: () => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(0)
  const showChat = useChat((state) => state.show)
  const person = starters[index]!
  const canChat = Boolean(person.tcgUserId && person.tcgUserId !== viewerId)

  useEffect(() => {
    dialog.current?.showModal()
    return () => { if (dialog.current?.open) dialog.current.close() }
  }, [])

  const sayHello = (): void => {
    if (!person.tcgUserId || !canChat) return
    onClose()
    showChat({
      tcgUserId: person.tcgUserId,
      displayName: person.displayName,
      employeeCode: null,
      departmentCode: null,
      departmentName: person.department,
      lastMessage: '',
      lastSentAt: '',
      lastWasMine: false,
      unread: 0,
      presenceStatus: 'offline'
    })
  }

  const initials = person.displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toLocaleUpperCase()
  return <dialog ref={dialog} className="new-starter-welcome" aria-labelledby="new-starter-welcome-title"
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <button className="new-starter-welcome__close" type="button" aria-label="Close welcome" onClick={onClose}><X size={23}/></button>
    <p className="new-starter-welcome__eyebrow"><span/>MEET OUR NEW TEAM {starters.length === 1 ? 'MEMBER' : 'MEMBERS'}<span/></p>
    <h2 id="new-starter-welcome-title"><em>Welcome</em> to TCF</h2>
    <div className="new-starter-welcome__portrait-wrap">
      <svg className="new-starter-welcome__celebration" viewBox="0 0 580 220" aria-hidden="true">
        <g fill="none" strokeLinecap="round" strokeWidth="2">
          <path stroke="#f4cb72" d="M110 179 Q94 104 53 80 M123 176 Q106 134 81 123 M470 179 Q486 104 527 80 M457 176 Q474 134 499 123"/>
          <path stroke="#55d4f3" d="M102 190 Q77 149 20 157 M117 188 Q95 165 62 171 M478 190 Q503 149 560 157 M463 188 Q485 165 518 171"/>
        </g>
        <g fill="#f8d279"><circle cx="60" cy="101" r="3"/><circle cx="91" cy="64" r="2"/><circle cx="33" cy="183" r="2"/><circle cx="520" cy="101" r="3"/><circle cx="489" cy="64" r="2"/><circle cx="547" cy="183" r="2"/></g>
        <g fill="#62ddf6"><circle cx="79" cy="149" r="2"/><circle cx="39" cy="135" r="1.5"/><circle cx="501" cy="149" r="2"/><circle cx="541" cy="135" r="1.5"/></g>
      </svg>
      <div className="new-starter-welcome__portrait"><EmployeePhoto id={person.photoId ?? person.tcgUserId ?? ''} fallback={<span>{initials || 'TCF'}</span>} /></div>
    </div>
    <h3>{person.displayName}</h3>
    <p className="new-starter-welcome__position">{person.jobTitle || 'New team member'}</p>
    <p className="new-starter-welcome__department">{person.department || 'TCF'}</p>
    <span className="new-starter-welcome__divider" aria-hidden="true"/>
    <p className="new-starter-welcome__message">We’re excited to have you on board.</p>
    <button className="new-starter-welcome__hello" type="button" onClick={sayHello} disabled={!canChat}
      title={canChat ? `Open chat with ${person.displayName}` : 'Chat will be available when this employee has a TCF account'}>
      Say hello <ArrowRight size={20}/>
    </button>
    {!canChat ? <small className="new-starter-welcome__chat-note">Chat will be available after the employee account is active.</small> : null}
    {starters.length > 1 ? <nav className="new-starter-welcome__paging" aria-label="New team members">
      <button type="button" aria-label="Previous new team member" onClick={() => setIndex((index - 1 + starters.length) % starters.length)}><ChevronLeft size={19}/></button>
      <span>{index + 1} / {starters.length}</span>
      <button type="button" aria-label="Next new team member" onClick={() => setIndex((index + 1) % starters.length)}><ChevronRight size={19}/></button>
    </nav> : null}
  </dialog>
}

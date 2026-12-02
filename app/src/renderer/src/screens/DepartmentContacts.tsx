import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { DepartmentDefinition } from '@shared/departments'
import type { StoredEmployee } from '@shared/organization'
import { departmentContacts } from '@shared/departmentContacts'

export function DepartmentContacts({ department, onClose }: {
  department: DepartmentDefinition
  onClose: () => void
}): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [people, setPeople] = useState<StoredEmployee[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        if (!window.api.organization) {
          throw new Error('Department contacts are available in the desktop app. This browser preview is not connected to the employee directory.')
        }
        const [employees, catalog] = await Promise.all([
          window.api.organization.employees(), window.api.organization.catalog()
        ])
        if (cancelled) return
        if (!employees.ok || !catalog.ok) {
          setError('The employee directory could not be loaded. Please try again.')
          return
        }
        setPeople(departmentContacts(department.id, employees.value, catalog.value.units))
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error && cause.message.startsWith('Department contacts')
          ? cause.message : 'The employee directory could not be loaded. Please try again.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [department.id, retry])

  return <dialog ref={dialog} className="home-dialog" aria-labelledby="contact-title"
    onCancel={onClose} onClick={(event) => { if (event.currentTarget === event.target) onClose() }}>
    <div className="home-dialog__head"><h2 id="contact-title">Contact {department.name}</h2>
      <button aria-label="Close contacts" onClick={onClose}><X size={21} /></button></div>
    <p>Connect with your department team.</p>
    {loading ? <p role="status">Loading department contacts...</p>
      : error ? <div role="alert"><p>{error}</p><button className="dept__contact" onClick={() => setRetry((value) => value + 1)}>Try again</button></div>
        : people.length === 0 ? <p>No contacts are listed for this department yet. Contacts will appear after department assignments are updated in the Employee Directory.</p>
          : <ul className="home-contact-list">{people.map((person) => <li key={person.id}>
            <strong>{person.fullName}</strong><small>{person.positionName || person.organizationUnitName || department.fullName}</small>
            <span className="selectable">{person.email || 'No email address listed'}</span>
          </li>)}</ul>}
  </dialog>
}

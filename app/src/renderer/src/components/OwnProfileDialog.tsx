import { useEffect, useState } from 'react'
import type { StoredEmployee } from '@shared/organization'
import { profileFromEmployee, profileFromUser } from '@shared/employeeProfile'
import { findSignedInEmployee } from '@shared/signedInProfile'
import { useAuth } from '@renderer/state/auth'
import { EmployeeProfileDialog } from './EmployeeProfileDialog'

/** Shared by both account headers. Only the signed-in person's details. */
export function OwnProfileDialog({ onClose }: { onClose: () => void }): React.JSX.Element | null {
  const user = useAuth((state) => state.session?.user)
  const [person, setPerson] = useState<StoredEmployee | null>(null)
  useEffect(() => {
    let active = true
    if (user) void window.api.organization.employees().then((result) => {
      if (active && result.ok) setPerson(findSignedInEmployee(user, result.value) ?? null)
    }).catch(() => undefined)
    return () => { active = false }
  }, [user])
  if (!user) return null
  const subject = person ? profileFromEmployee(person) : profileFromUser(user)
  return <EmployeeProfileDialog subject={{ ...subject, id: user.id }} onClose={onClose} />
}

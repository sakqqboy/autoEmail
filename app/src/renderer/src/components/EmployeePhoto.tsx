import { useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@renderer/state/auth'
import './EmployeePhoto.css'

let owner: object | null = null
const cache = new Map<string, Promise<string | null>>()

export function EmployeePhoto({ id, fallback }: { id: string; fallback: ReactNode }): React.JSX.Element {
  const session = useAuth((state) => state.session)
  const [photo, setPhoto] = useState<{ id: string; src: string } | null>(null)
  useEffect(() => {
    let active = true
    setPhoto(null)
    if (!id || !session) return
    if (owner !== session) { cache.clear(); owner = session }
    let pending = cache.get(id)
    if (!pending) {
      pending = window.api.profile.photo(id).then((result) => result.ok ? result.value : null).catch(() => null)
      cache.set(id, pending)
    }
    void pending.then((src) => { if (active && src) setPhoto({ id, src }) })
    return () => { active = false }
  }, [id, session])
  return photo?.id === id ? <img className="workspace-photo" src={photo.src} alt="" onError={() => setPhoto(null)} /> : <>{fallback}</>
}

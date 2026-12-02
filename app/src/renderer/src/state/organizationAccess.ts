import { useEffect, useState } from 'react'
import type { AssetMe } from '@shared/asset'
import { useAuth } from './auth'

/** Visibility is a courtesy; the API enforces profiles on every action. */
export function useOrganizationAccess():
  | { grants: Record<string, boolean>; administer: boolean }
  | undefined {
  const owner = useAuth((state) => state.session?.user.id ?? '')
  const [current, setCurrent] = useState<{ owner: string; me: AssetMe } | null>(
    null
  )
  useEffect(() => {
    if (!owner) return
    let live = true
    const refresh = async (): Promise<void> => {
      if (!window.api.asset?.request) return
      const result = await window.api.asset
        .request<AssetMe>({ path: '/auth/me' })
        .catch(() => null)
      if (live && result?.ok) setCurrent({ owner, me: result.value })
    }
    void refresh()
    const timer = setInterval(() => {
      void refresh()
    }, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [owner])
  return current?.owner === owner && current.me.organizationAccess
    ? {
        grants: current.me.organizationAccess.grants,
        administer: current.me.can.administer
      }
    : undefined
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { vpnStageText, type VpnProgress } from '@shared/profileVpn'
import './VpnSettingsDialog.css'

export function VpnProgressDialog(): React.JSX.Element | null {
  const [active, setActive] = useState<VpnProgress[]>([])
  useEffect(() => window.api.profileVpn.onProgress(setActive), [])
  const operation = active[0]
  return operation ? <Progress key={operation.id} operation={operation} /> : null
}

function Progress({ operation }: { operation: VpnProgress }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [now, setNow] = useState(Date.now)
  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => { window.clearInterval(timer); modal.close() }
  }, [])
  const elapsed = Math.max(0, Math.floor((now - operation.startedAt) / 1000))
  return <dialog ref={dialog} className="vpn-settings vpn-progress" aria-labelledby="vpn-progress-title"
    onCancel={event => event.preventDefault()} onKeyDown={event => event.stopPropagation()}>
    <LoaderCircle className="vpn-progress__spinner" size={36} aria-hidden />
    <h2 id="vpn-progress-title">TCF VPN</h2>
    <p className="vpn-progress__stage" role="status" aria-live="polite" aria-atomic="true">{vpnStageText[operation.stage]}</p>
    <small role="timer">เวลาที่ใช้ {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</small>
  </dialog>
}

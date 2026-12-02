import { useEffect, useRef, useState } from 'react'
import { Monitor, X } from 'lucide-react'
import { useAppControl } from '@renderer/state/appControl'
import './VpnSettingsDialog.css'

export function RemoteSupportDialog({ onClose }: { onClose(): void }): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  const isIt = useAppControl(state => state.loaded && state.department === 'it')
  const [installed, setInstalled] = useState<boolean>()
  const [setupUrl, setSetupUrl] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    ref.current?.showModal()
    void window.api.remoteSupport.installed().then(setInstalled).catch(() => setInstalled(false))
    void window.api.remoteSupport.setupUrl?.().then(setSetupUrl).catch(() => {})
    void useAppControl.getState().refresh()
  }, [])
  async function start(join?: string) {
    setBusy(true)
    setError('')
    try {
      const result = await window.api.remoteSupport.start(join)
      if (result.ok) onClose()
      else setError(result.error.message)
    } catch { setError('เปิดโปรแกรมรีโมทไม่สำเร็จ กรุณาลองอีกครั้ง') }
    finally { setBusy(false) }
  }
  return <dialog ref={ref} className="vpn-settings" aria-labelledby="support-title" onCancel={onClose}>
    <header className="vpn-settings__head">
      <span className="vpn-settings__icon"><Monitor size={28} /></span>
      <div><h2 id="support-title">Remote Desktop</h2><p>ขอความช่วยเหลือจากฝ่ายไอที</p></div>
      <button className="vpn-settings__close" aria-label="ปิด" onClick={onClose}><X size={20} /></button>
    </header>
    <div className="vpn-settings__body">
      {installed === false ? <p>ยังไม่ได้ติดตั้ง Remote Desktop {setupUrl && <><a href={setupUrl} target="_blank" rel="noreferrer">ดาวน์โหลดตัวติดตั้ง</a> แล้วแตกไฟล์ ZIP </>}ให้เปิด Setup Remote Desktop.cmd แล้วเลือกยินยอม</p> :
        installed === undefined ? <p>กำลังตรวจสอบการติดตั้ง…</p> : <>
          <p>แจ้งรหัสให้ไอที แล้วตรวจชื่อผู้ขอเชื่อมต่อก่อนอนุญาตให้ควบคุมหน้าจอ</p>
          <button disabled={busy} onClick={() => void start()}>สร้างรหัส 6 หลัก</button>
          {isIt && <form style={{ marginTop: 22 }} onSubmit={event => { event.preventDefault(); void start(code) }}>
            <label htmlFor="support-code">ฝ่ายไอที · เชื่อมต่อด้วยรหัสของผู้ใช้</label>
            <input id="support-code" inputMode="numeric" maxLength={6} autoComplete="off" value={code}
              placeholder="000000" onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
            <div className="vpn-settings__actions"><button disabled={busy || code.length !== 6}>เชื่อมต่อ</button></div>
          </form>}
        </>}
      {error && <p role="alert" className="vpn-settings__error">{error}</p>}
    </div>
  </dialog>
}


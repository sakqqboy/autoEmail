import { useEffect, useRef } from 'react'
import { Play, Volume2, X } from 'lucide-react'
import { SOUND_CATEGORIES, SOUND_OPTIONS, WORKDAY_ADVANCE_OPTIONS, type SoundKind } from '@shared/soundPreferences'
import { playInterfaceSound, useInterfaceSound } from '@renderer/state/interactionFeedback'
import './SoundSettingsDialog.css'

export function SoundSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const enabled = useInterfaceSound((state) => state.enabled)
  const toggle = useInterfaceSound((state) => state.toggle)
  const choices = useInterfaceSound((state) => state.choices)
  const workday = useInterfaceSound((state) => state.workday)
  const setChoice = useInterfaceSound((state) => state.setChoice)
  const setWorkday = useInterfaceSound((state) => state.setWorkday)
  const systemSounds = window.desktopBackground?.usesSystemNotifications

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
    else if (!open && dialog.current?.open) dialog.current.close()
  }, [open])

  return <dialog ref={dialog} className="sound-settings" aria-labelledby="sound-settings-title"
    onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="sound-settings__head">
      <div><h2 id="sound-settings-title"><Volume2 size={21} aria-hidden /> Interface sounds</h2>
        <p>{systemSounds ? 'Windows notification settings control alert sounds. This switch controls sounds inside TCF Connect.' : 'Choose a sound for each event. Use Play to hear it.'}</p></div>
      <button type="button" className="sound-settings__close" aria-label="Close sound settings" onClick={onClose}><X size={21} /></button>
    </div>
    <label className="sound-settings__master"><input type="checkbox" checked={enabled} onChange={toggle} /> Play interface sounds</label>
    {!systemSounds && <div className="sound-settings__rows">
      {SOUND_CATEGORIES.map((category) => <div className="sound-settings__row" key={category.id}>
        <div className="sound-settings__description"><strong>{category.label}</strong><small>{category.detail}</small></div>
        <label className="sound-settings__select"><span className="sr-only">{category.label} sound</span>
          <select value={choices[category.id]} onChange={(event) => setChoice(category.id as SoundKind, Number(event.target.value))}>
            {SOUND_OPTIONS[category.id].map((name, index) => <option value={index} key={name}>{index + 1}. {name}</option>)}
          </select></label>
        <button type="button" className="sound-settings__preview" data-sound-preview aria-label={`Play ${category.label} sound`}
          onClick={() => playInterfaceSound(category.id, true)}><Play size={16} aria-hidden /> Play</button>
      </div>)}
    </div>}
    <fieldset className="sound-settings__workday">
      <legend>Workday reminder</legend>
      <label className="sound-settings__master"><input type="checkbox" checked={workday.enabled}
        onChange={(event) => setWorkday({ enabled: event.target.checked })} /> Remind me before work ends</label>
      <div className="sound-settings__hours">
        <label>Start time<input type="time" value={workday.start} onChange={(event) => setWorkday({ start: event.target.value })} /></label>
        <label>End time<input type="time" value={workday.end} onChange={(event) => setWorkday({ end: event.target.value })} /></label>
        <label>Remind me before<select value={workday.advanceMinutes} onChange={(event) => setWorkday({ advanceMinutes: Number(event.target.value) })}>
          {WORKDAY_ADVANCE_OPTIONS.map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
        </select></label>
      </div>
      {workday.start === workday.end ? <p className="sound-settings__error">Start and end times must differ.</p> : null}
      <p className="sound-settings__hint">The reminder appears once per shift while TCF Connect is open. Overnight shifts are supported.</p>
    </fieldset>
  </dialog>
}

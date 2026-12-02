import { create } from 'zustand'
import {
  DEFAULT_SOUND_PREFERENCES, SOUND_OPTIONS, readSoundPreferences, saveSoundPreferences,
  type SoundKind, type SoundPreferences, type WorkdayHours
} from '@shared/soundPreferences'
import { scheduleInterfaceSound } from './soundSynth'

const STORAGE_KEY = 'tcf-connect:interface-sound'
const initialSound = (): boolean => { try { return localStorage.getItem(STORAGE_KEY) !== 'off' } catch { return true } }

interface SoundState extends SoundPreferences {
  enabled: boolean
  employeeId: string
  toggle: () => void
  setEmployee: (employeeId: string) => void
  setChoice: (kind: SoundKind, choice: number) => void
  setWorkday: (hours: Partial<WorkdayHours>) => void
}

export const useInterfaceSound = create<SoundState>((set, get) => ({
  enabled: initialSound(),
  employeeId: '',
  choices: { ...DEFAULT_SOUND_PREFERENCES.choices },
  workday: { ...DEFAULT_SOUND_PREFERENCES.workday },
  toggle: () => {
    const enabled = !get().enabled
    set({ enabled })
    try { localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off') } catch { /* Current session still works. */ }
  },
  setEmployee: (employeeId) => {
    if (get().employeeId === employeeId) return
    const preferences = readSoundPreferences(localStorage, employeeId)
    set({ employeeId, ...preferences })
  },
  setChoice: (kind, choice) => {
    if (!Number.isInteger(choice) || choice < 0 || choice >= SOUND_OPTIONS[kind].length) return
    const { employeeId, workday, choices } = get()
    const next = { ...choices, [kind]: choice }
    set({ choices: next })
    saveSoundPreferences(localStorage, employeeId, { choices: next, workday })
  },
  setWorkday: (hours) => {
    const { employeeId, choices, workday } = get()
    const next = { ...workday, ...hours }
    set({ workday: next })
    saveSoundPreferences(localStorage, employeeId, { choices, workday: next })
  }
}))

let context: AudioContext | null = null
let lastClick = 0

/** Kept for the isolated audio check used by the home-screen smoke test. */
export function scheduleInterfaceClick(audio: BaseAudioContext): void {
  scheduleInterfaceSound(audio, 'click', 0)
}

export function playInterfaceSound(kind: SoundKind, preview = false): void {
  const state = useInterfaceSound.getState()
  // Windows plays notification sounds through its own notification settings.
  if (!preview && kind !== 'click' && window.desktopBackground?.usesSystemNotifications) return
  if (!preview && !state.enabled) return
  if (kind === 'click' && !preview && performance.now() - lastClick < 45) return
  if (kind === 'click' && !preview) lastClick = performance.now()
  try {
    context ??= new AudioContext()
    const audio = context
    const play = (): void => scheduleInterfaceSound(audio, kind, state.choices[kind])
    if (audio.state === 'suspended') void audio.resume().then(play).catch(() => undefined)
    else if (audio.state === 'running') play()
  } catch { /* Audio support must never prevent navigation or notifications. */ }
}

export function playInterfaceClick(): void { playInterfaceSound('click') }

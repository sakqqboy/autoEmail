export const SOUND_CATEGORIES = [
  { id: 'click', label: 'Clicks', detail: 'Buttons and links throughout the app' },
  { id: 'request', label: 'Requests', detail: 'New requests and changes to your requests' },
  { id: 'message', label: 'Messages', detail: 'New incoming chat messages' },
  { id: 'announcement', label: 'Announcements', detail: 'New announcements for your department' },
  { id: 'workday', label: 'End of workday', detail: 'Before your configured finish time' }
] as const

export type SoundKind = (typeof SOUND_CATEGORIES)[number]['id']

export const SOUND_OPTIONS: Record<SoundKind, readonly string[]> = {
  click: ['Glass tick', 'Soft tap', 'Bright snap', 'Low pop', 'Digital blip', 'Wood knock', 'Metal pin', 'Bubble click', 'Double tick', 'Muted pulse'],
  request: ['Clear chime', 'Two bells', 'Soft rise', 'Desk bell', 'Warm cue', 'Bright cue', 'Signal', 'Triad', 'Gentle ping', 'Quick alert'],
  message: ['Message pop', 'Twin ping', 'Soft bubble', 'High note', 'Digital reply', 'Short chime', 'Ripple', 'Spark', 'Mellow ping', 'Quick pair'],
  announcement: ['Opening fanfare', 'Bell sequence', 'Rising arc', 'Bright triad', 'Gentle flourish', 'Public cue', 'Harmonic', 'Clear signal', 'Dawn motif', 'Royal chime'],
  workday: ['Closing bell', 'Warm descent', 'Evening chime', 'Soft clock', 'Gentle pair', 'Calm signal', 'Low bell', 'Homeward', 'Sunset motif', 'Quiet finish']
}

export interface WorkdayHours {
  enabled: boolean
  start: string
  end: string
  advanceMinutes: number
}

export interface SoundPreferences {
  choices: Record<SoundKind, number>
  workday: WorkdayHours
}

export const DEFAULT_SOUND_PREFERENCES: SoundPreferences = {
  choices: { click: 0, request: 0, message: 0, announcement: 0, workday: 0 },
  workday: { enabled: false, start: '09:00', end: '18:00', advanceMinutes: 15 }
}

export const WORKDAY_ADVANCE_OPTIONS = [5, 10, 15, 30, 60] as const
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const storageKey = (employeeId: string): string =>
  `tcf-connect:sound-preferences:${employeeId.toLocaleUpperCase().replace(/[^A-Z0-9]/g, '')}`

export function readSoundPreferences(storage: Pick<Storage, 'getItem'>, employeeId: string): SoundPreferences {
  if (!employeeId) return structuredClone(DEFAULT_SOUND_PREFERENCES)
  try {
    const stored = JSON.parse(storage.getItem(storageKey(employeeId)) ?? 'null') as Partial<SoundPreferences> | null
    const choices = { ...DEFAULT_SOUND_PREFERENCES.choices }
    for (const category of SOUND_CATEGORIES) {
      const choice = stored?.choices?.[category.id]
      if (Number.isInteger(choice) && choice! >= 0 && choice! < SOUND_OPTIONS[category.id].length) choices[category.id] = choice!
    }
    const savedHours = stored?.workday
    return {
      choices,
      workday: {
        enabled: savedHours?.enabled === true,
        start: typeof savedHours?.start === 'string' && TIME.test(savedHours.start) ? savedHours.start : DEFAULT_SOUND_PREFERENCES.workday.start,
        end: typeof savedHours?.end === 'string' && TIME.test(savedHours.end) ? savedHours.end : DEFAULT_SOUND_PREFERENCES.workday.end,
        advanceMinutes: WORKDAY_ADVANCE_OPTIONS.includes(savedHours?.advanceMinutes as typeof WORKDAY_ADVANCE_OPTIONS[number])
          ? savedHours!.advanceMinutes : DEFAULT_SOUND_PREFERENCES.workday.advanceMinutes
      }
    }
  } catch { return structuredClone(DEFAULT_SOUND_PREFERENCES) }
}

export function saveSoundPreferences(storage: Pick<Storage, 'setItem'>, employeeId: string, value: SoundPreferences): void {
  if (!employeeId) return
  try { storage.setItem(storageKey(employeeId), JSON.stringify(value)) } catch { /* Keep the current session usable. */ }
}

/** Returns the local date and finish time of the shift that is about to end. */
export function workdayReminderKey(now: Date, hours: WorkdayHours): string | null {
  if (!hours.enabled || !TIME.test(hours.start) || !TIME.test(hours.end) || hours.start === hours.end) return null
  const [startHour, startMinute] = hours.start.split(':').map(Number)
  const [endHour, endMinute] = hours.end.split(':').map(Number)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), startHour, startMinute)
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), endHour, endMinute)
  if (end <= start) {
    if (now < end) start.setDate(start.getDate() - 1)
    else end.setDate(end.getDate() + 1)
  }
  const reminderAt = end.getTime() - hours.advanceMinutes * 60_000
  if (now < start || now.getTime() < reminderAt || now >= end) return null
  const date = `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`
  return `${date}@${hours.end}`
}

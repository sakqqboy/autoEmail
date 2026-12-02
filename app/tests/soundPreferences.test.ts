import { describe, expect, it } from 'vitest'
import { DEFAULT_SOUND_PREFERENCES, SOUND_CATEGORIES, SOUND_OPTIONS, readSoundPreferences, saveSoundPreferences, workdayReminderKey } from '../src/shared/soundPreferences'

describe('sound preferences', () => {
  it('offers ten choices for every event and saves choices per employee', () => {
    for (const category of SOUND_CATEGORIES) expect(SOUND_OPTIONS[category.id]).toHaveLength(10)
    const values = new Map<string, string>()
    const storage = { getItem: (key: string): string | null => values.get(key) ?? null, setItem: (key: string, value: string): void => { values.set(key, value) } }
    const changed = { choices: { ...DEFAULT_SOUND_PREFERENCES.choices, message: 8 }, workday: { enabled: true, start: '22:00', end: '06:00', advanceMinutes: 30 } }
    saveSoundPreferences(storage, 'TH5002', changed)
    expect(readSoundPreferences(storage, 'TH5002')).toEqual(changed)
    expect(readSoundPreferences(storage, 'TH5003')).toEqual(DEFAULT_SOUND_PREFERENCES)
  })

  it('reminds within the configured window for same-day and overnight shifts', () => {
    const day = { enabled: true, start: '09:00', end: '18:00', advanceMinutes: 15 }
    expect(workdayReminderKey(new Date(2026, 9, 5, 17, 44), day)).toBeNull()
    expect(workdayReminderKey(new Date(2026, 9, 5, 17, 45), day)).toBe('2026-10-05@18:00')
    expect(workdayReminderKey(new Date(2026, 9, 5, 18, 0), day)).toBeNull()
    const night = { enabled: true, start: '22:00', end: '06:00', advanceMinutes: 30 }
    expect(workdayReminderKey(new Date(2026, 9, 6, 5, 45), night)).toBe('2026-10-06@06:00')
    expect(workdayReminderKey(new Date(2026, 9, 5, 23, 0), night)).toBeNull()
  })
})

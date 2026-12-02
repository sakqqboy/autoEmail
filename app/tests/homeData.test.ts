import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_FREQUENT_PROGRAMS,
  frequentlyUsedProgramIds,
  homeTaskDayTone,
  homeDataKey,
  readHomeData,
  readHomeTaskDetails,
  recordHomeProgramUse,
  saveHomeData,
  validHomeTaskTimeRange,
  writeHomeTaskDetails,
  type HomeData,
  type HomeStore
} from '../src/shared/homeData'

/**
 * The daily home screen's memory.
 *
 * The store is a plain `Map` rather than a stubbed global: the module takes its
 * storage as an argument precisely so this test never has to pretend to be a
 * browser — see the note at the top of `src/shared/homeData.ts`.
 */
describe('daily home local data', () => {
  let cells: Map<string, string>
  let store: HomeStore

  beforeEach(() => {
    cells = new Map()
    store = {
      getItem: (key) => cells.get(key) ?? null,
      setItem: (key, value) => void cells.set(key, value)
    }
  })

  const data: HomeData = {
    favorites: ['employee-directory'],
    programUsage: {
      'employee-directory': { count: 2, lastUsedAt: '2026-09-10T12:00:00Z' }
    },
    drafts: [
      {
        id: 'draft-1',
        title: 'Test request',
        details: 'Test details',
        department: 'it',
        status: 'draft',
        updatedAt: '2026-09-10T10:00:00Z'
      }
    ],
    tasks: [
      {
        id: 'task-1',
        title: 'Prepare monthly report',
        details: 'Compile the figures and send the final report.',
        status: 'in-progress',
        date: '2026-09-24',
        createdAt: '2026-09-10T10:00:00Z'
      }
    ]
  }

  it('restores drafts and pins only for the user who saved them', () => {
    expect(saveHomeData(store, 'user-a', data)).toBe(true)
    expect(readHomeData(store, 'user-a')).toEqual(data)
    expect(readHomeData(store, 'user-b').drafts).toEqual([])
    expect(readHomeData(store, 'user-b').programUsage).toEqual({})
    expect(DEFAULT_FREQUENT_PROGRAMS).toEqual(['documents', 'it-issue-report', 'asset-hr'])
  })

  it('preserves an intentionally empty list of favorites', () => {
    saveHomeData(store, 'user-a', { favorites: [], programUsage: {}, drafts: [], tasks: [] })
    expect(readHomeData(store, 'user-a').favorites).toEqual([])
  })

  it('shows the agreed defaults, then ranks programs by this user\'s opening history', () => {
    const available = ['documents', 'it-issue-report', 'asset-hr', 'employee-directory', 'email-signature']
    expect(frequentlyUsedProgramIds(available, {})).toEqual(['documents', 'it-issue-report', 'asset-hr'])

    expect(recordHomeProgramUse(store, 'user-a', 'employee-directory', '2026-09-10T10:00:00Z')).toBe(true)
    expect(recordHomeProgramUse(store, 'user-a', 'email-signature', '2026-09-10T11:00:00Z')).toBe(true)
    expect(recordHomeProgramUse(store, 'user-a', 'employee-directory', '2026-09-10T12:00:00Z')).toBe(true)
    const used = readHomeData(store, 'user-a').programUsage
    expect(frequentlyUsedProgramIds(available, used)).toEqual([
      'employee-directory', 'email-signature', 'documents'
    ])
    expect(readHomeData(store, 'user-b').programUsage).toEqual({})
  })

  it('writes one cell per user, named for that user', () => {
    saveHomeData(store, 'user-a', data)
    expect([...cells.keys()]).toEqual([homeDataKey('user-a')])
  })

  it('upgrades tasks saved by the earlier calendar', () => {
    const legacyTask = {
      id: 'legacy-task',
      title: 'Old task',
      date: '2026-08-03',
      createdAt: '2026-08-01T10:00:00Z'
    }
    cells.set(homeDataKey('user-a'), JSON.stringify({ favorites: [], drafts: [], tasks: [legacyTask] }))
    expect(readHomeData(store, 'user-a').tasks).toEqual([
      { ...legacyTask, details: '', status: 'in-progress' }
    ])
  })

  it('preserves scheduled times and notes in the existing shared task format', () => {
    const details = writeHomeTaskDetails('Prepare the figures\nand send the report.', '09:05', '11:30')
    saveHomeData(store, 'user-a', { ...data, tasks: [{ ...data.tasks[0], details }] })
    const saved = readHomeData(store, 'user-a').tasks[0]
    expect(readHomeTaskDetails(saved.details)).toEqual({
      details: 'Prepare the figures\nand send the report.', startTime: '09:05', endTime: '11:30'
    })
    expect(readHomeTaskDetails(data.tasks[0].details)).toEqual({ details: data.tasks[0].details, startTime: '', endTime: '' })
    expect(readHomeTaskDetails(writeHomeTaskDetails('', '00:00', '00:30'))).toEqual({
      details: '', startTime: '00:00', endTime: '00:30'
    })
    expect(validHomeTaskTimeRange('', '')).toBe(true)
    expect(validHomeTaskTimeRange('09:05', '')).toBe(false)
    expect(validHomeTaskTimeRange('09:05', '09:05')).toBe(false)
    expect(validHomeTaskTimeRange('18:00', '09:05')).toBe(false)
    expect(validHomeTaskTimeRange('24:00', '25:00')).toBe(false)
  })

  it('chooses the calendar edge from the most urgent task state', () => {
    const task = data.tasks[0]
    expect(homeTaskDayTone([task], '2026-09-26', '2026-09-25')).toBe('active')
    expect(homeTaskDayTone([task], '2026-09-24', '2026-09-25')).toBe('overdue')
    expect(homeTaskDayTone([{ ...task, status: 'completed-on-time' }], '2026-09-24', '2026-09-25')).toBe('done')
    expect(homeTaskDayTone([
      { ...task, status: 'completed-on-time' },
      { ...task, id: 'late-task', status: 'completed-late' }
    ], '2026-09-24', '2026-09-25')).toBe('late')
    expect(homeTaskDayTone([
      task,
      { ...task, id: 'late-task', status: 'completed-late' }
    ], '2026-09-24', '2026-09-25')).toBe('overdue')
  })

  it('recovers from malformed storage and rejects invalid or submitted records', () => {
    saveHomeData(store, 'user-a', data)
    const key = homeDataKey('user-a')
    cells.set(key, '{broken')
    expect(readHomeData(store, 'user-a').drafts).toEqual([])
    cells.set(
      key,
      JSON.stringify({
        favorites: [12, 'attendance', 'attendance'],
        drafts: [
          null,
          {},
          { ...data.drafts[0], status: 'submitted' },
          { ...data.drafts[0], department: 'unknown' },
          { ...data.drafts[0], updatedAt: 'invalid' },
          data.drafts[0]
        ],
        tasks: [
          null,
          {},
          { ...data.tasks[0], title: '' },
          { ...data.tasks[0], date: 'not-a-date' },
          { ...data.tasks[0], createdAt: 'invalid' },
          data.tasks[0]
        ]
      })
    )
    expect(readHomeData(store, 'user-a')).toEqual({
      favorites: ['attendance'], programUsage: {}, drafts: data.drafts, tasks: data.tasks
    })
  })

  it('reports storage failure instead of claiming a draft was saved', () => {
    const denied: HomeStore = {
      getItem: () => {
        throw new Error('Denied')
      },
      setItem: () => {
        throw new Error('Quota')
      }
    }
    expect(readHomeData(denied, 'user-a').drafts).toEqual([])
    expect(saveHomeData(denied, 'user-a', data)).toBe(false)
  })
})

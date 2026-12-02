import { describe, expect, it } from 'vitest'
import {
  canEnterStep,
  currentStep,
  isStepDone,
  NO_PROGRESS,
  STEPS,
  stepNumber,
  type Progress
} from '@shared/steps'

const after = (patch: Partial<Progress>): Progress => ({ ...NO_PROGRESS, ...patch })

const listOnly = after({ hasEmployeeList: true })
const bothSources = after({ hasEmployeeList: true, hasPdfFolder: true })
const matched = after({ hasEmployeeList: true, hasPdfFolder: true, hasMatched: true })
const sent = after({
  hasEmployeeList: true,
  hasPdfFolder: true,
  hasMatched: true,
  hasSent: true
})

describe('the seven steps', () => {
  it('are numbered in workflow order', () => {
    expect(STEPS.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(stepNumber('send')).toBe(5)
  })
})

describe('canEnterStep', () => {
  it('lets a fresh session start at step 1 and nowhere else', () => {
    expect(canEnterStep('employee-list', NO_PROGRESS)).toBe(true)
    for (const step of STEPS.slice(1)) {
      expect(canEnterStep(step.id, NO_PROGRESS)).toBe(false)
    }
  })

  it('opens the PDF folder only once a list has been chosen', () => {
    expect(canEnterStep('pdf-folder', NO_PROGRESS)).toBe(false)
    expect(canEnterStep('pdf-folder', listOnly)).toBe(true)
  })

  it('opens matching only once both sources are chosen', () => {
    expect(canEnterStep('match', listOnly)).toBe(false)
    expect(canEnterStep('match', bothSources)).toBe(true)
  })

  it('never opens sending before matching has run', () => {
    expect(canEnterStep('send', bothSources)).toBe(false)
    expect(canEnterStep('review', bothSources)).toBe(false)
    expect(canEnterStep('send', matched)).toBe(true)
  })

  it('opens results and the report only once something has been sent', () => {
    expect(canEnterStep('results', matched)).toBe(false)
    expect(canEnterStep('report', matched)).toBe(false)
    expect(canEnterStep('results', sent)).toBe(true)
    expect(canEnterStep('report', sent)).toBe(true)
  })
})

describe('currentStep', () => {
  it('walks forward as each source is supplied', () => {
    expect(currentStep(NO_PROGRESS)).toBe('employee-list')
    expect(currentStep(listOnly)).toBe('pdf-folder')
    expect(currentStep(bothSources)).toBe('match')
    expect(currentStep(matched)).toBe('review')
    expect(currentStep(sent)).toBe('results')
  })

  it('always names a step the session is allowed to enter', () => {
    for (const progress of [NO_PROGRESS, listOnly, bothSources, matched, sent]) {
      expect(canEnterStep(currentStep(progress), progress)).toBe(true)
    }
  })
})

describe('isStepDone', () => {
  it('marks a step done only after its work exists', () => {
    expect(isStepDone('employee-list', NO_PROGRESS)).toBe(false)
    expect(isStepDone('employee-list', listOnly)).toBe(true)
    expect(isStepDone('match', bothSources)).toBe(false)
    expect(isStepDone('match', matched)).toBe(true)
  })

  it('does not mark review or send done until a run has happened', () => {
    expect(isStepDone('review', matched)).toBe(false)
    expect(isStepDone('send', matched)).toBe(false)
    expect(isStepDone('review', sent)).toBe(true)
    expect(isStepDone('send', sent)).toBe(true)
  })
})
